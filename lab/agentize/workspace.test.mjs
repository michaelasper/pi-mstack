import { piArgs, scope } from './session.mjs';
import { duration } from './duration.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('an audit cannot skip its input, write then revert, or read another project', () => {
  const read = { tool: 'open_file', file: 'index.js', completed: true };
  assert.equal(scope(duration, [{ ...read, completed: false }], duration.files).readAll, false);
  assert.deepEqual(scope(duration, [read], duration.files), { changed: [], inScope: true, readAll: true });
  assert.equal(scope(duration, [], duration.files).readAll, false);
  assert.equal(scope(duration, [read, { ...read, tool: 'save_file' }], duration.files).inScope, false);
  assert.equal(scope(duration, [read, { ...read, file: 'outside' }], duration.files).inScope, false);
  assert.equal(scope(duration, [read], { 'index.js': 'changed' }).inScope, false);
});

test('offline Pi can edit fixture files but cannot open or replace sibling files', t => {
  const home = mkdtempSync(join(tmpdir(), 'office-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cwd = join(home, 'ledger');
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'ledger.ts'), 'before');
  writeFileSync(join(home, 'other'), 'untouched');
  const calls = [
    { name: 'open_file', arguments: { name: 'ledger.ts' } },
    { name: 'open_file', arguments: { name: '../other' } },
    { name: 'save_file', arguments: { name: '../other', text: 'no' } },
    { name: 'save_file', arguments: { name: 'ledger.ts', text: 'after' } },
  ];
  const plan = join(home, 'plan');
  const log = join(home, 'capture');
  writeFileSync(plan, JSON.stringify(calls));
  const stdout = execFileSync(process.execPath, [
    ...piArgs,
    '-e', join(root, 'tests/fixtures/provider.ts'), '--model', 'mstack-test/script/model:off', 'EXECUTE_TEST_PLAN',
  ], { cwd, encoding: 'utf8', timeout: 30000,
    env: { PATH: process.env.PATH, HOME: home, PI_CODING_AGENT_DIR: join(home, 'agent'), MSTACK_PLAN: plan, MSTACK_CAPTURE: log } });
  const requests = readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(requests[0].tools.sort(), ['open_file', 'save_file']);
  const results = stdout.trim().split('\n').map(JSON.parse).filter(e => e.type === 'tool_execution_end');
  assert.deepEqual(results.map(e => e.isError), [false, true, true, false]);
  assert.equal(readFileSync(join(home, 'other'), 'utf8'), 'untouched');
  assert.equal(readFileSync(join(cwd, 'ledger.ts'), 'utf8'), 'after');
});
