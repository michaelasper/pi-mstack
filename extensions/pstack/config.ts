import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';

const RoleSchema = Type.Array(Type.Object({ name: Type.String(), panel: Type.Boolean() }, { additionalProperties: false }));
const roleInput: unknown = JSON.parse(readFileSync(new URL('../../port/roles.json', import.meta.url), 'utf8'));
if (!Value.Check(RoleSchema, roleInput)) throw Error('Invalid bundled role registry');
export const roles = roleInput;
// Selectors are also rendered into a tagged system-prompt section. Reject tag
// delimiters so a configured model ID cannot terminate or spoof that section.
const SelectionSchema = Type.String({ pattern: '^(inherit-parent|auto|[^\\s/<>]+/[^\\s<>]+)$' });
const ConfigSchema = Type.Object({
  version: Type.Literal('pi-mstack/1'),
  potetoModeDefault: Type.Optional(Type.Boolean()),
  roles: Type.Record(Type.String(), Type.Union([SelectionSchema, Type.Array(SelectionSchema, { minItems: 1 })])),
}, { additionalProperties: false });
export type Config = Static<typeof ConfigSchema>;
export type ConfigState = { kind: 'valid'; config: Config; original: string | undefined } | { kind: 'invalid'; diagnostic: string };
export function parseConfig(input: unknown): Config {
  if (!Value.Check(ConfigSchema, input)) throw Error('Invalid pi-mstack/1 configuration');
  for (const [name, selection] of Object.entries(input.roles)) {
    const role = roles.find(r => r.name === name);
    if (!role || role.panel !== Array.isArray(selection)) throw Error(`Unknown role or wrong panel shape: ${name}`);
    for (const value of Array.isArray(selection) ? selection : [selection]) splitSelector(value);
  }
  return input;
}
export function splitSelector(value: string) {
  if (value === 'inherit-parent' || value === 'auto') return { kind: 'inherit' } as const;
  const suffix = value.match(/:(off|minimal|low|medium|high|xhigh|max)$/);
  const base = suffix ? value.slice(0, suffix.index) : value;
  const match = base.match(/^[^\s/<>]+\/[^\s<>]+$/);
  if (!match) throw Error(`Invalid exact model selector: ${value}`);
  return { kind: 'exact', combinedId: base, thinking: suffix?.[1] } as const;
}
export function loadConfig(path: string): ConfigState {
  try {
    const original = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    return { kind: 'valid', original, config: original !== undefined ? parseConfig(JSON.parse(original)) : { version: 'pi-mstack/1', roles: {} } };
  } catch (error) { return { kind: 'invalid', diagnostic: String(error) }; }
}
export function saveConfig(path: string, config: Config, original: string | undefined) {
  parseConfig(config);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const lock = path + '.lock';
  try { mkdirSync(lock, { mode: 0o700 }); }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      throw Error(`Configuration lock exists at ${lock}. Another setup may be active, or the lock may be stale. Ownership is ambiguous; it will not be removed automatically. Retry after the active setup finishes. If it persists, confirm no setup writer is running, then manually remove only this lock directory and retry.`, { cause: error });
    }
    throw error;
  }
  const temp = path + '.' + randomUUID();
  try {
    const current = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    if (current !== original) throw Error('Configuration changed during setup; retry without overwriting it');
    writeFileSync(temp, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
    rmSync(lock, { recursive: true });
  }
}
export function modelChoices(ctx: Pick<ExtensionContext, 'scopedModels' | 'modelRegistry'>) {
  const available = ctx.modelRegistry.getAvailable();
  const scoped = ctx.scopedModels.length ? ctx.scopedModels.map(s => s.model) : available;
  return scoped.filter(m => available.some(a => a.provider === m.provider && a.id === m.id));
}
type RoleContext = Pick<ExtensionContext, 'model' | 'thinkingLevel' | 'modelRegistry' | 'scopedModels'>;
export type RoleSelection = Readonly<{ selector?: string; blocked?: string; outsideScope?: boolean }>;
export function resolveRole(state: ConfigState, ctx: RoleContext, name: string, availability?: ReadonlySet<string>): readonly RoleSelection[] {
  if (state.kind === 'invalid') return [{ blocked: state.diagnostic }];
  const role = roles.find(role => role.name === name);
  if (!role) return [{ blocked: 'unknown role' }];
  const configured = state.config.roles[name] ?? (role.panel ? ['inherit-parent', 'inherit-parent'] : 'inherit-parent');
  const parent = ctx.model ? `${ctx.model.provider}/${ctx.model.id}:${ctx.thinkingLevel}` : undefined;
  const available = ctx.modelRegistry.getAvailable();
  return (Array.isArray(configured) ? configured : [configured]).map(value => {
    const selector = splitSelector(value).kind === 'inherit' ? parent : value;
    if (!selector) return { blocked: 'parent model unavailable' };
    const exact = splitSelector(selector);
    if (exact.kind !== 'exact') throw Error('Effective model must be exact');
    const matches = available.filter(m => `${m.provider}/${m.id}` === exact.combinedId);
    if (matches.length > 1) return { selector, blocked: 'ambiguous combined model ID' };
    const model = matches[0];
    if (!model || (availability && !availability.has(exact.combinedId))) return { selector, blocked: 'unavailable or unauthenticated' };
    if (exact.thinking && !getSupportedThinkingLevels(model).some(level => level === exact.thinking)) return { selector, blocked: 'unsupported thinking' };
    return { selector, outsideScope: Boolean(ctx.scopedModels.length && !ctx.scopedModels.some(s => s.model.provider === model.provider && s.model.id === model.id)) };
  });
}
export function roleData(state: ConfigState, ctx: Pick<ExtensionContext, 'model' | 'thinkingLevel' | 'modelRegistry' | 'scopedModels'>) {
  if (state.kind === 'invalid') return `Configuration blocked. ${state.diagnostic}. Do not substitute defaults.`;
  return inspectRoles(state.config, ctx).table;
}
export async function freshImportAvailability(config: Config, ctx: Pick<ExtensionContext, 'model' | 'modelRegistry'>) {
  const selected = new Set(roles.flatMap(role => {
    const configured = config.roles[role.name] ?? 'inherit-parent';
    return (Array.isArray(configured) ? configured : [configured]).map(value => {
      const parsed = splitSelector(value);
      return parsed.kind === 'exact' ? parsed.combinedId : ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
    });
  }));
  const providers = new Set(ctx.modelRegistry.getAvailable().filter(model => selected.has(`${model.provider}/${model.id}`)).map(model => model.provider));
  const signal = AbortSignal.timeout(5000);
  try {
    const available = await Promise.all([...providers].map(provider => ctx.modelRegistry.getAvailableOfType('chat', provider, { signal })));
    signal.throwIfAborted();
    return new Set(available.flatMap(models => models.map(model => `${model.provider}/${model.id}`)));
  } catch {
    throw Error('Fresh authentication check failed. Configuration unchanged. Retry the import.');
  }
}
export function roleChangeSummary(current: Config['roles'], next: Config['roles']): string {
  const changes: string[] = [];
  for (const { name } of roles) {
    const before = JSON.stringify(current[name]);
    const after = JSON.stringify(next[name]);
    if (before === after) continue;
    if (before === undefined) changes.push(`${name}: added ${after}`);
    else if (after === undefined) changes.push(`${name}: removed ${before} (will inherit parent)`);
    else changes.push(`${name}: changed ${before} -> ${after}`);
  }
  return changes.length
    ? `Configured assignment changes (${roles.length - changes.length} unchanged):\n${changes.join('\n')}`
    : 'No configured assignment changes.';
}
export function inspectRoles(config: Config, ctx: Pick<ExtensionContext, 'model' | 'thinkingLevel' | 'modelRegistry' | 'scopedModels'>, availability?: ReadonlySet<string>) {
  let valid = true;
  const blocked = (text: string) => { valid = false; return text; };
  const table = 'Pass exact effective selectors to native subagent. Native preflight required. Do not retry rejected selections by omission or substitution.\n' + roles.map(role => {
    const result = resolveRole({ kind: 'valid', config, original: undefined }, ctx, role.name, availability).map(value => value.blocked
      ? blocked(value.selector ? `${value.selector} [BLOCKED, ${value.blocked}]` : `BLOCKED, ${value.blocked}`)
      : `${value.selector} [registry-valid; ${value.outsideScope ? 'outside session picker scope; ' : ''}native preflight required]`);
    return `${role.name}: ${result.join(' | ')}${role.panel && new Set(result).size === 1 ? ' [repeated samples, not multi-model diversity]' : ''}`;
  }).join('\n');
  return { valid, table };
}
const PolicySchema = Type.Object({ subagents: Type.Optional(Type.Object({
  maxThinking: Type.Optional(Type.String()),
  modelScope: Type.Optional(Type.Object({ enforce: Type.Optional(Type.Boolean()), strict: Type.Optional(Type.Boolean()), allow: Type.Optional(Type.Array(Type.String())), agents: Type.Optional(Type.Record(Type.String(), Type.Unknown())) })),
})) });
export function policyStatus(settings: unknown, trusted: boolean, effectiveTable = '') {
  if (!Value.Check(PolicySchema, settings)) return 'Native policy metadata invalid or unavailable. Native preflight required.';
  const policy = settings.subagents;
  const notes = [`Project trusted: ${trusted}. Public merged settings observations only; native precedence unverified. Native pi-subagents can replace whole project policy objects rather than recursively merge them. These observations do not establish effective enforcement or launch eligibility. Native preflight required.`];
  const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  const ceiling = policy?.maxThinking;
  if (ceiling) {
    notes.push(`Observed merged maxThinking is ${ceiling}; effective native ceiling unverified.`);
    for (const line of effectiveTable.split('\n')) {
      const requests = [...line.matchAll(/:(off|minimal|low|medium|high|xhigh|max) \[/g)];
      if (levels.includes(ceiling) && requests.some(match => levels.indexOf(match[1]) > levels.indexOf(ceiling))) notes.push(`Potential thinking-ceiling conflict with observed merged settings; native precedence unverified. ${line}`);
    }
  }
  if (policy?.modelScope) {
    const scope = policy.modelScope;
    notes.push(`Observed merged modelScope ${JSON.stringify(scope)}. Effective native scope, strict inheritance, and per-agent restrictions are unverified.`);
    notes.push('Scope matching is unverified here. Native preflight can reject an exact parent selector. Do not retry by omission.');
  }
  return notes.join('\n');
}
export function configPath(agentDir: string) { return join(agentDir, 'pstack/models.json'); }
