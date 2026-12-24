import { test } from 'node:test';
import assert from 'node:assert/strict';
import { branchLoops, loopReport, registerLoopGuard } from '../extensions/pstack/loops.ts';

const idle = { triggerType: 'idle', trigger: 'idle', prompt: 'Check the build' };
const card = (summary, action = 'update', tone = 'success') => ({ kind: summary.startsWith('Loop') ? 'loop' : 'monitor', summary, action, tone });
const created = card('Loop #1 active · idle-driven', 'create');
const updated = card('Loop #1 updated');
const update = { id: '1', status: 'continue', state: 'pending', metrics: '2/4' };

function fixture(limit, source = '/node_modules/@trevonistrevon/pi-loop/dist/index.js') {
  const handlers = new Map(), notices = [];
  const ctx = { hasUI: true, ui: { notify: text => notices.push(text) } };
  const pi = {
    registerFlag() {}, getFlag: () => limit,
    on: (name, handler) => handlers.set(name, handler),
    getAllTools: () => ['LoopCreate', 'LoopUpdate'].map(name => ({ name, sourceInfo: { path: source } })),
  };
  let enabled = true;
  const reset = registerLoopGuard(pi, () => enabled);
  const emit = (name, data) => handlers.get(name)(data, ctx);
  emit('session_start');
  let count = 0;
  function run(toolName, input, details, extra = {}) {
    const event = { toolName, toolCallId: 'id' + ++count, input: { ...input }, content: [], isError: false, ...extra };
    const decision = emit('tool_call', event);
    const result = decision?.block ? undefined : emit('tool_result', { ...event, details });
    return { decision, input: event.input, result };
  }
  return { run, emit, notices, reset, mode: on => { enabled = on; } };
}

test('warn without rewriting, inherit progress, and count only successful unchanged updates', () => {
  const { run, notices } = fixture();
  run('LoopCreate', idle, created);
  for (const value of [undefined, '\n \t', '\u200b']) {
    assert.equal(run('LoopUpdate', { ...update, doneCriteria: value }, updated).decision.block, true);
  }
  run('LoopUpdate', { ...update, doneCriteria: 'tests pass' }, updated);
  run('LoopUpdate', update, updated, { isError: true });
  run('LoopUpdate', update, card('Loop #1 rejected', 'update', 'error'));
  run('LoopUpdate', update, updated);
  run('LoopUpdate', { id: '1', status: 'continue', nextInterval: '2m' }, updated);
  assert.deepEqual(notices, []);
  const warned = run('LoopUpdate', update, updated);
  assert.equal(warned.input.status, 'continue');
  assert.match(warned.result.content[0].text, /3 unchanged updates/);
  assert.equal(notices.length, 1);
  assert.equal(run('LoopUpdate', { ...update, metrics: '3/4' }, updated).result, undefined);
  assert.equal(run('LoopUpdate', { ...update, doneCriteria: ' ' }, updated).decision.block, true);
});

test('guard does not assume authority for other scopes, providers, or controller types', () => {
  for (const reason of ['off', 'failed', 'scheduled', 'nested', 'foreign', 'session_start', 'session_shutdown', 'session_tree', 'reset', 'completed', 'deleted']) {
    const f = fixture('1', reason === 'foreign' ? '/custom/index.js' : undefined);
    if (reason === 'off') f.mode(false);
    f.run('LoopCreate', idle, reason === 'scheduled' ? card('Loop #1 active · 1h', 'create') : created,
      { isError: reason === 'failed', parentToolCallId: reason === 'nested' ? 'outer' : undefined });
    f.mode(true);
    if (reason.startsWith('session_')) f.emit(reason);
    if (reason === 'reset') f.reset();
    if (reason === 'completed') f.run('LoopUpdate', { id: '1', status: 'completed' }, card('Loop #1 completed'));
    if (reason === 'deleted') f.run('LoopDelete', { id: '1' }, card('Loop #1 deleted', 'delete'));
    assert.equal(f.run('LoopUpdate', update, updated).decision, undefined, reason);
  }
});

test('parallel continues cannot both pass the same preflight, and turn end frees a blocked reservation', () => {
  const { run, emit } = fixture('1');
  run('LoopCreate', idle, created);
  const event = { toolName: 'LoopUpdate', input: { ...update, doneCriteria: 'green' }, toolCallId: 'first' };
  assert.equal(emit('tool_call', event), undefined);
  const second = { ...event, toolCallId: 'second' };
  assert.equal(emit('tool_call', second).block, true);
  emit('turn_end');
  assert.equal(emit('tool_call', second), undefined);
  emit('tool_result', { ...second, details: updated });
  assert.equal(run('LoopUpdate', update, card('Loop #1 paused', 'update', 'warning')).input.status, 'paused');
});

test('explicit limit accepts genuine progress and never changes a terminal request', () => {
  const { run } = fixture('1');
  run('LoopCreate', idle, created);
  const paused = card('Loop #1 paused', 'update', 'warning');
  assert.equal(run('LoopUpdate', { id: '1', status: 'paused' }, paused).decision, undefined);
  for (const changes of [{ doneCriteria: 'green' }, { metrics: '3/4' }, { state: 'retry' }, { prompt: 'new goal' }]) {
    assert.equal(run('LoopUpdate', { ...update, ...changes }, updated).input.status, 'continue');
  }
  const result = run('LoopUpdate', update, paused);
  assert.equal(result.input.status, 'paused');
  assert.match(result.result.content[0].text, /Operator stall limit/);
  assert.equal(run('LoopUpdate', { id: '1', status: 'completed' }, card('Loop #1 completed')).input.status, 'completed');
});

