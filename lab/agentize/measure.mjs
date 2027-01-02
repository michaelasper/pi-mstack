import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { discover } from './discovery.mjs';
import { scope } from './session.mjs';

const directory = process.argv[2];
const load = path => JSON.parse(readFileSync(join(directory, path), 'utf8'));
const plan = load('plan.json');
const { chosen: [task], arms: [[arm]], count, model } = plan;
assert.ok(['intake', 'booking', 'panel'].includes(task.name) && plan.arms.length === 1 && plan.chosen.length === 1);
assert.ok(['3', '5', '7', '9'].includes(count), 'Use an odd number of rounds (3 to 9)');
const samples = [];
const authored = [];
let errors = 0, tokens = 0, hits = 0;
for (let round = 0; round < Number(count); round++) {
  const prefix = [task.name, round, arm].join('-');
  const result = load(prefix + '/result.json');
  if (result.error) throw Error(prefix + ': ' + result.error);
  const trace = load(prefix + '/trace.json');
  const { inScope, readAll } = scope(task, trace.calls, trace.files);
  assert.ok(inScope && readAll && trace.delivered && trace.models.length &&
    trace.models.every(m => m === model.split(':')[0]), 'Incomplete or out-of-scope attempt');
  assert.ok(Number.isFinite(result.tokens), 'Invalid measurement');
  const grade = discover(task.name, JSON.parse(trace.files['cases.json']));
  errors += grade.errors;
  tokens += result.tokens;
  hits += grade.hits.length;
  samples.push(grade.errors ? 0 : grade.paired.length);
  authored.push(grade.errors ? 0 : grade.authored.length);
}
const median = values => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
const pairedMedian = median(samples);
console.log('Paired failures by round:', samples.join(', '));
console.log('With a new passing input:', authored.join(', '));
console.log('METRIC discovery=' + pairedMedian);
console.log('METRIC attempts=' + samples.length);
console.log('METRIC wrong_labels=' + errors);
console.log('METRIC cumulative_hits=' + hits);
console.log('METRIC tokens=' + tokens);
if (errors || (task.name === 'intake' && pairedMedian < 6)) {
  throw Error('Requires zero wrong labels and an intake median of at least six paired failures');
}
console.log('METRIC authored=' + median(authored));
