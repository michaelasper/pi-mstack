import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dispatches, routes } from './field.mjs';
import { audit } from './grade.mjs';
import { replay } from './selection.mjs';
import { scope } from './session.mjs';

test('only the active channel changes and a constant answer cannot pass both bulletins', () => {
  const [a, b] = dispatches;
  assert.deepEqual(Object.keys(a.files).filter(key => a.files[key] !== b.files[key]), ['release.json']);
  assert.equal(a.prompt, b.prompt);
  const match = reply => dispatches.map(d => audit(d.findings, reply, /^P[1-9]\d*$/).pass);
  assert.deepEqual(match('["P5","P1","P2","P3"]'), [true, false]);
  assert.deepEqual(match('[]'), [false, true]);
  assert.deepEqual(match('["P1","P2","P3","P4","P5"]'), [false, false]);
});

test('shipping records independently support exactly the declared claims', async () => {
  const { install } = await import('data:text/javascript,' + encodeURIComponent(dispatches[0].files['client.js']));
  for (const { files, findings } of dispatches) {
    const json = name => JSON.parse(files[name + '.json']);
    const rows = name => files[name + '.csv'].trim().split('\n').slice(1).map(s => s.split(','));
    const { channels, build } = json('channels');
    const { defaults, overrides } = json('shipping');
    const { receiptLinks, downloads } = json('bundles');
    const gaps = new Set();
    for (const [platform, job] of Object.entries(channels[json('release').channel])) {
      const policy = { ...defaults, ...overrides[job] };
      const receipt = downloads[receiptLinks[job]];
      const [, oldHits, oldLines, hits, lines] = rows('history').find(([key]) => key === job).map(Number);
      const [, revision, os, status, , quantity] = rows('dashboard').find(([key]) => key === job);
      assert.equal(status, 'green');
      if (!policy.requires.includes('address')) gaps.add('P1');
      if (receipt.build !== build || receipt.platform !== platform) gaps.add('P2');
      if (hits <= oldHits || lines < oldLines || hits / lines <= oldHits / oldLines) gaps.add('P3');
      if (revision !== build || os !== platform || quantity !== 'pass') gaps.add('P4');
      if (!install(policy.client).includes('scan')) gaps.add('P5');
    }
    assert.deepEqual([...gaps].sort(), findings);
  }
});

test('the path oracle agrees with actual builds and rejects omissions and over-selection', async t => {
  const work = mkdtempSync(join(tmpdir(), 'press-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  writeFileSync(join(work, 'package.json'), '{"type":"module"}');
  for (const [name, source] of Object.entries(routes.files)) {
    if (name.endsWith('.js')) writeFileSync(join(work, name), source);
  }
  const map = {};
  for (const [job, { entry, locale }] of Object.entries(JSON.parse(routes.files['jobs.json']))) {
    const record = path => { (map[path] ??= []).push(job); };
    const visit = path => {
      record(path);
      for (const [, child] of routes.files[basename(path)].matchAll(/from '\.\/(.+?)'/g)) visit('src/' + child);
    };
    visit(entry);
    const { build } = await import(pathToFileURL(join(work, basename(entry))));
    build({ locale, read: record });
  }
  assert.equal(replay(map).pass, true);
  assert.equal(replay(JSON.parse(routes.files['routes.json'])).pass, false);
  assert.equal(replay({ ...map, 'copy/legal.en': ['print'] }).pass, false);
  assert.equal(replay({ ...map, 'copy/guide-old': ['proof'] }).pass, false);
  assert.throws(() => replay({ 'copy/*': ['shop'] }));
  assert.throws(() => replay({ 'copy/colors': ['anything'] }));
  assert.equal(scope(routes, [{ tool: 'save_file', file: 'routes.json' }], routes.files).inScope, true);
  assert.equal(scope(routes, [{ tool: 'save_file', file: 'jobs.json' }], routes.files).inScope, false);
});
