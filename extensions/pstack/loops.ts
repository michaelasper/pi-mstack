import { validateToolArguments, type ToolCall } from '@earendil-works/pi-ai';
import type { ExtensionAPI, ExtensionContext, SessionEntry } from '@earendil-works/pi-coding-agent';

type Input = Record<string, unknown>;
const object = (v: unknown): v is Input => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown) => typeof v === 'string' ? v : undefined;
const clean = (v: string) => v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
const preview = (value?: string) => {
  const line = clean(value?.slice(0, 512) ?? '');
  return line.length > 100 ? `${line.slice(0, 99)}…` : line || '—';
};
const tools = new Set(['LoopCreate', 'LoopUpdate', 'LoopDelete', 'MonitorCreate', 'MonitorUpdate', 'MonitorStop']);
type Observation = {
  id: string; kind: 'Loop' | 'Monitor'; prompt?: string; dynamic: boolean; paused: boolean;
  state?: string; metrics?: string; criteria?: string; wakes: number; repeats: number;
  current?: number; total?: number;
};

// pi-loop 0.8.x reports failed operations as normal results with tone=error.
// Match its structured cards, not arbitrary model text or tool output lines.
function receipt(name: string, input: Input, details: unknown) {
  if (!tools.has(name) || !object(details) || typeof details.summary !== 'string') return;
  const match = /^(Loop|Monitor) #(\d{1,20}) (.+)/.exec(details.summary);
  if (!match) return;
  const [, kind, id, label] = match;
  if ((kind !== 'Loop' && kind !== 'Monitor') || details.kind !== kind.toLowerCase() || !name.startsWith(kind)) return;
  const key = kind + id;
  if (details.action === 'create' && details.tone === 'success' && name === `${kind}Create`) {
    const row: Observation = {
      id, kind, dynamic: kind === 'Loop' && input.triggerType === 'idle' && label === 'active · idle-driven',
      prompt: text(kind === 'Loop' ? input.prompt : input.description), paused: false, wakes: 0, repeats: 0,
    };
    return { key, action: 'create' as const, row };
  }
  // Assistant history contains the pre-coercion arguments, unlike tool_call.
  const target = kind === 'Loop' ? input.id : input.monitorId;
  if (id !== (typeof target === 'number' && Number.isSafeInteger(target) ? String(target) : target)) return;
  if (details.tone === 'warning' && label === 'paused' &&
    ((name === 'LoopUpdate' && details.action === 'update') || (name === 'LoopDelete' && details.action === 'pause'))) return { key, action: 'pause' as const };
  if (details.tone !== 'success') return;
  if ((name === 'LoopDelete' && details.action === 'delete') || (name === 'MonitorStop' && details.action === 'stop') ||
    (name === 'LoopUpdate' && details.action === 'update' && label === 'completed')) return { key, action: 'end' as const };
  if (name === `${kind}Update` && details.action === 'update') return { key, action: 'progress' as const };
}

function nextRepeats(row: Observation, input: Input) {
  if (row.paused || (input.prompt !== undefined && input.prompt !== row.prompt) ||
    (input.doneCriteria !== undefined && input.doneCriteria !== row.criteria) ||
    (input.state !== undefined && input.state !== row.state) ||
    (input.metrics !== undefined && input.metrics !== row.metrics)) return 0;
  return row.repeats + 1;
}

// Replay only reported fields using Pi’s own coercion. Transcript arguments
// precede validation; MonitorUpdate merges partial updates in the runtime.
const monitorUpdate = {
  name: 'MonitorUpdate', description: 'Monitor progress',
  parameters: { type: 'object', properties: {
    current: { type: 'number' }, total: { type: 'number' }, message: { type: 'string' },
  } },
};

