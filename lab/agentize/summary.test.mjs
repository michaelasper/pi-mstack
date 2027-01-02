import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { summarize } from './summary.mjs';

test('a failed twin loses the pair, not the round, and missing cells stay in the denominator', t => {
  const root = mkdtempSync(join(tmpdir(), 'record-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tasks = ['parcel', 'freight', 'press', 'handoff'];
  const plan = { selection: 'field', count: '2', model: 'local/plain:high',
    arms: [['none'], ['previous'], ['current']], chosen: tasks.map(name => ({ name })) };
  writeFileSync(join(root, 'plan.json'), JSON.stringify(plan));
  for (const task of tasks) {
    const dir = join(root, task + '-0-none');
    mkdirSync(dir);
    writeFileSync(join(dir, 'result.json'), JSON.stringify({
      task, round: 0, arm: 'none', pass: task !== 'freight', ms: 20, tokens: 5,
    }));
    writeFileSync(join(dir, 'trace.json'), JSON.stringify({
      delivered: true, models: ['local/plain'], inScope: true, readAll: true,
    }));
  }
  const [first, ...others] = summarize(root);
  assert.deepEqual(first, { model: plan.model, round: 0, arm: 'none', attempts: 4, passed: 3,
    dispatch: false, routes: true, carry: true, ms: 80, tokens: 20, errors: [] });
  writeFileSync(join(root, 'freight-0-none', 'result.json'), JSON.stringify({
    task: 'freight', round: 0, arm: 'none', pass: false, error: 'Malformed reply', ms: 20, tokens: 5,
  }));
  assert.deepEqual(summarize(root)[0], { ...first, errors: [{ task: 'freight', error: 'Malformed reply' }] });
  assert.equal(others.length, 5);
  assert.ok(others.every(r => r.passed === 0 && r.attempts === 4 && r.errors.length === 4 && r.tokens === null));
});
