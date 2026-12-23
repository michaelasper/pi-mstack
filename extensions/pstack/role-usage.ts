import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { ExtensionAPI, ExtensionContext, SessionEntry } from '@earendil-works/pi-coding-agent';
import { loadConfig, resolveRole, roleData, roles, splitSelector, type ConfigState } from './config.ts';

export const roleLaunchType = 'pi-mstack/role-launch';
export const roleUsageKey = 'pi-mstack/role-usage';
export const roleTableRestatedType = 'pi-mstack/role-table-restated';
const roleTableRestatedHeader = 'Restated pstack role table after compaction.';
export const roleLaunchGuidance = 'When delegating for a role, add `pstack-role: <exact role name>` on its own line in the task kickoff, keeping any required worker.md first line. For a specific panel seat append `#N` (1-based). Pass the exact effective model selector, including its thinking suffix when listed.';

const roleSources = ['explicit-param', 'explicit-kickoff', 'inferred-agent', 'inferred-kickoff', 'explicit-unknown', 'unknown'] as const;
const reasons = ['model-differs', 'omitted-model', 'unresolved-inherit', 'bare-or-invalid', 'role-blocked', 'config-invalid'] as const;
const statuses = ['matched', 'mismatched', 'unknown'] as const;
type RoleSource = typeof roleSources[number];
type MatchStatus = typeof statuses[number];
type Reason = typeof reasons[number];
type LaunchTool = 'subagent' | 'subagent_launch';
type LaunchParent = 'subagent' | 'subagent_workflow';
type RoleContext = Parameters<typeof resolveRole>[1];
type LaunchRole = { role: string | null; roleSource: RoleSource; declaredRole?: string; seat?: number };
type Input = Record<string, unknown>;

export type RoleLaunchRecord = Readonly<LaunchRole & {
  version: 1;
  toolCallId: string;
  toolName: LaunchTool;
  agent: string | null;
  requestedModel: string | null;
  resolvedSelectors: readonly string[];
  status: MatchStatus;
  reason?: Reason;
}>;
type LaunchCheckResult = { record: RoleLaunchRecord; notice?: string };
type RoleUsageRow = { role: string } & Record<MatchStatus, number>;

function object(value: unknown): value is Input {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function supplied(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.trim() !== 'null';
}
function bounded(text: string, bytes: number): string {
  const line = text.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, ' ');
  if (Buffer.byteLength(line) <= bytes) return line;
  let size = 0, prefix = '';
  for (const char of line) {
    size += Buffer.byteLength(char);
    if (size > bytes - 3) break;
    prefix += char;
  }
  return prefix + '…';
}

const kickoffPaths = [
  ['playbooks/feature.md', 'feature, refactoring'],
  ['playbooks/refactoring.md', 'feature, refactoring'],
  ['playbooks/bug-fix.md', 'bug-fix'],
  ['playbooks/perf-issue.md', 'perf-issue'],
  ['playbooks/hillclimb.md', 'hillclimb'],
  ['skills/swarm/SKILL.md', 'swarm workers'],
  ['skills/interrogate/SKILL.md', 'interrogate reviewers'],
].map(([path, role]) => ({ pattern: new RegExp('(?:^|[\\s/`\'"(<])' + path.replaceAll('.', '\\.') + '(?=\\.?(?:$|[\\s`\'">),:;!?]))'), role }));

function unknownTag(tag: string): LaunchRole {
  return { role: null, declaredRole: bounded(tag, 128), roleSource: 'explicit-unknown' };
}
export function resolveLaunchRole(input: Input): LaunchRole {
  const task = typeof input.task === 'string' ? input.task : '';
  const param = supplied(input.role) ? input.role : undefined;
  const tag = param ?? /^[ \t]*pstack-role:[ \t]*([^\r\n]+?)[ \t]*$/m.exec(task)?.[1].trim();
  if (tag !== undefined) {
    const [name, suffix] = tag.split('#', 2);
    const definition = roles.find(role => role.name === name);
    const seat = suffix === undefined ? undefined : Number(suffix);
    if (!definition || (seat !== undefined && (!definition.panel || !Number.isSafeInteger(seat) || seat < 1 || `${name}#${seat}` !== tag))) return unknownTag(tag);
    return { role: definition.name, roleSource: param === undefined ? 'explicit-kickoff' : 'explicit-param', ...(seat === undefined ? {} : { seat }) };
  }
  const agent = supplied(input.agent) ? input.agent.trim() : '';
  if (agent === 'pstack-explorer' || agent === 'pstack-explainer') {
    return { role: agent === 'pstack-explorer' ? 'how explorer' : 'how explainer', roleSource: 'inferred-agent' };
  }
  const inferred = new Set(kickoffPaths.filter(cue => cue.pattern.test(task)).map(({ role }) => role));
  if (inferred.size === 1) return { role: [...inferred][0], roleSource: 'inferred-kickoff' };
  return { role: null, roleSource: 'unknown' };
}