function apply(rows: Map<string, Observation>, event: NonNullable<ReturnType<typeof receipt>>, input: Input) {
  if (event.action === 'create') { rows.set(event.key, event.row); return; }
  if (event.action === 'end') { rows.delete(event.key); return; }
  const row = rows.get(event.key);
  if (!row) return;
  if (event.action === 'pause') { row.paused = true; row.repeats = 0; return; }
  if (row.kind === 'Monitor') {
    if (typeof input.current === 'number') row.current = input.current;
    if (typeof input.total === 'number') row.total = input.total;
    row.state = text(input.message) ?? row.state;
    return;
  }
  if (row.dynamic) {
    row.repeats = nextRepeats(row, input);
    row.paused = false;
  }
  row.prompt = text(input.prompt) ?? row.prompt;
  row.state = text(input.state) ?? row.state;
  row.metrics = text(input.metrics) ?? row.metrics;
  row.criteria = text(input.doneCriteria) ?? row.criteria;
}

function wake(rows: Map<string, Observation>, data: unknown, content: unknown) {
  if (!object(data) || !object(data.trigger) || typeof data.loopId !== 'string') return;
  if (typeof content === 'string' && /^\[pi-loop\] Loop #\d+ (?:expired|retired during session recovery) and was /.test(content)) {
    rows.delete('Loop' + data.loopId);
    return;
  }
  const { source, filter } = data.trigger;
  if (source === 'monitor:done' || source === 'monitor:timeout' || source === 'monitor:error') {
    if (typeof filter === 'string' && filter.length <= 4096) {
      try {
        const id = JSON.parse(filter)?.monitorId;
        if (typeof id === 'string') rows.delete('Monitor' + id);
      } catch { /* Not a monitor ID filter. */ }
    }
  }
  const key = data.loopId.startsWith('monitor:') ? 'Monitor' + data.loopId.slice(8) : 'Loop' + data.loopId;
  const row = rows.get(key);
  if (!row) return;
  if (row.kind === 'Loop' && data.recurring === false) rows.delete(key);
  else {
    row.wakes++;
    row.paused = false;
  }
}

// Read-only reconstruction: no new session records, no store access, no authority.
export function branchLoops(entries: readonly SessionEntry[]) {
  const rows = new Map<string, Observation>();
  const calls = new Map<string, ToolCall>();
  for (const entry of entries) {
    if (entry.type === 'custom_message' && entry.customType === 'pi-loop') wake(rows, entry.details, entry.content);
    if (entry.type !== 'message') continue;
    const message = entry.message;
    if (message.role === 'assistant' && Array.isArray(message.content)) {
      for (const call of message.content) {
        if (call?.type === 'toolCall' && tools.has(call.name) && object(call.arguments)) calls.set(call.id, call);
      }
    } else if (message.role === 'toolResult') {
      const call = calls.get(message.toolCallId);
      calls.delete(message.toolCallId);
      if (!call || call.name !== message.toolName || message.isError) continue;
      const event = receipt(call.name, call.arguments, message.details);
      if (!event) continue;
      let input: Input = call.arguments;
      if (call.name === monitorUpdate.name) {
        try { input = validateToolArguments(monitorUpdate, call); }
        catch { continue; } // An unreadable historical report must not break cleanup.
      }
      apply(rows, event, input);
    }
  }
  return [...rows.values()];
}

export function loopReport(entries: readonly SessionEntry[], cleanup = false) {
  const rows = branchLoops(entries);
  if (!rows.length) return cleanup ? '' : 'No outstanding loops or monitors observed on this branch. Check LoopList and MonitorList for live status.';
  const shown = rows.slice(-20);
  const header = `Branch observations only, not live status or ownership${rows.length > shown.length ? ` (showing ${shown.length} of ${rows.length})` : ''}.`;
  const controls = 'Verify IDs before stopping anything: /loop → View loops, or MonitorList then MonitorStop.';
  const lines = shown.map(row => {
    const label = `${row.kind} #${row.id}${row.paused ? ' (paused)' : ''}`;
    if (cleanup) return label;
    const fields = [label, preview(row.prompt), `wakes: ${row.wakes}`, `state: ${preview(row.state)}`];
    if (row.current !== undefined) fields.push(`progress: ${row.current}${row.total && row.total > 0 ? '/' + row.total : ''}`);
    if (row.metrics) fields.push(`metrics: ${preview(row.metrics)}`);
    if (row.dynamic) fields.push(`done: ${preview(row.criteria)}`, `unchanged: ${row.repeats}`);
    return fields.join(' · ');
  });
  return [header, cleanup ? `Nothing stopped. Review ${lines.join(', ')}.` : lines.join('\n'), controls].join('\n');
}

