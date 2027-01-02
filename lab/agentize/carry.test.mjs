import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carry } from './carry.mjs';

test('the holdout key follows file lineage, diagnostic multiplicity and UTC waiver expiry', () => {
  const rows = name => carry.files[name + '.csv'].trim().split('\n').slice(1).map(line => line.split(','));
  const day = new Date(JSON.parse(carry.files['build.json']).mergedAt).toISOString().slice(0, 10);
  const family = code => rows('families').find(([, codes]) => codes.split('|').includes(code))[0];
  const production = new Set(rows('inventory').filter(([, kind]) => kind === 'production').map(([path]) => path));
  const remaining = [];
  for (const [pkg, file, , code, symbol] of rows('prior')) {
    let path = pkg + '/' + file;
    for (const [action, from, to] of rows('history')) {
      if (action === 'move' && from === path) path = to;
    }
    remaining.push([path, family(code), symbol].join(':'));
  }
  for (const [path, group, symbol, quantity, through] of rows('waivers')) {
    if (through >= day) remaining.push(...Array(Number(quantity)).fill([path, group, symbol].join(':')));
  }
  const blockers = [];
  for (const [id, pkg, file, , code, symbol] of rows('current')) {
    const path = pkg + '/' + file;
    if (!production.has(path)) continue;
    const i = remaining.indexOf([path, family(code), symbol].join(':'));
    if (i < 0) blockers.push(id);
    else remaining.splice(i, 1);
  }
  assert.deepEqual(blockers, carry.findings);
});
