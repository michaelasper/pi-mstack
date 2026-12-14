import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseSkillBlock } from '@earendil-works/pi-coding-agent';
import { childRequest, workflowChildren, type ChildRequest } from './insights-workflow.ts';
import { hasWorkflow, resolveLaunchRole } from './role-usage.ts';
import { inspectShellCommand } from './sleep-poll.ts';
import { roles, splitSelector } from './config.ts';
import { array, counts, increment, object, text, type Counts, type JsonObject, type Transcript, type TranscriptEntry, type Window } from './insights-store.ts';

const inventory = new Set(array(JSON.parse(readFileSync(new URL('../../generated/index.json', import.meta.url), 'utf8')))
  .flatMap(item => text(object(item)?.path) ?? []));
const playbookPrefix = 'skills/poteto-mode/playbooks/';
const bundledPlaybooks = [...inventory].filter(path => path.startsWith(playbookPrefix) && path.endsWith('.md'))
  .map(path => path.slice(playbookPrefix.length, -3)).sort();
const resourcePath = (path: string, resource: string) => {
  const normalized = path.replaceAll('\\', '/');
  return inventory.has(resource) && (normalized === resource || normalized.endsWith('/' + resource));
};
const label = (value: string) => /^[a-zA-Z0-9][a-zA-Z0-9._:/+\-]{0,127}$/.exec(value)?.[0] === value ? value : 'other';
const identifier = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 256 ? value : undefined;
const correlationKey = (...values: unknown[]) => JSON.stringify(values);
const toolText = (content: unknown) => array(content).flatMap(block => {
  const part = object(block);
  return part?.type === 'text' && typeof part.text === 'string' ? [part.text] : [];
});

type Mode = 'on' | 'off' | 'unknown';
type HistoricalRole = { selectors: readonly string[]; blocked: boolean };
type HistoricalRoles = 'absent' | 'unparseable' | 'blocked' | ReadonlyMap<string, HistoricalRole>;
type BranchState = Readonly<{
  mode: Mode;
  roles: HistoricalRoles;
  lastCallDigest?: string;
  failedModels?: ReadonlyMap<string, string>;
}>;
const initialState: BranchState = { mode: 'unknown', roles: 'absent' };
const roleDefinitions = new Map(roles.map(role => [role.name, role.panel]));
const roleHeader = 'Pass exact effective selectors to native subagent. Native preflight required. Do not retry rejected selections by omission or substitution.';
function historicalRoles(section: unknown): HistoricalRoles {
  if (section === null || section === undefined) return 'absent';
  if (typeof section !== 'string') return 'unparseable';
  const start = '<pi-mstack-role-data>\n', end = '\n</pi-mstack-role-data>';
  const tableText = section.startsWith(start) && section.endsWith(end) ? section.slice(start.length, -end.length) : section;
  if (tableText.startsWith('Configuration blocked. ')) return 'blocked';
  const [header, ...rows] = tableText.split('\n');
  if (header !== roleHeader) return 'unparseable';
  const table = new Map<string, HistoricalRole>();
  for (const row of rows) {
    const colon = row.indexOf(': ');
    if (colon < 0) continue;
    const name = row.slice(0, colon), panel = roleDefinitions.get(name);
    if (panel === undefined) continue;
    if (table.has(name)) return 'unparseable';
    const cells = row.slice(colon + 2).replace(/ \[repeated samples, not multi-model diversity\]$/, '').split(' | ');
    if (!panel && cells.length !== 1) return 'unparseable';
    const selectors: string[] = [];
    let blocked = false;
    for (const cell of cells) {
      if (cell.startsWith('BLOCKED, ')) { blocked = true; continue; }
      const match = /^(\S+) \[(registry-valid; (?:outside session picker scope; )?native preflight required|BLOCKED, [^\]]+)\]$/.exec(cell);
      if (!match) return 'unparseable';
      try { if (splitSelector(match[1]).kind !== 'exact') return 'unparseable'; }
      catch { return 'unparseable'; }
      selectors.push(match[1]);
      blocked ||= match[2].startsWith('BLOCKED, ');
    }
    table.set(name, { selectors, blocked });
  }
  return table.size ? table : 'unparseable';
}

