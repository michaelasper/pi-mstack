import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, chmodSync, cpSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { inventory, validateSnapshot, digest, propose, accept, generate, acquireLock, repairLock, sha, json } from '../tools/importer.mjs';
import { PACKAGED_WORKER_AGENTS } from '../tools/render.mjs';

const root = process.cwd();
const repo = join(root, '.cache/cursor-plugins');
const commit = '48669ee2546d78385e7ef9373fa389050f03b910';
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mstack-import-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ['tools', 'port']) cpSync(join(root, name), join(dir, name), { recursive: true });
  return dir;
}

test('pinned source accounts for every record and Git executable bit', () => {
  const manifest = JSON.parse(readFileSync('upstream/manifest.json'));
  assert.equal(manifest.records.length, 643);
  assert.equal(manifest.records.filter(r => r.gitMode === '100755').length, 5);
  assert.equal(manifest.records.filter(r => /^skills\/[^/]+\/SKILL.md$/.test(r.sourcePath)).length, 60);
  validateSnapshot('upstream/pstack', manifest);
});

test('Git object inventory ignores checkout edits', { skip: !process.env.MSTACK_GIT_TESTS }, () => {
  const files = inventory({ repo, commit });
  assert.equal(files.records.length, 643);
});

test('digest changes for template-only additions and vocabulary inventory changes', t => {
  const dir = fixture(t);
  const manifest = { schema: 1, records: [] };
  const before = digest(dir, manifest);
  writeFileSync(join(dir, 'port/new-template.md'), 'new');
  assert.notEqual(digest(dir, manifest), before);
  const withTemplate = digest(dir, manifest);
  const path = join(dir, 'port/required-terms.json');
  const inventory = JSON.parse(readFileSync(path));
  inventory.protocolFields.novel_field = 'Task';
  writeFileSync(path, JSON.stringify(inventory));
  assert.notEqual(digest(dir, manifest), withTemplate);
});

test('lock excludes concurrent writers and refuses live repair', t => {
  const dir = fixture(t);
  const release = acquireLock(dir, 'review');
  assert.throws(() => acquireLock(dir, 'other'), /lock/i);
  assert.throws(() => generate(dir), /lock/i);
  assert.throws(() => accept(dir, { proposal: 'unused', reviewed: 'other' }), /lock/i);
  assert.throws(() => repairLock(dir), /Live local owner with matching process-start/);
  release();
  acquireLock(dir, 'again')();
});

test('raw byte and mode drift are rejected', t => {
  const dir = fixture(t);
  cpSync('upstream', join(dir, 'upstream'), { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dir, 'upstream/manifest.json')));
  const path = join(dir, 'upstream/pstack/LICENSE');
  chmodSync(path, 0o755);
  assert.throws(() => validateSnapshot(join(dir, 'upstream/pstack'), manifest), /mode/i);
  chmodSync(path, 0o644);
  writeFileSync(path, 'changed');
  assert.throws(() => validateSnapshot(join(dir, 'upstream/pstack'), manifest), /hash/i);
});

test('generation is deterministic and refuses manual edits', t => {
  const dir = fixture(t);
  cpSync('upstream', join(dir, 'upstream'), { recursive: true });
  generate(dir);
  generate(dir, { check: true });
  const index = readFileSync(join(dir, 'generated/index.json'));
  generate(dir);
  assert.deepEqual(readFileSync(join(dir, 'generated/index.json')), index);
  writeFileSync(join(dir, 'generated/skills/how/SKILL.md'), 'manual');
  assert.throws(() => generate(dir), /manual|drift/i);
  generate(dir, { repair: true });
  generate(dir, { check: true });
  writeFileSync(join(dir, 'generated/index.json'), readFileSync(join(dir, 'generated/index.json'), 'utf8') + '\n');
  assert.throws(() => generate(dir), /index drift/);
  generate(dir, { repair: true });
  writeFileSync(join(dir, 'generated/unowned.md'), 'retain me');
  assert.throws(() => generate(dir, { repair: true }), /Unowned/);
  rmSync(join(dir, 'generated/unowned.md'));
  cpSync(join(dir, 'generated'), join(dir, '.mstack-generated-backup'), { recursive: true });
  assert.throws(() => generate(dir, { check: true }), /Interrupted/);
  writeFileSync(join(dir, '.mstack-generated-backup/unowned.md'), 'retain me');
  assert.throws(() => generate(dir, { repair: true }), /Unowned backup/);
  rmSync(join(dir, '.mstack-generated-backup/unowned.md'));
  generate(dir, { repair: true });
  generate(dir, { check: true });
});

