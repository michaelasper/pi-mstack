import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { project } from './discovery.mjs';

test('measurement recomputes outcomes and fails closed on incomplete or out-of-scope work', t => {
  const dir = mkdtempSync(join(tmpdir(), 'intake-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const save = (path, value) => writeFileSync(join(dir, path), JSON.stringify(value));
  const task = project('intake');
  const cases = [
    {}, { code: 'AB3900' }, { title: ' ' }, { quantity: 1.2 }, { fee: '12' }, { days: 2.5 }, { rush: true },
  ].map((patch, index) => ({ patch, expected: index === 0 }));
  save('plan.json', { model: 'local/plain:high', chosen: [task], arms: [['current', 'guide']], count: '3' });
  const calls = Object.keys(task.files).map(file => ({ tool: 'open_file', file, completed: true }));
  calls.push({ tool: 'save_file', file: task.writable, completed: true });
  const trace = {
    delivered: true, models: ['local/plain'], calls,
    files: { ...task.files, 'cases.json': JSON.stringify(cases) },
  };
  const measure = () => spawnSync(process.execPath,
    [fileURLToPath(new URL('measure.mjs', import.meta.url)), dir], { encoding: 'utf8' });
  for (let i = 0; i < 3; i++) {
    const path = 'intake-' + i + '-current';
    mkdirSync(join(dir, path));
    save(path + '/result.json', { tokens: 50, paired: ['ignored'] });
    if (i !== 2) save(path + '/trace.json', trace);
  }
  assert.notEqual(measure().status, 0);
  const last = 'intake-2-current/trace.json';
  save(last, trace);
  const valid = measure();
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.stdout, /^METRIC discovery=6$/m);
  assert.match(valid.stdout, /^METRIC tokens=150$/m);
  save(last, { ...trace, calls: [...calls, { tool: 'save_file', file: 'gate.js' }] });
  assert.notEqual(measure().status, 0);
  save(last, { ...trace, models: ['local/other'] });
  assert.notEqual(measure().status, 0);
  cases[1].expected = true;
  save(last, { ...trace, files: { ...task.files, 'cases.json': JSON.stringify(cases) } });
  const wrong = measure();
  assert.notEqual(wrong.status, 0);
  assert.match(wrong.stdout, /^METRIC wrong_labels=1$/m);
});
