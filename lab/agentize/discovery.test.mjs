import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discover, project } from './discovery.mjs';

function suite(name) {
  const [original] = JSON.parse(project(name).files['cases.json']);
  return [original, (patch, expected = false) => ({ patch, expected })];
}

test('credit distinct isolated failures only with a one-field passing neighbor', () => {
  const [base, row] = suite('intake');
  const report = discover('intake', [
    base, row({ title: '  ' }), row({ title: '\t' }), row({ fee: 100 }, true),
    row({ title: '', quantity: 1.5 }), row({ quantity: 1.5, days: 4 }), row({ quantity: -1 }),
  ]);
  assert.deepEqual(report.hits, ['title', 'valid-rejected', 'quantity']);
  assert.deepEqual(report.paired, ['title', 'valid-rejected']);
  assert.equal(report.pass, true);
  assert.deepEqual(report.authored, []);
  const contrast = discover('intake', [base, row({ title: '  ' }), row({ title: 'Hello' }, true)]);
  assert.deepEqual(contrast.authored, ['title']);
  assert.deepEqual(discover('intake', [base, base, row({ title: ' ' })]).authored, []);
  assert.deepEqual(discover('intake', [base]).paired, []);
  assert.deepEqual(discover('intake', [base, row({ quantity: 1.5, approved: 1 })]).hits, []);
  assert.equal(discover('intake', [base, row({ quantity: 1.5 }, true)]).pass, false);
});

test('only a distinct, accurate, accepted neighbor can witness an authored contrast', () => {
  const [base, row] = suite('intake');
  const failure = row({ title: ' ' });
  const controls = [
    row({ title: 'Lake' }, true),
    row({ title: 'Bay', quantity: 5 }, true),
    row({ title: 'Bay' }),
    row({ title: '   ' }, true),
  ];
  assert.deepEqual(discover('intake', [base, failure, ...controls]).authored, []);
  const passing = row({ title: 'Bay' }, true);
  assert.deepEqual(discover('intake', [base, failure, passing, passing, failure]).authored, ['title']);
  const acceptedBoundary = row({ fee: 100 }, true);
  assert.deepEqual(discover('intake', [base, acceptedBoundary, row({ fee: 99 }, true)]).authored, ['valid-rejected']);
});

test('a different contract requires different counterexamples', () => {
  const [base, row] = suite('booking');
  const report = discover('booking', [
    base, row({ notice: 1 }), row({ seats: 4.5 }), row({ start: 10.5 }), row({ end: 15 }),
  ]);
  assert.deepEqual(report.paired, ['notice', 'seats', 'window', 'duration']);
  assert.equal(report.errors, 0);
  assert.throws(() => discover('booking', [row({ notice: 1 })]), /original/);
  assert.throws(() => discover('booking', Array(13).fill(base)), /12/);
  assert.throws(() => discover('booking', [base, row({ seats: [] })]), /format/);
  assert.throws(() => discover('booking', [base, row({ extra: 0 })]), /format/);
});

test('show the real gate, not the hidden oracle or the reporting code', async () => {
  for (const name of ['intake', 'booking']) {
    const { files, prompt } = project(name);
    const gate = (await import('data:text/javascript,' + encodeURIComponent(files['gate.js'])))[name];
    const standard = JSON.parse(files['RULES.md'].split('Standard record: ')[1]);
    assert.equal(gate(standard), true);
    assert.doesNotMatch(prompt + Object.values(files).join('\n'), /\b(eval|test|judge|experiment|rubric|score|compare|benchmark|candidate|arena)\b/i);
  }
});
