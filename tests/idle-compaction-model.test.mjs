import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIdleCompaction } from '../extensions/pstack/idle-compaction.ts';

const observation = (name, overrides = {}, aborted = false) => ({
  name, kind: 'settle', aborted,
  input: { enabled: true, idle: true, pending: false, percent: 90, model: { provider: 'p', id: 'm' }, session: 's1', ...overrides },
});
const callback = (name, target, outcome) => ({ name, kind: 'callback', target, outcome });
const actions = [
  observation('high'),
  observation('trigger', { percent: 80 }),
  observation('below-trigger', { percent: 79.9 }),
  observation('above-rearm', { percent: 70.1 }),
  observation('rearm', { percent: 70 }),
  observation('low', { percent: 69.9 }),
  observation('unknown', { percent: undefined }),
  observation('null', { percent: null }),
  observation('nan', { percent: Number.NaN }),
  observation('infinite', { percent: Infinity }),
  observation('negative-infinite', { percent: -Infinity }),
  observation('disabled', { enabled: false }),
  observation('aborted', {}, true),
  observation('busy', { idle: false }),
  observation('pending', { pending: true }),
  observation('no-model', { model: undefined }),
  observation('disabled-low', { enabled: false, percent: 60 }),
  observation('aborted-low', { percent: 60 }, true),
  observation('busy-low', { idle: false, percent: 60 }),
  observation('pending-low', { pending: true, percent: 60 }),
  observation('no-model-low', { model: undefined, percent: 60 }),
  observation('model-change', { model: { provider: 'p', id: 'm2' } }),
  observation('provider-change', { model: { provider: 'p2', id: 'm' } }),
  observation('session-change', { session: 's2' }),
  observation('collision-a', { model: { provider: 'p/custom', id: 'm' } }),
  observation('collision-b', { model: { provider: 'p', id: 'custom/m' } }),
  observation('empty-model', { model: { provider: '', id: '' } }),
  callback('success', 'latest', 'onComplete'),
  callback('failure', 'latest', 'onError'),
  callback('old-success', 'first', 'onComplete'),
  callback('old-failure', 'first', 'onError'),
  callback('previous-success', 'previous', 'onComplete'),
  callback('previous-failure', 'previous', 'onError'),
  { name: 'reset', kind: 'reset' },
  { name: 'close', kind: 'close' },
];
const byName = new Map(actions.map(action => [action.name, action]));

class ReferenceLedger {
  closed = false;
  permit = true;
  observedIdentity = undefined;
  attempts = [];

  get pending() { return this.attempts.find(attempt => !attempt.waiterDone); }
  get state() { return this.closed ? 'closed' : this.pending ? 'running' : this.permit ? 'armed' : 'disarmed'; }

  settle({ input, aborted }) {
    if (this.closed || aborted || !input.enabled) return false;
    const key = [input.session, input.model?.provider, input.model?.id];
    const changed = !this.observedIdentity || key.some((part, i) => part !== this.observedIdentity[i]);
    this.observedIdentity = key;
    if (changed && !this.pending) this.permit = true;
    const measurable = typeof input.percent === 'number' && Number.isFinite(input.percent);
    if (!input.model || !input.idle || input.pending || !measurable) return false;
    if (this.pending) return false;
    if (input.percent <= 70) this.permit = true;
    if (!this.permit || input.percent < 80) return false;
    assert.equal(this.attempts.filter(attempt => !attempt.nativeEnded).length, 0, 'admission requires no outstanding native work');
    this.permit = false;
    this.attempts.push({ waiterDone: false, nativeEnded: false });
    return true;
  }

  complete(index) {
    const attempt = this.attempts[index];
    if (!attempt) return;
    attempt.nativeEnded = true;
    attempt.waiterDone = true;
  }

  reset() {
    if (this.closed || this.pending) return;
    this.permit = true;
    this.observedIdentity = undefined;
  }

  close() {
    this.closed = true;
    for (const attempt of this.attempts) attempt.waiterDone = true;
  }
}

