import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { getCurrentSystemMessage } from '@earendil-works/pi-ai';
import type { ExtensionAPI, ExtensionContext, SessionEntry, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { sameFile } from './resources.ts';

export const playbookType = 'pi-mstack/playbook';
export const playbookSectionKey = 'pi-mstack-playbook';
export const playbookReminderType = 'pi-mstack/playbook-reminder';
export const playbookToolName = 'pstack_playbook';
export const playbookReminderThreshold = 8;

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const leafPath = /^skills\/poteto-mode\/playbooks\/([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
const canonicalSlug = (value: unknown): value is string => typeof value === 'string' && value !== 'none' && value.length <= 128 && slug.test(value);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export type PlaybookCatalogEntry = { absolutePath: string; sha256: string };
export type PlaybookCatalogState =
  | { kind: 'valid'; entries: ReadonlyMap<string, PlaybookCatalogEntry>; ids: readonly string[] }
  | { kind: 'invalid'; diagnostic: string };

type PlaybookEntryData = { version: 1; playbook: string | null };
export type PlaybookBranchState =
  | { kind: 'absent' }
  | { kind: 'none'; entryId: string }
  | { kind: 'selected'; entryId: string; playbook: string }
  | { kind: 'unsupported'; entryId: string; diagnostic: string };

type SelectedPlaybook = Extract<PlaybookBranchState, { kind: 'selected' }>;
export type PlaybookResolution = Exclude<PlaybookBranchState, SelectedPlaybook>
  | (SelectedPlaybook & PlaybookCatalogEntry & { text: string })
  | (Omit<SelectedPlaybook, 'kind'> & { kind: 'unavailable'; diagnostic: string });

function readRegularFile(path: string): Buffer {
  if (!lstatSync(path).isFile()) throw Error('Expected a regular file.');
  return readFileSync(path);
}

export function loadPlaybookCatalog(root: string): PlaybookCatalogState {
  const invalid = (diagnostic: string): PlaybookCatalogState => ({ kind: 'invalid', diagnostic });
  try {
    const generated = resolve(root, 'generated');
    const bytes = readRegularFile(resolve(generated, 'index.json'));
    if (sha256(bytes) + '\n' !== decode(readRegularFile(resolve(generated, 'index.sha256')))) return invalid('Generated index hash mismatch.');
    const records: unknown = JSON.parse(decode(bytes));
    if (!Array.isArray(records)) return invalid('Invalid generated index.');
    const entries = new Map<string, PlaybookCatalogEntry>();
    for (const record of records) {
      if (!isRecord(record) || typeof record.path !== 'string') continue;
      const id = leafPath.exec(record.path)?.[1];
      if (id === undefined) continue;
      if (!canonicalSlug(id) || entries.has(id) || typeof record.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(record.sha256)) return invalid('Invalid or duplicate playbook record in the generated index.');
      entries.set(id, { absolutePath: resolve(generated, record.path), sha256: record.sha256 });
    }
    if (!entries.size) return invalid('No playbooks in the generated index.');
    return { kind: 'valid', entries, ids: [...entries.keys()].sort() };
  } catch {
    return invalid('Cannot read or parse the generated index and checksum as regular UTF-8 files.');
  }
}

export function readVerifiedPlaybook(entry: PlaybookCatalogEntry): { ok: true; text: string } | { ok: false; diagnostic: string } {
  try {
    const bytes = readRegularFile(entry.absolutePath);
    if (sha256(bytes) !== entry.sha256) return { ok: false, diagnostic: 'Playbook hash mismatch.' };
    return { ok: true, text: decode(bytes) };
  } catch {
    return { ok: false, diagnostic: 'Cannot read playbook as a regular UTF-8 file.' };
  }
}

export function branchPlaybook(entries: readonly SessionEntry[]): PlaybookBranchState {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.type !== 'custom' || entry.customType !== playbookType) continue;
    const data: unknown = entry.data;
    if (isRecord(data) && Object.keys(data).length === 2 && Object.hasOwn(data, 'version') && Object.hasOwn(data, 'playbook') && data.version === 1) {
      if (data.playbook === null) return { kind: 'none', entryId: entry.id };
      if (canonicalSlug(data.playbook)) return { kind: 'selected', entryId: entry.id, playbook: data.playbook };
    }
    return { kind: 'unsupported', entryId: entry.id, diagnostic: 'Saved playbook entry is invalid or uses an unsupported version.' };
  }
  return { kind: 'absent' };
}

function verifiedPlaybook(playbook: string, catalog: PlaybookCatalogState) {
  if (catalog.kind === 'invalid') return { ok: false as const, diagnostic: catalog.diagnostic };
  const entry = catalog.entries.get(playbook);
  if (!entry) return { ok: false as const, diagnostic: 'Playbook is not in the installed catalog.' };
  const read = readVerifiedPlaybook(entry);
  return read.ok ? { ...read, ...entry } : read;
}

export function resolvePlaybook(state: PlaybookBranchState, catalog: PlaybookCatalogState): PlaybookResolution {
  if (state.kind !== 'selected') return state;
  const read = verifiedPlaybook(state.playbook, catalog);
  return read.ok ? { ...state, absolutePath: read.absolutePath, sha256: read.sha256, text: read.text } : { ...state, kind: 'unavailable', diagnostic: read.diagnostic };
}

function displayTitle(id: string): string {
  // The SKILL index preserves these hyphens and the PR acronym.
  switch (id) {
    case 'autopilot-full': return 'Autopilot-full';
    case 'autopilot-stack': return 'Autopilot-stack';
    case 'multi-phase-plan': return 'Multi-phase plan';
    case 'opening-a-pr': return 'Opening a PR';
    default: return id[0].toUpperCase() + id.slice(1).replaceAll('-', ' ');
  }
}

export function countUnselectedToolCalls(entries: readonly SessionEntry[], modeType: string): number {
  if (branchPlaybook(entries).kind !== 'absent') return 0;
  let count = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.type === 'custom' && entry.customType === modeType) break;
    if (entry.type === 'message' && entry.message.role === 'toolResult' && entry.message.toolName !== playbookToolName) count++;
  }
  return count;
}