function systemState(state: BranchState, message: JsonObject | undefined, snapshot: boolean): BranchState {
  const sections = object(message?.sections);
  if (!sections) return state;
  const mode = sections['pi-mstack-mode'];
  return {
    ...state,
    mode: typeof mode === 'string' && mode.length ? 'on' : mode === null || snapshot ? 'off' : state.mode,
    roles: Object.hasOwn(sections, 'pi-mstack-role-data') || snapshot ? historicalRoles(sections['pi-mstack-role-data']) : state.roles,
  };
}

function toolDigest(name: string, args: JsonObject) {
  const hash = createHash('sha256').update(JSON.stringify(name));
  // Length-prefixed strings and container arity keep the encoding unambiguous without recursion.
  const stack: unknown[] = [args];
  while (stack.length) {
    const value = stack.pop();
    if (Array.isArray(value)) {
      hash.update(`a${value.length}:`);
      for (let i = value.length - 1; i >= 0; i--) stack.push(value[i]);
    } else {
      const record = object(value);
      if (record) {
        const keys = Object.keys(record).sort();
        hash.update(`o${keys.length}:`);
        for (let i = keys.length - 1; i >= 0; i--) stack.push(record[keys[i]], keys[i]);
      } else {
        const encoded = JSON.stringify(value);
        hash.update(`${encoded.length}:${encoded}`);
      }
    }
  }
  return hash.digest('hex');
}

function errorCategory(name: string, content: unknown) {
  const tail = toolText(content).at(-1)?.slice(-4096) ?? '';
  if (name === 'bash') {
    if (/(?:^|\n\n)Command timed out after \d+(?:\.\d+)? seconds(?:\. The shell exited with code [^\n]+)?\s*$/.test(tail)) return 'command timeout';
    if (/(?:^|\n\n)Command exited with code -?\d+\s*$/.test(tail)) return 'nonzero exit';
    if (/(?:^|\n\n)Command aborted\s*$/.test(tail)) return 'cancellation';
  }
  if (/permission denied|\bEACCES\b|\bEPERM\b/i.test(tail)) return 'permission denied';
  if (/no such file|\bENOENT\b|file not found/i.test(tail)) return 'missing file';
  if (/invalid arguments?|validation failed|required property/i.test(tail)) return 'invalid arguments';
  if (/unknown model|model.{0,50}(?:unavailable|not found)|unauthenticated/i.test(tail)) return 'unavailable model';
  if (/\bpolicy\b|not allowed|not approved|outside.{0,20}scope/i.test(tail)) return 'policy rejection';
  if (/\b(?:cancelled|canceled|aborted)\b/i.test(tail)) return 'cancellation';
  return 'other';
}

type LaunchRequest = { kind: 'single' | 'batch'; children: readonly ChildRequest[] }
  | { kind: 'workflow'; children: []; reply: () => string; result?: JsonObject };
function launchRequest(args: JsonObject, content: unknown): LaunchRequest | undefined {
  if (args.action !== undefined && args.action !== 'null') return;
  if (hasWorkflow(args)) {
    return { kind: 'workflow', children: [], reply: () => toolText(content).join('\n') };
  }
  const tasks = args.tasks ?? object(args.options)?.tasks;
  const chain = args.chain ?? object(args.options)?.chain;
  if (Array.isArray(tasks)) return { kind: 'batch', children: tasks.flatMap(childRequest) };
  if (Array.isArray(chain)) return { kind: 'batch', children: chain.flatMap(step => {
    const parallel = object(step)?.parallel;
    return Array.isArray(parallel) ? parallel.flatMap(childRequest) : childRequest(step);
  }) };
  const children = childRequest(args);
  return children.length ? { kind: 'single', children } : undefined;
}

