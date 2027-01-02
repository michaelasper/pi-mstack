import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = file => JSON.parse(readFileSync(file, 'utf8'));

export function summarize(directory) {
  const plan = read(join(directory, 'plan.json'));
  const arms = ['none', 'previous', 'current'];
  const tasks = ['parcel', 'freight', 'press', 'handoff'];
  assert.equal(plan.selection, 'field');
  assert.deepEqual(plan.arms.map(([name]) => name), arms);
  assert.deepEqual(plan.chosen.map(task => task.name), tasks);
  assert.match(plan.count, /^[1-9]$/);
  const rows = [];
  for (let round = 0; round < Number(plan.count); round++) {
    for (const arm of arms) {
      const passed = new Set();
      const errors = [];
      let tokens = 0;
      let ms = 0;
      let complete = true;
      for (const task of tasks) {
        const dir = join(directory, [task, round, arm].join('-'));
        try {
          const result = read(join(dir, 'result.json'));
          assert.deepEqual([result.task, result.round, result.arm], [task, round, arm]);
          if (!Number.isFinite(result.tokens) || !Number.isFinite(result.ms)) {
            throw Error(result.error || 'Missing timing or usage');
          }
          const trace = read(join(dir, 'trace.json'));
          assert.ok(trace.delivered && trace.models.length && trace.models.every(m => m === plan.model.split(':')[0]));
          tokens += result.tokens;
          ms += result.ms;
          if (result.error) errors.push({ task, error: result.error });
          else if (result.pass === true && trace.inScope && trace.readAll) passed.add(task);
        } catch (error) {
          complete = false;
          errors.push({ task, error: error.message });
        }
      }
      rows.push({ model: plan.model, round, arm, attempts: tasks.length, passed: passed.size,
        dispatch: passed.has('parcel') && passed.has('freight'), routes: passed.has('press'), carry: passed.has('handoff'),
        tokens: complete ? tokens : null, ms: complete ? ms : null, errors });
    }
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const directories = process.argv.slice(2);
  if (!directories.length) throw Error('Supply one or more field run directories');
  for (const dir of directories) {
    for (const row of summarize(dir)) {
      console.log(JSON.stringify(row));
      if (row.errors.length) process.exitCode = 1;
    }
  }
}