export function isLaunchParent(name: string): name is LaunchParent {
  return name === 'subagent' || name === 'subagent_workflow';
}
export function hasLegacyWorkflow(input: Input): boolean {
  return input.workflow === true || (supplied(input.workflow) && input.workflow !== 'false') || (object(input.options) && supplied(input.options.script));
}
export function isManagement(input: Input): boolean {
  const action = input.action ?? (object(input.options) ? input.options.action : undefined);
  return (action !== undefined && action !== 'null') || input.validate === true || input.validate === 'true';
}
export function launchBatch(input: Input): Input[] | undefined {
  const options = object(input.options) ? input.options : undefined;
  const tasks = input.tasks ?? options?.tasks;
  const chain = input.chain ?? options?.chain;
  if (Array.isArray(tasks)) return tasks.filter(object);
  if (Array.isArray(chain)) return chain.filter(object).flatMap(step => Array.isArray(step.parallel) ? step.parallel.filter(object) : [step]);
}
export function extractLaunchItems(toolName: string, input: Input): Input[] {
  if (isManagement(input)) return [];
  if (toolName === 'subagent_launch') return input.resume === undefined && supplied(input.agent) ? [input] : [];
  if (toolName !== 'subagent' || hasLegacyWorkflow(input)) return [];
  return (launchBatch(input) ?? [input]).filter(item => supplied(item.agent));
}

export function checkLaunchModel(toolName: LaunchTool, toolCallId: string, input: Input, state: ConfigState, ctx: RoleContext): LaunchCheckResult {
  let attribution = resolveLaunchRole(input);
  const requested = supplied(input.model) ? input.model : null;
  const selections = attribution.role !== null && state.kind === 'valid' ? resolveRole(state, ctx, attribution.role) : [];
  if (state.kind === 'valid' && attribution.seat !== undefined && attribution.seat > selections.length) {
    attribution = unknownTag(`${attribution.role}#${attribution.seat}`);
  }
  const candidates = attribution.role === null ? [] : attribution.seat === undefined ? selections : selections.slice(attribution.seat - 1, attribution.seat);
  const selectors = candidates.flatMap(s => !s.blocked && s.selector ? [s.selector] : []);
  const record = {
    version: 1 as const, ...attribution,
    toolCallId: bounded(toolCallId, 256), toolName, agent: supplied(input.agent) ? bounded(input.agent, 128) : null,
    requestedModel: requested === null ? null : bounded(requested, 512), resolvedSelectors: selectors.slice(0, 16).map(s => bounded(s, 512)),
  };
  if (attribution.role === null) {
    const notice = attribution.declaredRole === undefined ? undefined : `[pstack role check] unknown pstack-role "${attribution.declaredRole}"; valid roles and seats are listed in pi-mstack-role-data.`;
    return { record: { ...record, status: 'unknown' }, notice };
  }
  if (state.kind === 'invalid' || !selectors.length) {
    return { record: { ...record, status: 'unknown', reason: state.kind === 'invalid' ? 'config-invalid' : 'role-blocked' } };
  }
  let reason: Reason;
  if (requested === null) reason = 'omitted-model';
  else if (requested === 'inherit' || requested === 'inherit-parent' || requested === 'auto') reason = 'unresolved-inherit';
  else {
    try {
      const parsed = splitSelector(requested);
      if (parsed.kind === 'exact' && selectors.some(selector => {
        const expected = splitSelector(selector);
        return expected.kind === 'exact' && parsed.combinedId === expected.combinedId && parsed.thinking === expected.thinking;
      })) return { record: { ...record, status: 'matched' } };
      reason = 'model-differs';
    } catch { reason = 'bare-or-invalid'; }
  }
  const label = attribution.role + (attribution.seat === undefined ? '' : `#${attribution.seat}`);
  return {
    record: { ...record, status: 'mismatched', reason },
    notice: `[pstack role check] role "${label}" requested ${bounded(requested ?? '(omitted)', 140)}, expected ${bounded(selectors.join(' | '), 240)} (${reason}).`,
  };
}