type Lifecycle = { created: number; completedObserved: number; deletedOrStopped: number; failed: number; wakes: number };
const lifecycle = (): Lifecycle => ({ created: 0, completedObserved: 0, deletedOrStopped: 0, failed: 0, wakes: 0 });
type ToolStats = { calls: number; results: number; errors: number; retries: number; unmatched: number };
type Call = { entryId: string; name: string; args: JsonObject; included: boolean; launch?: LaunchRequest; reads: readonly string[]; terminalEntries: string[] };

export function createInsights(window: Window, samples: boolean, diagnostics = counts()) {
  const report = {
    version: 1, window, diagnostics,
    sessions: { parents: 0, children: 0, modeOn: 0, modeUnknown: 0, modeOnWithPlaybook: 0 },
    skills: counts(), skillExpansions: counts(), playbooks: counts(), neverOpened: [...bundledPlaybooks],
    launchesByAgent: counts(), launchesByRequestedModel: counts(), observedChildModels: counts(), linkedChildModels: counts(),
    launchRequests: { single: 0, batch: 0, workflow: 0 }, launchOutcomes: { accepted: 0, failed: 0, unresolved: 0 },
    workflowLiteralRequests: 0, laterChildFailures: 0, retryByOmissionOrSub: 0,
    adherence: { exact: 0, omitted: 0, mismatch: 0, blocked: 0, unknown: 0 },
    genericSelectors: { omitted: 0, member: 0, notMember: 0, unknown: 0 }, roleEvidence: counts(),
    tools: Object.create(null) as Record<string, ToolStats>, errorCategories: counts(),
    loops: lifecycle(), monitors: lifecycle(), compactions: 0, aborts: 0, bashTimeouts: 0, sleepPolls: 0, corrections: 0,
    workerReads: { total: 0, zero: 0, one: 0, repeated: 0 }, correctionSamples: samples ? [] as string[] : undefined,
  };
  const acceptedRuns = new Set<string>(), failureNotices = new Set<string>(), schedulerEvents = new Set<string>();
  const observedRuns = new Map<string, string[]>();
  const stats = (tool: string) => report.tools[label(tool)] ??= { calls: 0, results: 0, errors: 0, retries: 0, unmatched: 0 };
  const inWindow = (entry: TranscriptEntry) => entry.time >= window.fromMs && entry.time <= window.throughMs;
  function recordChild(child: ChildRequest, historical: HistoricalRoles) {
    increment(report.launchesByAgent, label(child.agent));
    increment(report.launchesByRequestedModel, child.model ? label(child.model) : 'omitted');
    const saved = child.observation;
    if (saved?.role) {
      increment(report.roleEvidence, 'recorded role check');
      if (saved.status === 'matched') report.adherence.exact++;
      else if (saved.status === 'mismatched') report.adherence[saved.reason === 'omitted-model' ? 'omitted' : 'mismatch']++;
      else report.adherence[saved.reason === 'role-blocked' ? 'blocked' : 'unknown']++;
      return;
    }
    const { role, seat } = saved ?? resolveLaunchRole(child);
    const row = role && typeof historical !== 'string' ? historical.get(role) : undefined;
    increment(report.roleEvidence, typeof historical === 'string' ? historical : role && !row ? 'missing applicable row' : 'table observed');
    if (!role) {
      report.adherence.unknown++;
      if (!child.model) report.genericSelectors.omitted++;
      else if (typeof historical === 'string') report.genericSelectors.unknown++;
      else if ([...historical.values()].some(row => !row.blocked && row.selectors.includes(child.model!))) report.genericSelectors.member++;
      else report.genericSelectors.notMember++;
    } else if (historical === 'blocked' || row?.blocked) report.adherence.blocked++;
    else if (!row || (seat && seat > row.selectors.length)) report.adherence.unknown++;
    else if (!child.model) report.adherence.omitted++;
    else {
      const matches = seat ? row.selectors[seat - 1] === child.model : row.selectors.includes(child.model);
      report.adherence[matches ? 'exact' : 'mismatch']++;
    }
  }
  function scheduler(path: string, target: Lifecycle, metric: keyof Lifecycle, kind: string, id?: string, time?: number) {
    if (id) {
      const key = correlationKey(path, kind, metric, id, time);
      if (schedulerEvents.has(key)) return;
      schedulerEvents.add(key);
    }
    target[metric]++;
  }
  function schedulerResult(path: string, call: Call, details: JsonObject | undefined, error: boolean) {
    const kind = call.name.startsWith('Loop') ? 'loop' : call.name.startsWith('Monitor') ? 'monitor' : undefined;
    if (!kind) return;
    const target = kind === 'loop' ? report.loops : report.monitors;
    if (error) { target.failed++; return; }
    if (details?.kind !== kind || details.tone !== 'success') return;
    const summaryId = /^(?:Loop|Monitor) #([a-zA-Z0-9_-]{1,128})(?:\s|$)/.exec(text(details.summary)?.slice(0, 160) ?? '')?.[1];
    const id = identifier(details[`${kind}Id`]) ?? identifier(details.id) ?? summaryId;
    if ((call.name === 'LoopCreate' || call.name === 'MonitorCreate') && details.action === 'create') scheduler(path, target, 'created', kind, id);
    if (call.name === 'LoopDelete' && details.action === 'delete') scheduler(path, target, 'deletedOrStopped', kind, identifier(call.args.id) ?? id);
    if (call.name === 'MonitorStop' && details.action === 'stop') scheduler(path, target, 'deletedOrStopped', kind, identifier(call.args.monitorId) ?? id);
    if (call.name === 'LoopUpdate' && call.args.status === 'completed') scheduler(path, target, 'completedObserved', kind, identifier(call.args.id) ?? id);
  }
  function wake(path: string, details: JsonObject | undefined, entryTime: number, content: unknown) {
    const id = identifier(details?.loopId), trigger = object(details?.trigger), source = text(trigger?.source);
    if (!details || !trigger) { increment(diagnostics, 'unsupported scheduler wakes'); return; }
    const heading = (text(content) ?? toolText(content)[0])?.slice(0, 256);
    if (heading && /^\[pi-loop\] Loop #[^\s]+ (?:expired|retired during session recovery) /.test(heading)) return;
    const time = typeof details.timestamp === 'number' ? details.timestamp : entryTime;
    if (source?.startsWith('monitor:') || id?.startsWith('monitor:')) {
      const filter = text(trigger.filter);
      let monitorId = identifier(details.monitorId) ?? identifier(trigger.monitorId);
      if (!monitorId && filter && filter.length <= 4096) {
        try { monitorId = identifier(object(JSON.parse(filter))?.monitorId); } catch { /* Opaque event filters need no interpretation. */ }
      }
      monitorId ??= id?.replace(/^monitor:/, '');
      scheduler(path, report.monitors, 'wakes', source ?? 'monitor', monitorId, time);
      if (source === 'monitor:done') scheduler(path, report.monitors, 'completedObserved', 'monitor', monitorId);
      if (source === 'monitor:error' || source === 'monitor:timeout') scheduler(path, report.monitors, 'failed', 'monitor', monitorId);
    } else if (trigger.type === 'event' || trigger.type === 'cron' || trigger.type === 'hybrid' || trigger.type === 'dynamic') {
      scheduler(path, report.loops, 'wakes', 'loop', id, time);
      if (details.recurring === false) scheduler(path, report.loops, 'completedObserved', 'loop', id);
    } else increment(diagnostics, 'unsupported scheduler wakes');
  }
  function add(transcript: Transcript) {
    const { kind, path, entries, inherited } = transcript;
    const states = new Map<string, BranchState>();
    const calls = new Map<string, Call[]>();
    const parents = new Map<string, string | null>();
    const edited = new Set<string>();
    const models = new Set<string>();
    const ancestor = (id: string, descendant: string | null) => {
      for (let at = descendant; at; at = parents.get(at) ?? null) if (at === id) return true;
      return false;
    };
    if (samples) for (const entry of entries) {
      if (entry.type === 'context_edit' && entry.time <= window.throughMs && typeof entry.data.targetId === 'string') edited.add(entry.data.targetId);
    }
    let active = false, modeOn = false, knownMode = false, playbookOn = false, workerReads = 0;
    for (const entry of entries) {
      if (entry.time > window.throughMs) continue;
      const { id, type, data, parentId } = entry;
      const included = inWindow(entry) && !inherited.has(id);
      let state = (parentId && states.get(parentId)) || initialState;
      if (parentId && !states.has(parentId) && included) increment(diagnostics, 'missing entry parents');
      parents.set(id, parentId && parents.has(parentId) ? parentId : null);
      const message = type === 'message' ? object(data.message) : undefined;
      if (type === 'message' && !text(message?.role)) {
        if (included) increment(diagnostics, 'invalid messages');
        states.set(id, state);
        continue;
      }
      if (type === 'compaction') {
        state = { ...systemState(state, object(data.systemMessage), true), lastCallDigest: undefined };
        if (included) report.compactions++;
      } else if (type === 'custom' && (data.customType === 'pi-mstack/mode' || data.customType === 'pstack-poteto-mode')) {
        const mode = object(data.data);
        const enabled = data.customType === 'pstack-poteto-mode' ? mode?.on : mode?.version === 1 ? mode.enabled : undefined;
        if (typeof enabled === 'boolean') state = { ...state, mode: enabled ? 'on' : 'off' };
        else if (included) increment(diagnostics, 'unsupported mode entries');
      } else if (message?.role === 'system') state = systemState(state, message, false);
      else if (message?.role === 'user') {
        state = { ...state, lastCallDigest: undefined };
        if (included) {
          const body = text(message.content) ?? toolText(message.content).join('\n');
          const skill = parseSkillBlock(body);
          if (skill && resourcePath(skill.location, `skills/${skill.name}/SKILL.md`)) increment(report.skillExpansions, skill.name);
          const correction = (skill ? skill.userMessage ?? '' : body).trim();
          if (kind === 'parent' && correction.length <= 320 && /^(?:no|stop|don['’]t|actually)(?![\p{L}\p{N}_])/iu.test(correction) && [...correction].length <= 160) {
            report.corrections++;
            if (!edited.has(id) && report.correctionSamples && report.correctionSamples.length < 5) report.correctionSamples.push(maskSample(correction));
          }
        }
      } else if (message?.role === 'assistant') {
        if (included) {
          if (message.stopReason === 'aborted') report.aborts++;
          const provider = text(message.provider), model = text(message.model);
          if (kind !== 'parent' && provider && model) models.add(label(`${provider}/${model}`));
        }
        for (const block of array(message.content)) {
          const tool = object(block);
          if (tool?.type !== 'toolCall') continue;
          const callId = identifier(tool.id), name = identifier(tool.name), args = object(tool.arguments);
          if (!callId || !name || !args) { if (included) increment(diagnostics, 'unsupported tool calls'); continue; }
          const digest = toolDigest(name, args);
          const shell = name === 'bash' && typeof args.command === 'string' ? inspectShellCommand(args.command) : undefined;
          const reads = name === 'read' && typeof args.path === 'string' ? [args.path] : shell?.reads ?? [];
          const launch = name === 'subagent' ? launchRequest(args, message.content) : undefined;
          if (included) {
            const metric = stats(name);
            metric.calls++;
            if (state.lastCallDigest === digest) metric.retries++;
            if (name === 'bash' && !shell) increment(diagnostics, 'invalid bash commands');
            if (shell?.sleepPoll) report.sleepPolls++;
            if (name === 'subagent' && !launch && args.action === undefined) increment(diagnostics, 'unsupported subagent requests');
            if (launch) {
              report.launchRequests[launch.kind]++;
              for (const child of launch.children) {
                recordChild(child, state.roles);
                const previous = state.failedModels?.get(child.agent);
                if (previous !== undefined && child.model !== previous) report.retryByOmissionOrSub++;
              }
            }
          }
          if (launch && state.failedModels) {
            const failedModels = new Map(state.failedModels);
            for (const child of launch.children) failedModels.delete(child.agent);
            state = { ...state, failedModels };
          }
          state = { ...state, lastCallDigest: digest };
          const key = correlationKey(callId, name), list = calls.get(key) ?? [];
          list.push({ entryId: id, name, args, included, launch, reads, terminalEntries: [] });
          calls.set(key, list);
        }
      } else if (message?.role === 'toolResult') {
        const name = identifier(message.toolName), callId = identifier(message.toolCallId);
        const candidates = name && callId ? calls.get(correlationKey(callId, name)) ?? [] : [];
        let call: Call | undefined;
        for (let i = candidates.length - 1; i >= 0; i--) {
          if (ancestor(candidates[i].entryId, parentId)) { call = candidates[i]; break; }
        }
        const duplicate = call?.terminalEntries.some(result => ancestor(result, parentId));
        if (!call || duplicate || typeof message.isError !== 'boolean') {
          if (included) {
            if (name) stats(name).unmatched++;
            increment(diagnostics, duplicate ? 'duplicate terminal results' : 'unmatched tool results');
          }
        } else {
          call.terminalEntries.push(id);
          if (call.launch?.kind === 'workflow') call.launch.result ??= message;
          const details = object(message.details);
          const error = message.isError || details?.tone === 'error' &&
            (details.kind === 'loop' && call.name.startsWith('Loop') || details.kind === 'monitor' && call.name.startsWith('Monitor') ||
             details.kind === 'workflow' && call.name.startsWith('Workflow') || details.kind === 'orchestration' && call.name.startsWith('Orchestration'));
          if (call.launch && !error && !inherited.has(id)) {
            const runId = identifier(details?.runId) ?? identifier(details?.asyncId);
            if (runId) acceptedRuns.add(correlationKey(path, runId));
          }
          if (call.launch?.kind === 'single' && error) {
            const child = call.launch.children[0];
            if (child.model) state = { ...state, failedModels: new Map(state.failedModels).set(child.agent, child.model) };
          }
          if (included) {
            const metric = stats(call.name);
            metric.results++;
            if (error) {
              metric.errors++;
              const category = errorCategory(call.name, message.content);
              increment(report.errorCategories, category);
              if (call.name === 'bash' && category === 'command timeout') report.bashTimeouts++;
            }
            if (call.launch) report.launchOutcomes[error ? 'failed' : 'accepted']++;
            const nested = object(message.nestedCalls);
            if (nested) {
              for (const _ of array(nested.calls)) increment(diagnostics, 'nested tool records');
              if (nested.complete !== true) increment(diagnostics, 'incomplete nested tool metadata');
            }
            if (!error) {
              for (const filename of call.reads) {
                const normalized = filename.replaceAll('\\', '/');
                const skill = /(?:^|\/)skills\/([^/]+)\/SKILL\.md$/.exec(normalized)?.[1];
                if (skill && resourcePath(normalized, `skills/${skill}/SKILL.md`)) increment(report.skills, skill);
                const playbook = /(?:^|\/)poteto-mode\/playbooks\/([^/]+)\.md$/.exec(normalized)?.[1];
                if (playbook && resourcePath(normalized, `${playbookPrefix}${playbook}.md`)) {
                  increment(report.playbooks, playbook);
                  if (state.mode === 'on') playbookOn = true;
                }
                if (kind !== 'parent' && resourcePath(normalized, 'skills/poteto-mode/worker.md')) workerReads++;
              }
            }
            schedulerResult(path, call, details, error);
          }
        }
      } else if (included && type === 'custom_message') {
        const details = object(data.details);
        if (data.customType === 'pi-loop') wake(path, details, entry.time, data.content);
        if (data.customType === 'subagent-notify') for (const run of array(details?.runs)) {
          const item = object(run), runId = identifier(item?.runId);
          if (runId && item?.status === 'failed') failureNotices.add(correlationKey(path, runId));
        }
      }
      states.set(id, state);
      if (included && ['message', 'custom', 'custom_message', 'compaction'].includes(type)) {
        active = true;
        modeOn ||= state.mode === 'on';
        knownMode ||= state.mode !== 'unknown';
      }
    }
    for (const list of calls.values()) for (const call of list) {
      if (call.included && call.launch?.kind === 'workflow') {
        const { children, literal } = workflowChildren(call.args, call.launch.reply, call.launch.result);
        if (literal) {
          report.workflowLiteralRequests += children.length;
          if (!children.length) increment(diagnostics, 'workflows without child evidence');
        }
        for (const child of children) recordChild(child, states.get(call.entryId)!.roles);
      }
      if (call.included && !call.terminalEntries.length) {
        stats(call.name).unmatched++;
        increment(diagnostics, 'calls without terminal results');
        if (call.launch) report.launchOutcomes.unresolved++;
      }
    }
    if (!active) return;
    if (kind === 'parent') {
      report.sessions.parents++;
      if (modeOn) report.sessions.modeOn++;
      if (!knownMode) report.sessions.modeUnknown++;
      if (playbookOn) report.sessions.modeOnWithPlaybook++;
    } else {
      report.sessions.children++;
      for (const model of models) increment(report.observedChildModels, model);
      if (transcript.ownerPath && transcript.runId && models.size) {
        const key = correlationKey(transcript.ownerPath, transcript.runId);
        const seen = observedRuns.get(key) ?? [];
        seen.push(...models);
        observedRuns.set(key, seen);
      }
      report.workerReads.total += workerReads;
      report.workerReads[workerReads === 0 ? 'zero' : workerReads === 1 ? 'one' : 'repeated']++;
    }
  }
  return { add, finish() {
    for (const key of failureNotices) {
      if (acceptedRuns.has(key)) report.laterChildFailures++;
      else increment(diagnostics, 'unmatched child failure notices');
    }
    for (const [key, models] of observedRuns) if (acceptedRuns.has(key)) {
      for (const model of models) increment(report.linkedChildModels, model);
    }
    report.neverOpened = bundledPlaybooks.filter(name => !report.playbooks[name]);
    return report;
  } };
}
export type InsightsReport = ReturnType<ReturnType<typeof createInsights>['finish']>;

function maskSample(value: string) {
  const clean = value.replace(/\s+/gu, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/\b(?:bearer\s+|(?:api[ _-]?key|password|secret|token)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '[redacted]')
    .replace(/\b(?:sk-[\w-]+|gh[opusr]_[\w]+|github_pat_[\w]+|xox[baprs]-[\w-]+|AKIA[A-Z0-9]{16})\b/g, '[redacted]');
  return [...clean].slice(0, 120).join('');
}

function plain(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replace(/[\\`*_\[\]()!|#~]/g, '\\$&');
}
const rate = (n: number, d: number) => d ? `${(100 * n / d).toFixed(1)}% (${n}/${d})` : 'n/a';
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const ranked = (values: Counts) => Object.entries(values).sort(([a, x], [b, y]) => y - x || compare(a, b));
const ranking = (values: Counts) => ranked(values).slice(0, 20).map(([name, count]) => `- \`${name}\`: ${count}`).join('\n') || 'None observed.';
const breakdown = (metrics: Record<string, number>) => Object.entries(metrics).map(([name, count]) => `${name}: ${count}`).join('; ');
export function renderInsights(report: InsightsReport, suggestions?: { status: string; rules?: readonly string[] }) {
  const { sessions, workerReads, window, correctionSamples } = report;
  const tools = Object.entries(report.tools).sort(([a, x], [b, y]) => y.calls - x.calls || compare(a, b)).slice(0, 20)
    .map(([name, tool]) => `| \`${name}\` | ${tool.calls} | ${tool.results} | ${rate(tool.errors, tool.results)} | ${tool.retries} | ${tool.unmatched} |`);
  return [
    '# Pstack insights', '', '## Window and coverage', '',
    `${new Date(window.fromMs).toISOString()} through ${new Date(window.throughMs).toISOString()} (inclusive, UTC).`,
    `Scope: local Pi session store, all projects. Parent sessions: ${sessions.parents}; child sessions: ${sessions.children}.`,
    '', '### Coverage diagnostics', '', ranking(report.diagnostics),
    '', '## Usage', '', `Mode-on parent sessions: ${sessions.modeOn}; parents with no mode evidence: ${sessions.modeUnknown}.`,
    `Compactions: ${report.compactions}; aborts: ${report.aborts}.`,
    '', '### Skill expansions', '', ranking(report.skillExpansions),
    '', '### Skill file opens', '', ranking(report.skills),
    '', '### Playbook opens', '', ranking(report.playbooks),
    '', '## Delegation', '', `Launch requests — ${breakdown(report.launchRequests)}.`,
    `Request outcomes — ${breakdown(report.launchOutcomes)}. Later failed runs (matched notices): ${report.laterChildFailures}.`,
    `Workflow child requests inferred from script literals only: ${report.workflowLiteralRequests}. These count toward selector checks, not confirmed starts.`,
    '', '### Requested children by agent', '', ranking(report.launchesByAgent),
    '', '### Requested child selectors', '', ranking(report.launchesByRequestedModel),
    '', '### Observed child models', '', ranking(report.observedChildModels),
    '', '### Child models linked to an accepted run', '', ranking(report.linkedChildModels),
    '', '## Scheduler', '', `Loops — ${breakdown(report.loops)}.`, `Monitors — ${breakdown(report.monitors)}.`,
    '', '## Friction', '', `Bash timeouts: ${report.bashTimeouts}; bash calls with a sleep in a loop or a wait of at least 30 seconds: ${report.sleepPolls}.`,
    `Short correction candidates: ${report.corrections}.`,
    '', '| Tool | Calls | Matched results | Error rate | Retries | Unmatched |', '| --- | ---: | ---: | ---: | ---: | ---: |', ...tools,
    '', '### Normalized error categories', '', ranking(report.errorCategories),
    '', '## Pstack checks', '', `Observed role adherence — ${breakdown(report.adherence)}.`,
    `Generic agent selectors (membership, not role attribution) — ${breakdown(report.genericSelectors)}.`,
    `Retry by omission or substitution after a rejected explicit selector: ${report.retryByOmissionOrSub}.`,
    '', '### Historical role evidence', '', ranking(report.roleEvidence),
    '', `Mode-on parents with an observed playbook read while enabled: ${rate(sessions.modeOnWithPlaybook, sessions.modeOn)}.`,
    'Bundled playbooks never observed opened: ' + (report.neverOpened.map(name => `\`${name}\``).join(', ') || 'none') + '.',
    `Child worker.md reads — ${breakdown(workerReads)}; reads/child: ${sessions.children ? (workerReads.total / sessions.children).toFixed(2) : 'n/a'}.`,
    '', '## Limitations', '',
    'Batch and workflow outcomes describe requests, not every child start. Bash reads use literal cat and sed paths in successful calls. A compound command can skip individual reads. Missing tool results are not successes. Rankings show up to 20 labels.',
    ...(correctionSamples ? ['', '## Correction samples', '', 'Best-effort credential masking; these excerpts can still contain sensitive text.', '',
      ...(correctionSamples.length ? correctionSamples.map(sample => `- ${plain(sample)}`) : ['None eligible.'])] : []),
    ...(suggestions ? ['', '## Suggestions', '', suggestions.status, '', ...(suggestions.rules ?? []).map(rule => `- ${plain(rule)}`)] : []),
    '',
  ].join('\n');
}