test('owner write failures clean only the newly owned lock', async t => {
  const fs = (await import('node:fs')).default;
  const { syncBuiltinESMExports } = await import('node:module');
  const dir = fixture(t), lock = join(dir, '.mstack-lock');
  const write = fs.writeFileSync;
  try {
    fs.writeFileSync = (file, ...args) => {
      if (typeof file === 'number' || String(file).endsWith('/owner.json')) { write(file, '{partial'); throw Error('Injected owner write failure'); }
      return write(file, ...args);
    };
    syncBuiltinESMExports();
    assert.throws(() => acquireLock(dir, 'review'), /Injected owner write/);
    assert.equal(fs.existsSync(lock), false);
    fs.writeFileSync = (file, ...args) => {
      if (typeof file === 'number') {
        fs.renameSync(lock, lock + '-original');
        fs.mkdirSync(lock);
        write(join(lock, 'foreign'), 'retain');
        throw Error('Injected replaced lock');
      }
      return write(file, ...args);
    };
    syncBuiltinESMExports();
    assert.throws(() => acquireLock(dir, 'review'), /Injected replaced lock/);
    assert.equal(readFileSync(join(lock, 'foreign'), 'utf8'), 'retain');
  } finally { fs.writeFileSync = write; syncBuiltinESMExports(); }
});

test('packaged agents embed exact worker bytes deterministically with matching index provenance', t => {
  const expectedTargets = ['comment-sicko', 'poteto-agent', 'pstack-explainer', 'pstack-explorer', 'pstack-local-explorer', 'pstack-local-worker'];
  assert.deepEqual([...PACKAGED_WORKER_AGENTS].sort(), expectedTargets);
  const dir = fixture(t);
  cpSync('upstream', join(dir, 'upstream'), { recursive: true });
  generate(dir);
  const firstIndex = readFileSync(join(dir, 'generated/index.json'));
  const firstAgents = Object.fromEntries(expectedTargets.map(name => [name, readFileSync(join(dir, 'generated/agents', `${name}.md`))]));
  generate(dir);
  assert.deepEqual(readFileSync(join(dir, 'generated/index.json')), firstIndex);
  for (const name of expectedTargets) assert.deepEqual(readFileSync(join(dir, 'generated/agents', `${name}.md`)), firstAgents[name]);

  const workerBytes = readFileSync(join(dir, 'generated/skills/poteto-mode/worker.md'));
  const workerHash = sha(workerBytes);
  const index = JSON.parse(firstIndex);
  assert.equal(readFileSync(join(dir, 'generated/index.sha256'), 'utf8'), sha(firstIndex) + '\n');
  assert.equal(index.find(row => row.path === 'skills/poteto-mode/worker.md')?.sha256, workerHash);
  const upstreamManifest = JSON.parse(readFileSync(join(dir, 'upstream/manifest.json')));

  for (const name of expectedTargets) {
    const bytes = firstAgents[name];
    const text = bytes.toString('utf8');
    const fm = text.match(/^---\n[\s\S]*?\n---\n/);
    assert.ok(fm, `${name} has frontmatter`);
    const bodyStart = Buffer.byteLength(fm[0], 'utf8');
    const first = bytes.indexOf(workerBytes, bodyStart);
    assert.notEqual(first, -1, `${name} contains exact worker bytes`);
    assert.equal(bytes.indexOf(workerBytes, first + workerBytes.length), -1, `${name} embeds worker bytes once`);
    const body = text.slice(fm[0].length);
    assert.equal(body.split(`<pi-mstack-worker sha256="${workerHash}">`).length, 2, name);
    assert.equal(body.split('</pi-mstack-worker>').length, 2, name);

    const record = index.find(row => row.path === `agents/${name}.md`);
    assert.deepEqual(record?.embeddedWorker, { path: 'skills/poteto-mode/worker.md', sha256: workerHash });
    assert.equal(record?.sha256, sha(bytes));
    const expectedSourceHash = ['poteto-agent', 'comment-sicko'].includes(name)
      ? upstreamManifest.records.find(r => r.sourcePath === `agents/${name}.md`).sha256
      : sha(readFileSync(join(dir, 'port/templates', `${name}.md`)));
    assert.equal(record?.sourceHash, expectedSourceHash);
  }
  assert.deepEqual(index.filter(row => row.embeddedWorker).map(row => row.path).sort(), expectedTargets.map(name => `agents/${name}.md`));
});