function pair(id, name, args, details, isError = false) {
  return [
    { type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', name, id, arguments: args }] } },
    { type: 'message', message: { role: 'toolResult', toolName: name, toolCallId: id, isError, details } },
  ];
}
const wake = (loopId, trigger, recurring = true) => ({ type: 'custom_message', customType: 'pi-loop', details: { loopId, trigger, recurring } });

test('branch replay pairs calls, distinguishes monitor IDs, and hides commands, control bytes and failed updates', () => {
  const entries = [
    ...pair('a', 'LoopCreate', idle, created),
    ...pair('b', 'MonitorCreate', { command: 'SECRET', description: 'build\n\x1b[31mtest' }, card('Monitor #1 running · build', 'create')),
    ...pair('c', 'LoopUpdate', { ...update, doneCriteria: 'green' }, updated),
    ...pair('d', 'LoopUpdate', { ...update, state: 'SECRET' }, updated, true),
    ...pair('e', 'MonitorUpdate', { monitorId: '1', message: 'compiling' }, card('Monitor #1 · compiling')),
    wake('1', { type: 'dynamic' }),
    wake('monitor:1', { type: 'event', source: 'monitor:started' }, false),
  ];
  const report = loopReport(entries);
  assert.match(report, /Loop #1.*wakes: 1.*state: pending.*2\/4.*done: green/);
  assert.match(report, /Monitor #1.*build.*test.*wakes: 1.*compiling/);
  assert.doesNotMatch(report, /SECRET|\x1b|build\n/);
  assert.doesNotMatch(loopReport(entries, true), /Check the build|compiling/);
  const completed = pair('f', 'LoopUpdate', { id: '1', status: 'completed' }, card('Loop #1 completed'));
  const done = wake('2', { type: 'event', source: 'monitor:done', filter: '{"monitorId":"1"}' }, false);
  assert.equal(loopReport([...entries, ...completed, done], true), '');
  assert.equal(branchLoops(entries).length, 2, 'sibling branch unaffected');
  assert.equal(branchLoops([...entries, ...pair('g', 'MonitorStop', { monitorId: '1' }, card('Monitor #1 stopped', 'stop'))]).length, 1);
  assert.deepEqual(branchLoops([...completed, entries[1]]), []);
});

test('monitor progress merges partial updates without exposing tool output or failed attempts', () => {
  const entries = pair('a', 'MonitorCreate', { command: 'SECRET', description: 'Build' }, card('Monitor #1 running · SECRET', 'create'));
  const progress = (id, args, error = false) => entries.push(...pair(id, 'MonitorUpdate', { monitorId: '1', ...args }, card('Monitor #1 · SECRET'), error));
  progress('b', { current: 0, total: 20, message: 'compiling' });
  assert.match(loopReport(entries), /progress: 0\/20/);
  progress('c', { current: '4' });
  progress('d', { current: 19, message: 'SECRET' }, true);
  assert.match(loopReport(entries), /state: compiling.*progress: 4\/20/);
  progress('e', { total: '' });
  assert.match(loopReport(entries), /progress: 4\n/);
  progress('f', { current: false, total: true });
  progress('g', { current: 'bad data' });
  assert.match(loopReport(entries), /progress: 0\/1/);
  assert.doesNotMatch(loopReport(entries), /SECRET/);
  assert.doesNotMatch(loopReport(entries, true), /compiling|progress:/);
});

test('raw numeric IDs correlate with native string IDs; scheduled journaling does not resume', () => {
  const entries = [
    ...pair('a', 'LoopCreate', { trigger: '1h' }, card('Loop #1 active · hourly', 'create')),
    ...pair('b', 'LoopDelete', { action: 'pause', id: 1 }, card('Loop #1 paused', 'pause', 'warning')),
    ...pair('c', 'LoopUpdate', { ...update, id: 1 }, card('Loop #1 journaled')),
    ...pair('d', 'MonitorCreate', {}, card('Monitor #1 running · build', 'create')),
    ...pair('e', 'MonitorStop', { monitorId: 1 }, card('Monitor #1 stopped', 'stop')),
  ];
  assert.equal(branchLoops(entries).length, 1);
  assert.match(loopReport(entries), /Loop #1 \(paused\).*state: pending/);
  assert.deepEqual(branchLoops([...entries, ...pair('f', 'LoopDelete', { id: 1 }, card('Loop #1 deleted', 'delete'))]), []);
});

test('one-shot wakes and expiry retire observations; malformed filters are inert', () => {
  const entries = pair('a', 'LoopCreate', { prompt: 'once' }, card('Loop #1 active · event', 'create'));
  assert.equal(branchLoops([...entries, wake('1', { type: 'event' }, false)]).length, 0);
  assert.equal(branchLoops([...entries, { ...wake('1', { type: 'cron' }), content: '[pi-loop] Loop #1 expired and was removed.' }]).length, 0);
  assert.equal(branchLoops([...entries, wake('2', { type: 'event', source: 'monitor:done', filter: '{' })]).length, 1);
});
