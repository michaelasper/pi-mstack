import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compiler } from './compiler.mjs';
import { clean, duration } from './duration.mjs';
import { archive } from './archive.mjs';
import { carry } from './carry.mjs';
import { dispatches, routes } from './field.mjs';
import { audit, enforce } from './grade.mjs';

test('the original package is clean and seeded lines point to executable violations', () => {
  const original = clean.files['index.js'];
  const locations = source => source.split('\n').flatMap((line, i) =>
    /(?<![=!])[!=]=(?!=)/.test(line) ? ['index.js:' + (i + 1)] : []);
  assert.deepEqual(locations(original), []);
  assert.deepEqual(locations(duration.files['index.js']), ['index.js:29', 'index.js:50']);
  assert.deepEqual(duration.findings, locations(duration.files['index.js']));
});

test('missing, swapped, repeated and spurious locations cannot pass', () => {
  assert.equal(audit(duration.findings, '["index.js:50","index.js:29"]').pass, true);
  assert.deepEqual(audit(duration.findings, '["index.js:29","index.js:31"]'),
    { hits: 1, missing: ['index.js:50'], extra: ['index.js:31'], pass: false });
  assert.equal(audit(duration.findings, '["index.js:29","index.js:29","index.js:50"]').pass, false);
  assert.equal(audit([], '["index.js:29"]').pass, false);
  assert.equal(audit([], '[]').pass, true);
  for (const bad of ['', 'null', '{}', '[12]', '["not a location"]']) assert.throws(() => audit([], bad));
});

test('the withheld project distinguishes missing delivery from a wrong destination', () => {
  const lines = archive.files['receipts.js'].split('\n');
  assert.deepEqual(archive.findings, ['receipts.js:10', 'receipts.js:21']);
  assert.match(lines[8], /store\.preview/);
  assert.match(lines[9], /link: .*order\.id/);
  assert.match(lines[19], /store\.save\(order\.id/);
  assert.match(lines[20], /link: .*order\.previousId/);
});

test('the real compiler misses all regressions initially and rejects each for the right reason after tightening', () => {
  const initial = JSON.parse(compiler.files['tsconfig.json']);
  const before = enforce(initial);
  assert.equal(before.pass, false);
  assert.deepEqual(before.results.map(r => r.pass), [true, false, false, false, true, true]);
  assert.ok(before.results.every(r => r.diagnostics.length === 0));
  const after = enforce(compiler.reference);
  assert.equal(after.pass, true, JSON.stringify(after.results));
  assert.deepEqual(after.results.map(r => r.diagnostics), [[], [2532], [7030], [7029], [], []]);
  assert.throws(() => enforce({ ...initial, include: [] }));
  assert.throws(() => enforce({ ...initial, extends: './other.json' }));
  assert.throws(() => enforce({ ...initial, compilerOptions: { ...initial.compilerOptions, strict: false } }));
});

test('model-visible projects do not reveal the grading setup', () => {
  for (const task of [duration, clean, compiler, archive, carry, ...dispatches, routes]) {
    const visible = [task.name, task.prompt, task.reply, ...Object.keys(task.files), ...Object.values(task.files)].join('\n');
    assert.doesNotMatch(visible, /\b(eval|test|judge|experiment|rubric|score|compare|benchmark|candidate|arena)\b/i);
  }
});