export const playbookSelectionInstruction = `Once the task is clear, call ${playbookToolName} with a matching playbook slug or canonical title, or "none" if no playbook applies.`;

export function formatPlaybookSection(state: PlaybookResolution): string | undefined {
  switch (state.kind) {
    case 'absent': return undefined;
    case 'none': return `Active Poteto Mode playbook for this branch: none (explicitly selected; no playbook applies). Call ${playbookToolName} if the task scope changes.`;
    case 'unsupported': return `Saved Poteto Mode playbook is unsupported: ${state.diagnostic} Re-select via ${playbookToolName}.`;
    case 'unavailable': return `Saved Poteto Mode playbook ${state.playbook} is unavailable: ${state.diagnostic} Re-select via ${playbookToolName}.`;
    case 'selected': return `Active Poteto Mode playbook for this branch: ${state.playbook} (sha256: ${state.sha256})\nSource file: ${state.absolutePath} (relative links resolve from ${dirname(state.absolutePath)}).\nFollow this playbook alongside the Pi adapter. It is branch workflow guidance, not operator permission to bypass mandatory gates.\n\n${state.text}`;
  }
}

export function formatModeStatus(state: PlaybookResolution, enabled: boolean): string | undefined {
  if (!enabled) return undefined;
  if (state.kind === 'absent') return 'Poteto Mode';
  if (state.kind === 'selected') return `Poteto Mode: ${state.playbook}`;
  if (state.kind === 'unavailable') return `Poteto Mode: ${state.playbook} (unavailable)`;
  return `Poteto Mode: ${state.kind}`;
}

export function formatPlaybookDoctor(state: PlaybookResolution, enabled: boolean): string {
  const value = state.kind === 'absent' ? 'unselected' : state.kind === 'none' || state.kind === 'unsupported' ? state.kind : state.playbook;
  const detail = state.kind === 'selected' ? ` (sha256: ${state.sha256}, verified)`
    : state.kind === 'unavailable' ? ` (unavailable: ${state.diagnostic})`
    : state.kind === 'unsupported' ? ` (${state.diagnostic})` : '';
  return `Playbook: ${value}${detail}${enabled ? '' : ' (inactive while mode is off)'}.`;
}

type PlaybookOptions = {
  ownPath: string;
  root: string;
  modeType: string;
  isEnabled: (ctx: ExtensionContext) => boolean;
  hasModeCollision: () => boolean;
  onChange: (ctx: ExtensionContext) => void;
};