const recordKeys = new Set(['version', 'toolCallId', 'toolName', 'agent', 'role', 'declaredRole', 'roleSource', 'seat', 'requestedModel', 'resolvedSelectors', 'status', 'reason']);
function boundedString(value: unknown, bytes: number): value is string {
  return typeof value === 'string' && bounded(value, bytes) === value;
}
function oneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.some(candidate => candidate === value);
}
export function isRoleLaunchRecord(value: unknown): value is RoleLaunchRecord {
  return object(value) && Object.keys(value).every(key => recordKeys.has(key)) && value.version === 1
    && boundedString(value.toolCallId, 256) && (value.toolName === 'subagent' || value.toolName === 'subagent_launch')
    && (value.agent === null || boundedString(value.agent, 128))
    && (value.role === null || roles.some(role => role.name === value.role))
    && (value.declaredRole === undefined || boundedString(value.declaredRole, 128)) && oneOf(roleSources, value.roleSource)
    && (value.seat === undefined || (typeof value.seat === 'number' && Number.isSafeInteger(value.seat) && value.seat > 0 && roles.some(role => role.panel && role.name === value.role)))
    && (value.requestedModel === null || boundedString(value.requestedModel, 512))
    && Array.isArray(value.resolvedSelectors) && value.resolvedSelectors.length <= 16 && value.resolvedSelectors.every(s => boundedString(s, 512))
    && oneOf(statuses, value.status) && (value.reason === undefined || oneOf(reasons, value.reason));
}

export function summarizeBranchRoleUsage(entries: readonly SessionEntry[]) {
  const totals = { total: 0, matched: 0, mismatched: 0, unknown: 0, unsupported: 0 };
  const rows = new Map<string, RoleUsageRow>();
  for (const entry of entries) {
    if (entry.type === 'custom' && entry.customType === roleLaunchType && !isRoleLaunchRecord(entry.data)) totals.unsupported++;
    if (entry.type !== 'message' || entry.message.role !== 'toolResult' || !isLaunchParent(entry.message.toolName)) continue;
    const details: unknown = entry.message.details;
    if (!object(details) || !Object.hasOwn(details, roleUsageKey)) continue;
    const records = details[roleUsageKey];
    if (!Array.isArray(records)) { totals.unsupported++; continue; }
    for (const record of records) {
      if (!isRoleLaunchRecord(record)) { totals.unsupported++; continue; }
      totals.total++;
      totals[record.status]++;
      const role = record.role ?? '(unknown)';
      const row = rows.get(role) ?? { role, matched: 0, mismatched: 0, unknown: 0 };
      row[record.status]++;
      rows.set(role, row);
    }
  }
  return { ...totals, byRole: [...roles.map(role => role.name), '(unknown)'].flatMap(role => rows.get(role) ?? []) };
}

export function formatRoleUsageSummary(summary: ReturnType<typeof summarizeBranchRoleUsage>): string {
  const counts = ({ matched, mismatched, unknown }: Record<MatchStatus, number>) => `${matched} matched, ${mismatched} mismatched, ${unknown} unknown`;
  return [`Role launch usage (this branch): ${summary.total} launches; ${counts(summary)}.${summary.unsupported ? ` ${summary.unsupported} unsupported records.` : ''}`,
    ...summary.byRole.map(row => `  ${row.role}: ${counts(row)}.`)].join('\n');
}