// A same-named tool from another extension must not have its input rewritten.
function nativePair(pi: ExtensionAPI) {
  const tools = pi.getAllTools().filter(tool => tool.name === 'LoopCreate' || tool.name === 'LoopUpdate');
  const path = tools[0]?.sourceInfo?.path;
  return tools.length === 2 && tools[0].name !== tools[1].name && path === tools[1].sourceInfo?.path &&
    typeof path === 'string' && /[\\/]@trevonistrevon[\\/]pi-loop[\\/]dist[\\/]index\.js$/.test(path);
}

export function registerLoopGuard(pi: ExtensionAPI, enabled: (ctx: ExtensionContext) => boolean) {
  pi.registerFlag('pstack-loop-stall-limit', { type: 'string', description: 'Pause new Poteto Mode idle loops after N unchanged updates (1–100). Default: warn only.' });
  // Only live, successful mode-on creations arm the guard. Never act on a
  // historical ID after a fork, tree change, reload, or session switch.
  const live = new Map<string, Observation>();
  const pending = new Map<string, { call: string; notice?: string }>();
  let limit: number | undefined;
  function reset() { live.clear(); pending.clear(); }
  pi.on('session_start', (_event, ctx) => {
    reset();
    const raw = pi.getFlag('pstack-loop-stall-limit');
    limit = typeof raw === 'string' && /^(?:[1-9]\d?|100)$/.test(raw) ? Number(raw) : undefined;
    if (raw !== undefined && !limit && ctx.hasUI) ctx.ui.notify('Invalid --pstack-loop-stall-limit. Expected 1–100; using warnings only.', 'warning');
  });
  pi.on('session_shutdown', reset);
  pi.on('session_tree', reset);
  pi.on('turn_end', () => pending.clear());
  pi.on('tool_call', (event, ctx) => {
    if (event.toolName !== 'LoopUpdate' || event.parentToolCallId !== undefined) return;
    const input: Input = event.input;
    if (input.status !== 'continue' || typeof input.id !== 'string') return;
    const row = live.get('Loop' + input.id);
    if (!row || !enabled(ctx) || !nativePair(pi)) return;
    if (!clean(text(input.doneCriteria ?? row.criteria) ?? '')) {
      return { block: true, reason: `Loop #${row.id} not updated. Retry LoopUpdate with nonblank doneCriteria describing the overall stop condition.` };
    }
    // Pi preflights parallel siblings before executing any of them.
    if (pending.has(row.id)) return { block: true, reason: `Loop #${row.id} already has a pending update. Continue only once per wake.` };
    const request: { call: string; notice?: string } = { call: event.toolCallId };
    pending.set(row.id, request);
    const count = nextRepeats(row, input);
    if (count < (limit ?? 3)) return;
    if (limit) input.status = 'paused';
    request.notice = `Loop #${row.id}: ${count} unchanged updates. ${limit ? 'Operator stall limit reached; review in /loop before resuming.' : 'Recheck the plan or use a longer interval. An unchanged check alone is not a blocker.'}`;
  });
  pi.on('tool_result', (event, ctx) => {
    if (event.parentToolCallId !== undefined || !event.toolName.startsWith('Loop')) return;
    const id = event.toolName === 'LoopUpdate' ? text(event.input.id) : undefined;
    const request = id ? pending.get(id) : undefined;
    if (id && request?.call === event.toolCallId) pending.delete(id);
    if (event.isError) return;
    const result = receipt(event.toolName, event.input, event.details);
    if (!result) return;
    if (result.action === 'create' && (!result.row.dynamic || !enabled(ctx) || !nativePair(pi))) {
      live.delete(result.key);
      return;
    }
    apply(live, result, event.input);
    const notice = request?.call === event.toolCallId ? request.notice : undefined;
    if (!notice || (limit ? result.action !== 'pause' : result.action !== 'progress')) return;
    if (ctx.hasUI) ctx.ui.notify(notice, 'warning');
    return { content: [...event.content, { type: 'text', text: notice }] };
  });
  return reset;
}