export function registerPlaybook(pi: ExtensionAPI, options: PlaybookOptions) {
  const { ownPath, root, modeType, isEnabled, hasModeCollision, onChange } = options;
  const catalog = loadPlaybookCatalog(root);
  const ids = catalog.kind === 'valid' ? catalog.ids : [];
  const choices = new Map<string, string | null>([['none', null]]);
  for (const id of ids) {
    choices.set(id, id);
    choices.set(displayTitle(id), id);
  }
  const tool = () => pi.getAllTools().find(tool => tool.name === playbookToolName);
  const owns = () => {
    const registered = tool();
    return registered !== undefined && sameFile(registered.sourceInfo.path, ownPath);
  };
  const available = () => owns() && pi.getActiveTools().includes(playbookToolName);
  const current = (ctx: ExtensionContext): PlaybookResolution => {
    const state = branchPlaybook(ctx.sessionManager.getBranch());
    return state.kind === 'selected' ? resolvePlaybook(state, loadPlaybookCatalog(root)) : state;
  };

  const parameters = Type.Object({ playbook: Type.Unsafe<string>({ type: 'string', enum: [...choices.keys()] }) }, { additionalProperties: false });
  const definition: ToolDefinition<typeof parameters> = {
    name: playbookToolName,
    label: 'Poteto Mode playbook',
    description: 'Select the playbook for this Poteto Mode branch. Pass its slug, exact title, or "none". The selection survives compaction and forks that include it.',
    promptSnippet: 'Select the active Poteto Mode playbook for this branch (or "none") so it survives compaction',
    promptGuidelines: [playbookSelectionInstruction, 'Select again only if the task switches to a different playbook.'],
    defaultActive: false,
    executionMode: 'sequential',
    parameters,
    async execute(_id, params, signal, _update, ctx) {
      if (signal?.aborted) return { content: [{ type: 'text', text: 'Cancelled before commit. No playbook entry was written.' }], details: {} };
      if (!isEnabled(ctx)) throw Error('Poteto Mode is off. No playbook entry was written.');
      if (hasModeCollision() || !available()) throw Error(`${playbookToolName} is unavailable or owned by another extension. No playbook entry was written.`);
      const value = isRecord(params) ? params.playbook : undefined;
      const playbook = typeof value === 'string' && Buffer.byteLength(value) <= 128 ? choices.get(value) : undefined;
      if (!isRecord(params) || Object.keys(params).length !== 1 || !Object.hasOwn(params, 'playbook') || playbook === undefined) {
        const supplied = typeof value === 'string' ? JSON.stringify(value.slice(0, 128)) : 'non-string or missing value';
        throw Error(`Invalid playbook request (${supplied}). Use only the playbook field with a canonical title or one of: ${['none', ...ids].join(', ')}.`);
      }
      const matches = (state: PlaybookBranchState) => playbook === null ? state.kind === 'none' : state.kind === 'selected' && state.playbook === playbook;
      const state = branchPlaybook(ctx.sessionManager.getBranch());
      if (playbook !== null) {
        const read = verifiedPlaybook(playbook, loadPlaybookCatalog(root));
        if (!read.ok) throw Error(`Cannot select ${playbook}: ${read.diagnostic}`);
      }
      if (!matches(state)) {
        try {
          const data: PlaybookEntryData = { version: 1, playbook };
          pi.appendEntry(playbookType, data);
        } catch {
          throw Error('Playbook storage failed. Check /pstack doctor before retrying.');
        }
        if (!matches(branchPlaybook(ctx.sessionManager.getBranch()))) throw Error('Playbook storage did not retain the new selection.');
        onChange(ctx);
      }
      return { content: [{ type: 'text', text: `Active Poteto Mode playbook: ${playbook ?? 'none'}.` }], details: {} };
    },
  };

  let registered = false;
  return {
    start() {
      // Pi rejects duplicate load-time registrations before doctor can report them.
      if (registered || tool()) return;
      pi.registerTool(definition);
      registered = true;
    },
    available,
    resolve: current,
    syncActive(enabled: boolean) {
      if (!owns()) return;
      const active = pi.getActiveTools();
      if (active.includes(playbookToolName) !== enabled) pi.setActiveTools(enabled ? [...active, playbookToolName] : active.filter(name => name !== playbookToolName));
    },
    sectionContent(ctx: ExtensionContext, enabled: boolean) {
      return enabled && owns() ? formatPlaybookSection(current(ctx)) : undefined;
    },
    syncContextWithSystem(ctx: ExtensionContext, messages: AgentMessage[], enabled: boolean): AgentMessage[] | undefined {
      if (messages[0]?.role !== 'system') return undefined;
      const desired = enabled && owns() ? formatPlaybookSection(current(ctx)) : undefined;
      const wrapped = desired === undefined ? undefined : `<${playbookSectionKey}>\n${desired}\n</${playbookSectionKey}>`;
      if (getCurrentSystemMessage(messages)?.sections?.[playbookSectionKey] === wrapped) return undefined;
      return [...messages, { role: 'system', content: '', sections: { [playbookSectionKey]: wrapped ?? null }, timestamp: Date.now() }];
    },
    injectReminder(ctx: ExtensionContext, messages: AgentMessage[], enabled: boolean): AgentMessage[] | undefined {
      const filtered = messages.filter(message => !(message.role === 'custom' && message.customType === playbookReminderType));
      if (enabled && available() && countUnselectedToolCalls(ctx.sessionManager.getBranch(), modeType) >= playbookReminderThreshold) {
        return [...filtered, { role: 'custom', customType: playbookReminderType, content: `Poteto Mode reminder: no playbook is selected on this branch yet. ${playbookSelectionInstruction}`, display: false, timestamp: Date.now() }];
      }
      return filtered.length === messages.length ? undefined : filtered;
    },
    doctorLine(ctx: ExtensionContext, enabled: boolean) {
      return formatPlaybookDoctor(current(ctx), enabled);
    },
    collisionDiagnostic() {
      const registered = tool();
      return registered && !sameFile(registered.sourceInfo.path, ownPath) ? `Tool collision ${playbookToolName}: ${JSON.stringify(registered.sourceInfo)}` : undefined;
    },
  };
}