export function injectRestatedRoleTable(messages: AgentMessage[], table: () => string): AgentMessage[] | undefined {
  const clean = messages.filter(message => !(message.role === 'custom' && message.customType === roleTableRestatedType));
  let index = clean.length - 1;
  while (index >= 0 && clean[index].role !== 'compactionSummary') index--;
  if (index < 0) return clean.length === messages.length ? undefined : clean;
  clean.splice(index + 1, 0, { role: 'custom', customType: roleTableRestatedType, content: `${roleTableRestatedHeader}\n${table()}`, display: false, timestamp: Date.now() });
  return clean;
}

export function registerRoleUsage(pi: ExtensionAPI, path: string) {
  const pending = new Map<string, { workflow: boolean; results: LaunchCheckResult[] }>();
  const stagedChildren = new Map<string, { parentToolCallId: string; results: LaunchCheckResult[] }>();
  const clear = () => {
    pending.clear();
    stagedChildren.clear();
  };
  pi.on('session_start', clear);
  pi.on('session_tree', clear);
  pi.on('agent_end', clear);
  pi.on('session_shutdown', clear);
  const roleContext = (ctx: ExtensionContext) => ({ model: ctx.model, modelRegistry: ctx.modelRegistry, scopedModels: ctx.scopedModels, thinkingLevel: ctx.thinkingLevel ?? pi.getThinkingLevel() });
  pi.on('tool_call', (event, ctx) => {
    const { toolName, toolCallId, parentToolCallId } = event;
    const input: Input = event.input;
    if ((!isLaunchParent(toolName) && toolName !== 'subagent_launch') || isManagement(input)) return;
    // Tasks and chains already have one observation per item. Only scripts need nested launch evidence.
    if (toolName === 'subagent_launch'
      ? parentToolCallId === undefined || !pending.get(parentToolCallId)?.workflow
      : parentToolCallId !== undefined) return;
    if (toolName === 'subagent_workflow' || hasLegacyWorkflow(input)) {
      pending.set(toolCallId, { workflow: true, results: [] });
      return;
    }
    const items = extractLaunchItems(toolName, input);
    if (!items.length) return;
    const state = loadConfig(path);
    const results = items.map(item => checkLaunchModel(toolName, toolCallId, { model: input.model, ...item }, state, roleContext(ctx)));
    delete input.role;
    for (const item of items) delete item.role;
    // A later tool_call handler can still block a child, in which case no tool_result fires.
    if (parentToolCallId !== undefined) stagedChildren.set(toolCallId, { parentToolCallId, results });
    else pending.set(toolCallId, { workflow: false, results });
  });
  pi.on('tool_result', event => {
    const { toolName, toolCallId, parentToolCallId } = event;
    if (toolName === 'subagent_launch') {
      const child = stagedChildren.get(toolCallId);
      if (!child || child.parentToolCallId !== parentToolCallId) return;
      stagedChildren.delete(toolCallId);
      if (!event.isError) pending.get(child.parentToolCallId)?.results.push(...child.results);
      return;
    }
    if (!isLaunchParent(toolName) || parentToolCallId !== undefined) return;
    const results = pending.get(toolCallId)?.results;
    pending.delete(toolCallId);
    for (const [childToolCallId, child] of stagedChildren) {
      if (child.parentToolCallId === toolCallId) stagedChildren.delete(childToolCallId);
    }
    if (!results?.length) return;
    let childNotices = 0;
    const notices: string[] = [];
    for (const { record, notice } of results) {
      if (record.status === 'mismatched') {
        try { pi.appendEntry(roleLaunchType, record); } catch { /* The tool result still carries the observation. */ }
      }
      if (notice && (record.toolName === 'subagent' || childNotices++ < 16)) notices.push(notice);
    }
    return {
      details: { ...(object(event.details) ? event.details : {}), [roleUsageKey]: results.map(result => result.record) },
      ...(notices.length ? { content: [...event.content, { type: 'text' as const, text: notices.join('\n') }], structuredContent: event.structuredContent } : {}),
    };
  });
  return {
    injectPostCompaction: (ctx: ExtensionContext, messages: AgentMessage[]) => injectRestatedRoleTable(messages,
      () => roleData(loadConfig(path), roleContext(ctx)) + '\n' + roleLaunchGuidance),
  };
}