async function runTrace(names) {
  const ledger = new ReferenceLedger();
  const calls = [];
  const waiters = [];
  let input;
  const helper = createIdleCompaction(() => input.enabled);
  const ctx = {
    isIdle: () => input.idle,
    hasPendingMessages: () => input.pending,
    getContextUsage: () => input.percent === undefined ? undefined : { percent: input.percent },
    get model() { return input.model; },
    sessionManager: { getSessionId: () => input.session },
    compact: options => { calls.push(options); },
  };
  const prefix = [];
  try {
    for (const name of [...names, 'close']) {
      prefix.push(name);
      const action = byName.get(name);
      assert.ok(action, `unknown action ${name}`);
      if (action.kind === 'settle') {
        input = action.input;
        const admitted = ledger.settle(action);
        const result = helper.settled(ctx, action.aborted);
        if (admitted) {
          assert.ok(result instanceof Promise, 'every admission returns its completion promise');
          assert.ok(waiters.every(waiter => waiter.promise !== result), 'attempts own distinct completion promises');
          const waiter = { promise: result, done: false };
          result.then(() => { waiter.done = true; });
          waiters.push(waiter);
        } else {
          assert.equal(result, undefined, 'a non-admission returns no completion promise');
        }
      } else if (action.kind === 'callback') {
        const index = action.target === 'first' ? 0 : calls.length - (action.target === 'previous' ? 2 : 1);
        ledger.complete(index);
        calls[index]?.[action.outcome](Error('controlled native outcome'));
      } else {
        ledger[action.kind]();
        helper[action.kind]();
      }
      await Promise.resolve();
      assert.equal(calls.length, ledger.attempts.length, 'native requests match the independent admission ledger');
      assert.equal(helper.state(), ledger.state, 'public lifecycle state matches the specification');
      assert.deepEqual(waiters.map(waiter => waiter.done), ledger.attempts.map(attempt => attempt.waiterDone), 'callbacks and close resolve only their owned waiters');
      assert.ok(ledger.attempts.filter(attempt => !attempt.nativeEnded).length <= 1, 'single flight includes work still outstanding after close');
    }
  } catch (error) {
    throw new Error(`Replay trace: ${JSON.stringify(prefix)}`, { cause: error });
  } finally {
    helper.close();
  }
}

function* enumerate(alphabet, depth, prefix = []) {
  if (depth === 0) { yield prefix; return; }
  for (const name of alphabet) yield* enumerate(alphabet, depth - 1, [...prefix, name]);
}

function generatedTrace(seed, length) {
  let value = seed;
  return Array.from({ length }, () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return actions[value % actions.length].name;
  });
}

test('idle compaction ledger covers long failure, stale callback, identity, and terminal-close traces', async t => {
  const traces = [];
  for (const outcome of ['success', 'failure']) {
    for (const replay of ['old-success', 'old-failure']) {
      traces.push(['high', outcome, ...Array(16).fill('high'), 'above-rearm', 'rearm', 'trigger', replay, 'rearm', 'high', 'reset', 'high', 'success', replay, 'high']);
      traces.push(['high', outcome, 'model-change', replay, 'session-change', 'reset', 'high', 'failure', 'high', 'close', 'reset', 'model-change', replay, 'success']);
    }
  }
  traces.push(
    ['collision-a', 'failure', 'collision-b', 'old-success', 'failure', 'collision-b', 'collision-a', 'previous-failure', 'success'],
    ['high', 'model-change', 'failure', 'model-change', 'session-change', 'success', 'session-change'],
    ['high', 'close', 'reset', 'low', 'high', 'model-change', 'old-success', 'old-failure', 'close'],
  );
  for (const action of actions.filter(action => action.kind === 'settle')) {
    traces.push(['high', 'failure', action.name, action.name, 'high', 'success']);
    traces.push(['high', action.name, 'reset', 'failure', action.name, 'high', 'success']);
  }
  for (const trace of traces) await runTrace(trace);
  t.diagnostic(`${traces.length} policy and long lifecycle traces checked against fixed 80/70 specification`);
});

test('idle compaction matches the independent ledger for bounded exhaustive action traces', async t => {
  const alphabet = ['high', 'rearm', 'below-trigger', 'success', 'failure', 'old-success', 'reset', 'close', 'model-change', 'session-change'];
  let count = 0;
  for (const trace of enumerate(alphabet, 4)) { await runTrace(trace); count += 1; }
  t.diagnostic(`${count} exhaustive traces of depth 4, with verified close appended to each`);
});

test('idle compaction matches the independent ledger for fixed-seed generated action traces', async t => {
  for (let seed = 1; seed <= 128; seed += 1) {
    const trace = generatedTrace(seed, 128);
    await runTrace(trace);
    await runTrace(trace.filter(name => name !== 'close'));
  }
  t.diagnostic('256 generated traces of up to 128 actions, seeds 1 through 128, with and without early close');
});
