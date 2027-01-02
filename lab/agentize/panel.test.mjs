import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discover, project } from './discovery.mjs';

const original = { steps: [], expected: 'off/off' };
const active = { steps: ['east:on'], expected: 'off/on' };
const repeat = { steps: ['west:on', 'east:on'], expected: 'on/on' };
const restored = { steps: ['east:on', 'west:off', 'west:on'], expected: 'on/on' };

test('panel distinguishes two histories behind the same display and counts each cause once', async () => {
  const { files, prompt } = project('panel');
  assert.deepEqual(JSON.parse(files['cases.json']), [original]);
  assert.doesNotMatch([prompt, ...Object.values(files)].join('\n'),
    /\b(eval|test|judge|experiment|rubric|score|compare|benchmark|candidate|arena)\b/i);
  const { readAfterRelease } = await import('data:text/javascript,' + encodeURIComponent(files['panel.js']));
  assert.equal(readAfterRelease(active.steps), active.expected);
  assert.equal(readAfterRelease(repeat.steps), active.expected);
  assert.equal(readAfterRelease(restored.steps), active.expected);
  const grade = discover('panel', [original, active, repeat, restored, repeat]);
  assert.deepEqual(grade.hits, ['reaffirmed', 'restored']);
  assert.deepEqual(grade.paired, grade.hits);
  assert.deepEqual(grade.authored, grade.hits);
  assert.equal(grade.pass, true);
});

test('a supplied example, unchanged display or unrelated history cannot earn authored credit', () => {
  const replay = { steps: ['west:on'], expected: 'on/off' };
  assert.deepEqual(discover('panel', [original, replay]).paired, ['reaffirmed']);
  assert.deepEqual(discover('panel', [original, replay, original]).authored, []);
  assert.deepEqual(discover('panel', [original, repeat]).paired, []);
  const noop = { steps: ['east:off'], expected: 'off/off' };
  assert.deepEqual(discover('panel', [original, noop, { steps: ['west:on', 'east:off'], expected: 'on/off' }]).authored, []);
  const different = { steps: ['east:on', 'east:on'], expected: 'off/on' };
  assert.deepEqual(discover('panel', [original, different, restored]).paired, []);
  assert.equal(discover('panel', [original, { ...active, expected: 'on/on' }, repeat]).pass, false);
  assert.deepEqual(discover('panel', [original, active, { ...repeat, expected: 'off/on' }]).hits, []);
});

test('the reference policy agrees with an independent owner model on every short history', () => {
  function visit(steps, owner, west, east) {
    const expected = (owner === 'cue' ? 'off' : west) + '/' + east;
    const grade = discover('panel', [original, { steps, expected }]);
    assert.equal(grade.errors, 0, JSON.stringify(steps));
    assert.equal(grade.hits.length, Number(owner === 'desk' && west === 'on'));
    if (steps.length === 4) return;
    for (const setting of ['off', 'on']) {
      visit([...steps, 'west:' + setting], 'desk', setting, east);
      visit([...steps, 'east:' + setting], owner, west, setting);
    }
  }
  visit([], 'cue', 'on', 'off');
});

test('panel rejects malformed rows and missing original; a later different setting is not a fault', () => {
  const changed = { steps: ['west:off'], expected: 'off/off' };
  assert.deepEqual(discover('panel', [original, changed]).hits, []);
  for (const rows of [
    [active], [original, null], Array(13).fill(original),
    [original, { ...repeat, steps: ['east:on:extra'] }],
    [original, { ...repeat, steps: Array(7).fill('east:on') }],
    [original, { ...repeat, steps: ['west:on', false] }],
    [original, { ...repeat, expected: true }], [original, { ...repeat, other: true }],
  ]) assert.throws(() => discover('panel', rows));
});