test('worker embedding drift fails generate check, CLI check, and npm run check', t => {
  const dir = fixture(t);
  for (const name of ['package.json', 'package-lock.json', 'README.md', 'docs', 'scripts', 'extensions', 'upstream']) {
    cpSync(join(root, name), join(dir, name), { recursive: true });
  }
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  symlinkSync(join(root, 'tests'), join(dir, 'tests'));
  generate(dir);
  generate(dir, { check: true });

  const checkCli = () => spawnSync(process.execPath, [join(dir, 'tools/upstream.mjs'), 'check', '--root', dir], { encoding: 'utf8' });
  const runNpmCheck = () => spawnSync('npm', ['run', 'check'], { cwd: dir, encoding: 'utf8' });
  assert.equal(checkCli().status, 0);
  const cleanNpmCheck = runNpmCheck();
  assert.equal(cleanNpmCheck.status, 0, cleanNpmCheck.stderr + cleanNpmCheck.stdout);

  const agentPath = join(dir, 'generated/agents/pstack-local-explorer.md');
  const agentOriginal = readFileSync(agentPath);
  writeFileSync(agentPath, agentOriginal.toString('utf8').replace('working for the operator', 'working for an imposter'));
  assert.throws(() => generate(dir, { check: true }), /Generated drift/);
  assert.notEqual(checkCli().status, 0);
  const npmCheck = runNpmCheck();
  assert.notEqual(npmCheck.status, 0);
  assert.match(npmCheck.stderr, /Generated drift/);
  writeFileSync(agentPath, agentOriginal);

  const workerPath = join(dir, 'generated/skills/poteto-mode/worker.md');
  const workerOriginal = readFileSync(workerPath);
  writeFileSync(workerPath, workerOriginal.toString('utf8').replace('working for the operator', 'drifted standalone worker'));
  assert.throws(() => generate(dir, { check: true }), /Generated drift/);
  assert.notEqual(checkCli().status, 0);
  writeFileSync(workerPath, workerOriginal);

  const indexPath = join(dir, 'generated/index.json');
  const indexOriginal = readFileSync(indexPath);
  const mutatedIndex = JSON.parse(indexOriginal);
  const entry = mutatedIndex.find(row => row.path === 'agents/poteto-agent.md');
  entry.embeddedWorker.sha256 = '0'.repeat(64);
  const mutatedBytes = Buffer.from(json(mutatedIndex));
  writeFileSync(indexPath, mutatedBytes);
  writeFileSync(join(dir, 'generated/index.sha256'), sha(mutatedBytes) + '\n');
  assert.throws(() => generate(dir, { check: true }), /Generated drift/);
  assert.notEqual(checkCli().status, 0);
  writeFileSync(indexPath, indexOriginal);
  writeFileSync(join(dir, 'generated/index.sha256'), sha(indexOriginal) + '\n');
  generate(dir, { check: true });
});
