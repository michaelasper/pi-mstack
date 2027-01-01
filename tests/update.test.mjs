import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, cpSync, chmodSync, symlinkSync, readdirSync } from 'node:fs';
import { tmpdir, hostname } from 'node:os';
import { join } from 'node:path';
import { inventory, validateSnapshot, safePath, propose, accept, generate, repairLock, exportSource, readJSON, json, sha } from '../tools/importer.mjs';
import { render } from '../tools/render.mjs';

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'mstack-update-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['tools', 'port', 'upstream']) cpSync(name, join(root, name), { recursive: true });
  return root;
}
function git(repo, ...args) { return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid', GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' } }).trim(); }
function revision(repo) {
  git(repo, 'add', '--all');
  return git(repo, 'commit-tree', git(repo, 'write-tree'), '-m', 'isolated importer fixture');
}

test('upstream status ignores unrelated commits and detects mode-only changes without staging', t => {
  const root = mkdtempSync(join(tmpdir(), 'mstack-status-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  mkdirSync(join(repo, 'pstack'), { recursive: true });
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'pstack/example'), 'example');
  const pinned = revision(repo);
  mkdirSync(join(root, 'upstream'));
  writeFileSync(join(root, 'upstream/manifest.json'), json({ fullCommit: pinned, subtree: 'pstack' }));
  const status = commit => spawnSync(process.execPath, [
    join(import.meta.dirname, '../scripts/upstream-status.mjs'), '--repo', repo, '--commit', commit,
  ], { cwd: root, encoding: 'utf8' });

  writeFileSync(join(repo, 'unrelated'), 'other');
  const same = status(revision(repo));
  assert.equal(same.status, 0, same.stderr);
  assert.match(same.stdout, /pstack\/ unchanged/);
  git(repo, 'update-index', '--chmod=+x', 'pstack/example');
  const changed = status(git(repo, 'commit-tree', git(repo, 'write-tree'), '-m', 'mode change'));
  assert.equal(changed.status, 0, changed.stderr);
  assert.match(changed.stdout, /pstack\/ changed/);
  assert.match(status('HEAD').stderr, /Full commit SHA required/);
  assert.match(status(git(repo, 'write-tree')).stderr, /Not a commit/);
  rmSync(join(repo, 'pstack'), { recursive: true });
  const missing = status(revision(repo));
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Missing pstack\/ tree/);
  assert.deepEqual(readdirSync(root).sort(), ['repo', 'upstream']);
});

test('local Git proposals account for add/remove/hash/mode drift and repair interrupted acceptance', { timeout: 30000 }, t => {
  const root = workspace(t), repo = join(root, 'repo'); mkdirSync(repo);
  exportSource(root, join(repo, 'pstack'));
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'pstack/skills/new-reference.md'), '# Reference\n');
  rmSync(join(repo, 'pstack/assets/logo.png'));
  chmodSync(join(repo, 'pstack/LICENSE'), 0o755);
  writeFileSync(join(repo, 'pstack/README.md'), '# Changed historical documentation\n');
  const commit = revision(repo);
  const proposal = propose(root, { repo, commit });
  const review = readJSON(join(proposal, 'review.json'));
  assert.ok(review.changes.some(c => c.kind === 'added' && c.path.endsWith('new-reference.md')));
  assert.ok(review.changes.some(c => c.kind === 'removed' && c.path.endsWith('logo.png')));
  assert.ok(review.changes.some(c => c.kind === 'changed' && c.path === 'README.md' && c.field === 'sha256'));
  assert.ok(review.changes.some(c => c.kind === 'modeChanged' && c.path === 'LICENSE'));
  const template = join(root, 'port/templates/setup.md'), original = readFileSync(template);
  writeFileSync(template, 'changed template');
  assert.throws(() => accept(root, { proposal, reviewed: review.reviewDigest }), /Stale/);
  writeFileSync(template, original);
  for (const interruptAt of ['journal', 'rename']) {
    assert.throws(() => accept(root, { proposal, reviewed: review.reviewDigest, interruptAt }), /interruption/);
    assert.throws(() => generate(root), /Interrupted acceptance/);
    accept(root, { proposal, reviewed: review.reviewDigest });
    generate(root);
    generate(root, { check: true });
  }
  writeFileSync(join(repo, 'pstack/LICENSE'), 'checkout differs from commit');
  const fromGit = inventory({ repo, commit });
  assert.equal(fromGit.records.find(r => r.sourcePath === 'LICENSE').sha256, readJSON(join(root, 'upstream/manifest.json')).records.find(r => r.sourcePath === 'LICENSE').sha256);
});

test('accept retains unverified recovery backups', t => {
  const root = workspace(t), repo = join(root, 'repo'); mkdirSync(repo);
  exportSource(root, join(repo, 'pstack')); git(repo, 'init', '-q');
  const commit = revision(repo), proposal = propose(root, { repo, commit });
  const reviewed = readJSON(join(proposal, 'review.json')).reviewDigest;
  const backup = join(root, '.mstack-source-backup');
  cpSync(join(root, 'upstream'), backup, { recursive: true });
  assert.throws(() => accept(root, { proposal, reviewed }), /Unverified source backup/);
  assert.ok(readJSON(join(backup, 'manifest.json')));

  writeFileSync(join(root, '.mstack-pending'), json({ reviewed }));
  writeFileSync(join(backup, 'unowned.txt'), 'retain');
  assert.throws(() => accept(root, { proposal, reviewed }), /Unverified source backup/);
  assert.equal(readFileSync(join(backup, 'unowned.txt'), 'utf8'), 'retain');
  assert.deepEqual(readJSON(join(root, '.mstack-pending')), { reviewed });
});

test('Git symlinks and unknown kinds fail closed', t => {
  const root = workspace(t), repo = join(root, 'repo'); mkdirSync(repo);
  git(repo, 'init', '-q'); mkdirSync(join(repo, 'pstack'));
  writeFileSync(join(repo, 'pstack/plugin.json'), '{"version":"fixture"}');
  symlinkSync('/etc/passwd', join(repo, 'pstack/link.md'));
  assert.throws(() => inventory({ repo, commit: revision(repo) }), /Unsupported Git mode/);
  rmSync(join(repo, 'pstack/link.md'));
  writeFileSync(join(repo, 'pstack/unknown.never'), 'new kind');
  assert.throws(() => inventory({ repo, commit: revision(repo) }), /Unknown resource kind/);
});

test('unsafe manifest paths, arbitrary storage remaps, duplicate destinations, and unsupported schemas reject', t => {
  const root = workspace(t), manifest = readJSON(join(root, 'upstream/manifest.json'));
  for (const path of ['../escape', '/absolute', 'a/../b', 'a\\b', 'a\n']) assert.throws(() => safePath(path), /Unsafe/);
  const check = change => { const next = structuredClone(manifest); change(next); assert.throws(() => validateSnapshot(join(root, 'upstream/pstack'), next)); };
  check(m => m.schema = 99);
  check(m => m.records[0].storagePath = 'hidden');
  check(m => m.records[0].disposition.kind = 'unknown');
  check(m => m.records[0].gitMode = '120000');
  check(m => { const copies = m.records.filter(r => r.disposition.outputPath); copies[1].disposition.outputPath = copies[0].disposition.outputPath; });
});

test('abandoned local lock needs explicit repair and foreign ownership needs acknowledgment', t => {
  const root = workspace(t), lock = join(root, '.mstack-lock'); mkdirSync(lock);
  writeFileSync(join(lock, 'owner.json'), json({ hostname: hostname(), pid: 2147483647, start: 'dead fixture', token: 'dead-owner' }));
  assert.throws(() => generate(root), /lock/i);
  repairLock(root);
  generate(root);
  mkdirSync(lock);
  writeFileSync(join(lock, 'owner.json'), json({ hostname: 'foreign-host.invalid', pid: 1, start: 'unknown', token: 'foreign-token' }));
  assert.throws(() => repairLock(root), /acknowledgment/);
  repairLock(root, 'foreign-token');
});

test('missing mappings, stale roles, unknown adapters, and surviving fallback paragraphs reject generation', t => {
  const root = workspace(t), manifest = readJSON(join(root, 'upstream/manifest.json'));
  const mutations = [
    ['port/policy.json', value => { value.replacements['skills/technical-writing/SKILL.md'] = 'missing-adapter'; return value; }, /Unknown disposition policy/],
    ['port/mappings.json', value => value.slice(1), /Unmapped host term/],
    ['port/roles.json', value => value.slice(1), /role registry/],
    ['port/patches.json', value => { delete value['skills/arena/SKILL.md']; return value; }, /Forbidden fallback/],
    ['port/patches.json', value => { value['skills/setup-pstack/SKILL.md'].sourceHash = '0'.repeat(64); return value; }, /source hash/],
    ['port/patches.json', value => { value['skills/setup-pstack/SKILL.md'].template = '../../outside.md'; return value; }, /Unsafe path/],
  ];
  for (const [file, mutate, pattern] of mutations) {
    const path = join(root, file), original = readFileSync(path);
    writeFileSync(path, json(mutate(JSON.parse(original))));
    assert.throws(() => render(root, join(root, 'upstream/pstack'), manifest), pattern);
    writeFileSync(path, original);
  }
});

test('missing and malformed lock owners require manual inspection without removing the lock', t => {
  const root = workspace(t), lock = join(root, '.mstack-lock');
  mkdirSync(lock);
  for (const content of [undefined, '{broken', 'null', '{}']) {
    if (content !== undefined) writeFileSync(join(lock, 'owner.json'), content);
    assert.throws(() => repairLock(root, 'anything'), /inspect.*manually.*refused/);
    assert.throws(() => generate(root), /lock/i);
  }
});

test('local repair verifies start evidence and never steals a reused PID', t => {
  const root = workspace(t), lock = join(root, '.mstack-lock');
  mkdirSync(lock);
  const owner = { hostname: hostname(), pid: process.pid, start: 'another process start', token: 'owner' };
  writeFileSync(join(lock, 'owner.json'), json(owner));
  assert.throws(() => repairLock(root, owner.token), /process-start mismatch.*PID reuse/);
  owner.start = execFileSync('ps', ['-p', String(process.pid), '-o', 'lstart='], { encoding: 'utf8' }).trim();
  assert.ok(owner.start);
  writeFileSync(join(lock, 'owner.json'), json(owner));
  assert.throws(() => repairLock(root, owner.token), /Live local owner with matching process-start/);
  const originalPath = process.env.PATH;
  try {
    process.env.PATH = root;
    assert.throws(() => repairLock(root, owner.token), /process-start verification unavailable/);
  } finally { process.env.PATH = originalPath; }
});

test('host vocabulary detection is independent of mapping patterns and checks source before patches', t => {
  const root = workspace(t), source = join(root, 'upstream/pstack'), manifest = readJSON(join(root, 'upstream/manifest.json'));
  const path = join(source, 'skills/no-comments/SKILL.md'), original = readFileSync(path, 'utf8');
  for (const text of ['Task(novel_field: true)', 'Task(novel: true)', '`novel_field: true`', '`Task` with `"novel_field": true`', 'Read ~/.cursor/novel-host/config']) {
    writeFileSync(path, original + '\n' + text);
    assert.throws(() => render(root, source, manifest), /Unmapped host vocabulary novel/);
  }
  writeFileSync(path, original);
  const agentPath = join(source, 'agents/poteto-agent.md'), agentOriginal = readFileSync(agentPath);
  writeFileSync(agentPath, agentOriginal + '\nTask(novel_field: true)\n');
  assert.throws(() => render(root, source, manifest), /Unmapped host vocabulary novel_field/);
  writeFileSync(agentPath, agentOriginal);
  writeFileSync(join(source, 'README.md'), 'Historical Task(novel_field: true) in .cursor/unknown');
  const output = render(root, source, manifest);
  const coverage = JSON.parse(output.get('host-coverage.json').bytes);
  assert.ok(coverage.find(row => row.path === 'skills/no-comments/SKILL.md').terms.includes('subagent_type'));
  assert.match(output.get('docs/harness/pi.md').bytes.toString(), /Do not pass subagent_type to native subagent/);
  const inventoryPath = join(root, 'port/required-terms.json');
  const inventory = readJSON(inventoryPath);
  inventory.mappings = inventory.mappings.filter(key => key !== 'subagent_type');
  delete inventory.protocolFields.subagent_type;
  writeFileSync(inventoryPath, json(inventory));
  const mappingPath = join(root, 'port/mappings.json');
  writeFileSync(mappingPath, json(readJSON(mappingPath).filter(row => row.key !== 'subagent_type')));
  assert.throws(() => render(root, source, manifest), /Unmapped host vocabulary subagent_type/);
});

test('role model, selector, and panel references reject unknown labels', t => {
  const root = workspace(t), source = join(root, 'upstream/pstack'), manifest = readJSON(join(root, 'upstream/manifest.json'));
  const path = join(source, 'skills/no-comments/SKILL.md'), original = readFileSync(path, 'utf8');
  for (const noun of ['model', 'selector', 'panel', 'line', 'role']) {
    writeFileSync(path, original + `\nUse the \`swarm typo\` ${noun}.\n`);
    assert.throws(() => render(root, source, manifest), /Unregistered role reference: swarm typo/);
  }
  writeFileSync(path, original + '\nUse the `swarm workers` model and `arena runners` panel.\n');
  assert.ok(render(root, source, manifest).has('host-coverage.json'));
});

test('host vocabulary inventory validates shapes and mapping references', t => {
  const root = workspace(t), source = join(root, 'upstream/pstack'), manifest = readJSON(join(root, 'upstream/manifest.json'));
  const path = join(root, 'port/required-terms.json'), original = readJSON(path);
  for (const mutate of [value => value.protocolFields = [], value => value.cursorPaths = null, value => value.protocolFields.subagent_type = 'missing', value => value.mappings.push(value.mappings[0])]) {
    const value = structuredClone(original);
    mutate(value);
    writeFileSync(path, json(value));
    assert.throws(() => render(root, source, manifest), /Invalid host vocabulary inventory/);
  }
});

test('hermetic Git inventory preserves unusual paths, bytes and executable modes', t => {
  const root = workspace(t), repo = join(root, 'repo'); mkdirSync(repo);
  git(repo, 'init', '-q');
  const files = new Map([['plugin.json', Buffer.from('{"version":"fixture"}')]]);
  for (let i = 0; i < 64; i++) files.set(`skills/nested level/資料 ${i}/reference ${i}.md`, Buffer.from(`fixture ${i}\n`));
  files.set('skills/scripts/run me.sh', Buffer.from('#!/bin/sh\nexit 0\n'));
  for (const [path, bytes] of files) {
    const file = join(repo, 'pstack', path);
    mkdirSync(file.slice(0, file.lastIndexOf('/')), { recursive: true });
    writeFileSync(file, bytes);
    chmodSync(file, path.endsWith('.sh') ? 0o755 : 0o644);
  }
  const commit = revision(repo);
  writeFileSync(join(repo, 'pstack/plugin.json'), 'checkout is not authoritative');
  const result = inventory({ repo, commit });
  assert.equal(result.records.length, files.size);
  for (const record of result.records) {
    const bytes = execFileSync('git', ['-C', repo, 'cat-file', 'blob', `${commit}:pstack/${record.sourcePath}`]);
    assert.deepEqual(bytes, files.get(record.sourcePath));
    assert.deepEqual(result.blobs.get(record.sourcePath), bytes);
    assert.equal(record.sha256, sha(bytes));
    assert.equal(record.gitMode, record.sourcePath.endsWith('.sh') ? '100755' : '100644');
  }
});

test('CLI rejects malformed invocations before creating any state', t => {
  const root = mkdtempSync(join(tmpdir(), 'mstack-cli-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cases = [[], ['unknown'], ['toString'], ['repair'], ['repair', 'unknown'], ['propose'], ['propose', '--repo', 'repo'], ['accept'], ['accept', '--proposal', 'missing'], ['export'], ['generate', '--unknown'], ['check', 'extra'], ['check', '--root'], ['check', '--root', '--check'], ['check', '--root', ''], ['check', '--root', root, '--root', root], ['repair', 'lock', '--acknowledge']];
  for (const args of cases) {
    const result = spawnSync(process.execPath, [join(process.cwd(), 'tools/upstream.mjs'), ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 1, JSON.stringify(args));
    assert.match(result.stderr, /Usage:/);
    assert.doesNotMatch(result.stderr, /TypeError|ENOENT|node:internal/);
    assert.deepEqual(readdirSync(root), []);
  }
});

test('acceptance input inventory diagnoses drift and rejects old or tampered approval', t => {
  const root = workspace(t), repo = join(root, 'repo'); mkdirSync(repo);
  exportSource(root, join(repo, 'pstack')); git(repo, 'init', '-q');
  const commit = revision(repo), proposal = propose(root, { repo, commit });
  const reviewed = readJSON(join(proposal, 'review.json')).reviewDigest;
  accept(root, { proposal, reviewed });
  const path = join(root, 'upstream/acceptance.json'), original = readJSON(path);
  assert.equal(original.schema, 2);
  assert.equal(original.reviewDigest, reviewed);
  generate(root);
  const changed = join(root, 'port/templates/setup.md'), bytes = readFileSync(changed);
  writeFileSync(changed, 'changed');
  const removed = join(root, 'port/roles.json'), roles = readFileSync(removed); rmSync(removed);
  writeFileSync(join(root, 'port/new notes.md'), 'added');
  assert.throws(() => generate(root, { check: true }), error => {
    assert.match(error.message, /changed port\/templates\/setup.md/);
    assert.match(error.message, /removed port\/roles.json/);
    assert.match(error.message, /added port\/new notes.md/);
    return true;
  });
  writeFileSync(changed, bytes); writeFileSync(removed, roles); rmSync(join(root, 'port/new notes.md'));
  const mutations = [a => a.schema = 1, a => delete a.inputs, a => a.inputs[0].sha256 = '0'.repeat(64), a => a.inputs.push(a.inputs[0]), a => a.inputs[0].path = '../escape', a => a.inputs = {}, a => a.inputs[0].extra = true, a => a.reviewDigest = '0'.repeat(64)];
  for (const mutate of mutations) {
    const value = structuredClone(original); mutate(value); writeFileSync(path, json(value));
    assert.throws(() => generate(root, { check: true }), /invalid|schema|Unsafe/);
  }
  writeFileSync(path, json(original)); generate(root, { check: true });
  const second = propose(root, { repo, commit });
  accept(root, { proposal: second, reviewed: readJSON(join(second, 'review.json')).reviewDigest });
  assert.ok(readJSON(join(proposal, 'manifest.json')));
  assert.ok(readJSON(join(second, 'manifest.json')));
});


test('lost proposals leave the pending journal blocked until fresh reviewed acceptance', t => {
  const root = workspace(t), repo = join(root, 'repo'); mkdirSync(repo);
  exportSource(root, join(repo, 'pstack')); git(repo, 'init', '-q');
  const commit = revision(repo), proposal = propose(root, { repo, commit });
  const reviewed = readJSON(join(proposal, 'review.json')).reviewDigest;
  assert.throws(() => accept(root, { proposal, reviewed, interruptAt: 'journal' }), /interruption/);
  const stages = readdirSync(root).filter(path => path.startsWith('.mstack-source-'));
  assert.ok(stages.length);
  assert.deepEqual(readJSON(join(root, '.mstack-pending')), { reviewed });
  rmSync(proposal, { recursive: true });
  assert.throws(() => generate(root, { check: true }), /If lost, re-propose.*do not delete the pending journal/);
  assert.deepEqual(readJSON(join(root, '.mstack-pending')), { reviewed });
  const replacement = propose(root, { repo, commit });
  const freshReview = readJSON(join(replacement, 'review.json'));
  assert.deepEqual(freshReview.changes, []);
  accept(root, { proposal: replacement, reviewed: freshReview.reviewDigest });
  for (const stage of stages) assert.ok(readdirSync(root).includes(stage));
  generate(root); generate(root, { check: true });
});

const upstreamRoles = ['feature, refactoring', 'bug-fix', 'perf-issue', 'hillclimb', 'judgment and prose', 'arena runners', 'arena cross-judge pool', 'swarm workers', 'interrogate reviewers'];
const bundledNativeRoles = readJSON(new URL('../port/native-roles.json', import.meta.url));

function roleFixture(t, { declared = upstreamRoles, native = bundledNativeRoles, extraProse = [], dropProse = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'mstack-roles-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['tools', 'port']) cpSync(name, join(root, name), { recursive: true });
  writeFileSync(join(root, 'port/native-roles.json'), json(native));
  const source = join(root, 'source');
  mkdirSync(join(source, 'skills/setup-pstack'), { recursive: true });
  writeFileSync(join(source, 'skills/setup-pstack/SKILL.md'), '```\n---\ndescription: source fixture\nalwaysApply: true\n---\n# pstack model configuration.\n' + declared.map(name => `${name}: claude-opus-5-5-xhigh-fast`).join('\n') + '\n```\n');
  const covered = [...declared, ...native.map(entry => entry.name)].filter(name => !dropProse.includes(name));
  const prose = [...covered.map(name => `${name} resolves through native role data.`), ...extraProse].join('\n');
  mkdirSync(join(source, 'skills/how'), { recursive: true });
  writeFileSync(join(source, 'skills/how/SKILL.md'), prose);
  mkdirSync(join(source, 'skills/poteto-mode'), { recursive: true });
  const workerProse = 'Synthetic operator rules for role fixture.\n';
  writeFileSync(join(source, 'skills/poteto-mode/worker.md'), workerProse);
  mkdirSync(join(source, 'agents'), { recursive: true });
  const potetoAgent = '---\nname: poteto-agent\n---\nDelegate.\n';
  const commentSicko = '---\nname: comment-sicko\n---\nReview.\n';
  writeFileSync(join(source, 'agents/poteto-agent.md'), potetoAgent);
  writeFileSync(join(source, 'agents/comment-sicko.md'), commentSicko);
  writeFileSync(join(root, 'port/patches.json'), json({
    'agents/poteto-agent.md': { sourceHash: sha(Buffer.from(potetoAgent)), template: 'poteto-agent.md' },
    'agents/comment-sicko.md': { sourceHash: sha(Buffer.from(commentSicko)), template: 'comment-sicko.md' },
  }));
  const manifest = {
    schema: 1, repository: 'https://example.invalid/source', fullCommit: '0'.repeat(40), subtree: 'pstack', pluginVersion: 'fixture',
    records: [
      { sourcePath: 'skills/how/SKILL.md', sha256: sha(Buffer.from(prose)), gitMode: '100644', disposition: { kind: 'adapt', outputPath: 'skills/how/SKILL.md', adapterId: 'pi-prose' } },
      { sourcePath: 'skills/poteto-mode/worker.md', sha256: sha(Buffer.from(workerProse)), gitMode: '100644', disposition: { kind: 'adapt', outputPath: 'skills/poteto-mode/worker.md', adapterId: 'pi-prose' } },
      { sourcePath: 'agents/poteto-agent.md', sha256: sha(Buffer.from(potetoAgent)), gitMode: '100644', disposition: { kind: 'adapt', outputPath: 'agents/poteto-agent.md', adapterId: 'poteto-agent' } },
      { sourcePath: 'agents/comment-sicko.md', sha256: sha(Buffer.from(commentSicko)), gitMode: '100644', disposition: { kind: 'adapt', outputPath: 'agents/comment-sicko.md', adapterId: 'comment-sicko' } },
    ],
  };
  return { root, source, manifest };
}

test('role registry keeps upstream declarations and native identities separate', t => {
  const { root, source, manifest } = roleFixture(t);
  const output = render(root, source, manifest);
  const adapter = output.get('docs/harness/pi.md').bytes.toString();
  for (const name of [...upstreamRoles, ...bundledNativeRoles.map(entry => entry.name)]) assert.ok(adapter.includes(`- ${name} is`), name);
  assert.equal(upstreamRoles.length + bundledNativeRoles.length, 17);
});

test('malformed, duplicate, and unknown native role entries fail closed', t => {
  const cases = [
    [[{ name: 'hardest tasks', kind: 'cursor-alias', reason: 'x' }], /Invalid native role registry entry/],
    [[{ name: 'hardest tasks', kind: 'retired-upstream', reason: ' ' }], /Invalid native role registry entry/],
    [[{ kind: 'retired-upstream', reason: 'x' }], /Invalid native role registry entry/],
    [[{ name: 'hardest tasks', kind: 'retired-upstream', reason: 'x' }, { name: 'hardest tasks', kind: 'retired-upstream', reason: 'y' }], /Duplicate native role: hardest tasks/],
    [[{ name: 'ghost seat', kind: 'retired-upstream', reason: 'x' }], /Native role not in the role registry: ghost seat/],
    [[{ name: 'swarm workers', kind: 'retired-upstream', reason: 'x' }], /Native role declared upstream again: swarm workers/],
  ];
  for (const [native, pattern] of cases) {
    const { root, source, manifest } = roleFixture(t, { native });
    assert.throws(() => render(root, source, manifest), pattern);
  }
});

test('native roles missing from the role registry and unregistered upstream roles fail closed', t => {
  const missing = roleFixture(t);
  writeFileSync(join(missing.root, 'port/roles.json'), json(readJSON(join(missing.root, 'port/roles.json')).filter(role => role.name !== 'architect runners')));
  assert.throws(() => render(missing.root, missing.source, missing.manifest), /Native role not in the role registry: architect runners/);
  const added = roleFixture(t, { declared: [...upstreamRoles, 'oracle seat'] });
  assert.throws(() => render(added.root, added.source, added.manifest), /Missing or stale role registry/);
  const dropped = roleFixture(t, { declared: upstreamRoles.filter(name => name !== 'swarm workers') });
  assert.throws(() => render(dropped.root, dropped.source, dropped.manifest), /Missing or stale role registry/);
});

test('upstream declarations cannot hide behind model prefixes, malformed syntax, or duplicate blocks', t => {
  const valid = roleFixture(t);
  const file = join(valid.source, 'skills/setup-pstack/SKILL.md');
  const original = readFileSync(file, 'utf8');
  writeFileSync(file, original.replaceAll('claude-opus-5-5-xhigh-fast', 'gemini-4-neon-xhigh'));
  assert.ok(render(valid.root, valid.source, valid.manifest).get('docs/harness/pi.md'));
  const cases = [
    [original.replace('\n```', '\noracle seat: gemini-4-neon-xhigh\n```'), /Missing or stale role registry/],
    [original.replace('\n```', '\nswarm workers: vendor-new-model\n```'), /Duplicate upstream role declaration/],
    [original.replace('swarm workers: claude-opus-5-5-xhigh-fast', 'swarm workers:'), /Malformed upstream role declaration/],
    [original.replace('swarm workers: claude-opus-5-5-xhigh-fast', 'swarm workers: one, two'), /scalar role/],
    [original + original, /ambiguous upstream role configuration block/],
    [original.replace('# pstack model configuration.', '# renamed source marker'), /Missing or ambiguous/],
  ];
  for (const [text, pattern] of cases) {
    writeFileSync(file, text);
    assert.throws(() => render(valid.root, valid.source, valid.manifest), pattern);
  }
});

test('role partition rejects malformed runtime rows and undocumented native metadata', t => {
  for (const mutate of [roles => [...roles, roles[0]], roles => [{ ...roles[0], panel: 'yes' }, ...roles.slice(1)], roles => [{ ...roles[0], source: 'upstream' }, ...roles.slice(1)]]) {
    const fixture = roleFixture(t);
    const path = join(fixture.root, 'port/roles.json');
    writeFileSync(path, json(mutate(readJSON(path))));
    assert.throws(() => render(fixture.root, fixture.source, fixture.manifest), /(?:Invalid|Duplicate) role registry/);
  }
  const fixture = roleFixture(t, { native: [{ ...bundledNativeRoles[0], ignored: true }, ...bundledNativeRoles.slice(1)] });
  assert.throws(() => render(fixture.root, fixture.source, fixture.manifest), /Invalid native role registry entry/);
});

test('prose must name declared roles and only registered role names', t => {
  const uncovered = roleFixture(t, { dropProse: ['swarm workers'] });
  assert.throws(() => render(uncovered.root, uncovered.source, uncovered.manifest), /Unreferenced role swarm workers/);
  const ghost = roleFixture(t, { extraProse: ['Match `ghost seat` line wording.'] });
  assert.throws(() => render(ghost.root, ghost.source, ghost.manifest), /Unregistered role reference: ghost seat/);
  for (const prose of ['A native identity may appear as `hardest tasks` line.', 'A settings fragment is the `# defaults: 3` line.']) {
    const { root, source, manifest } = roleFixture(t, { extraProse: [prose] });
    assert.ok(render(root, source, manifest).get('skills/how/SKILL.md'));
  }
});

test('worker adaptation updates all six agent embeds together and rejects missing, empty, duplicate, or malformed targets', t => {
  const root = workspace(t), repo = join(root, 'repo'); mkdirSync(repo);
  exportSource(root, join(repo, 'pstack')); git(repo, 'init', '-q');
  const commit = revision(repo);
  const patchesPath = join(root, 'port/patches.json');
  const patches = readJSON(patchesPath);
  patches['skills/poteto-mode/worker.md'].edits.push({ old: 'Open every PR ready for review, never as a draft.', new: 'Open every PR ready for review, never as a draft. UPDATED_WORKER_SENTINEL.' });
  writeFileSync(patchesPath, json(patches));
  const proposal = propose(root, { repo, commit });
  accept(root, { proposal, reviewed: readJSON(join(proposal, 'review.json')).reviewDigest });
  generate(root);
  generate(root, { check: true });
  const workerBytes = readFileSync(join(root, 'generated/skills/poteto-mode/worker.md'));
  const expectedHash = sha(workerBytes);
  assert.match(workerBytes.toString('utf8'), /UPDATED_WORKER_SENTINEL/);
  const index = readJSON(join(root, 'generated/index.json'));
  const targets = ['poteto-agent', 'comment-sicko', 'pstack-local-explorer', 'pstack-local-worker', 'pstack-explorer', 'pstack-explainer'];
  for (const name of targets) {
    const record = index.find(row => row.path === `agents/${name}.md`);
    assert.deepEqual(record?.embeddedWorker, { path: 'skills/poteto-mode/worker.md', sha256: expectedHash }, name);
    assert.ok(readFileSync(join(root, 'generated/agents', `${name}.md`)).includes(workerBytes), name);
  }

  const missingWorker = roleFixture(t);
  missingWorker.manifest.records = missingWorker.manifest.records.filter(r => r.sourcePath !== 'skills/poteto-mode/worker.md');
  assert.throws(() => render(missingWorker.root, missingWorker.source, missingWorker.manifest), /Missing or empty generated skills\/poteto-mode\/worker\.md/);

  for (const emptyWorkerContent of ['', '   \n\t  ', '---\nname: worker\n---\n   \n']) {
    const emptyWorker = roleFixture(t);
    writeFileSync(join(emptyWorker.source, 'skills/poteto-mode/worker.md'), emptyWorkerContent);
    assert.throws(() => render(emptyWorker.root, emptyWorker.source, emptyWorker.manifest), /Missing or empty generated skills\/poteto-mode\/worker\.md/);
  }

  const missingTarget = roleFixture(t);
  missingTarget.manifest.records = missingTarget.manifest.records.filter(r => r.sourcePath !== 'agents/comment-sicko.md');
  const missingTargetPatches = readJSON(join(missingTarget.root, 'port/patches.json'));
  delete missingTargetPatches['agents/comment-sicko.md'];
  writeFileSync(join(missingTarget.root, 'port/patches.json'), json(missingTargetPatches));
  assert.throws(() => render(missingTarget.root, missingTarget.source, missingTarget.manifest), /Missing packaged agent target: agents\/comment-sicko\.md/);

  const duplicateMarker = roleFixture(t);
  const tplPath = join(duplicateMarker.root, 'port/templates/pstack-local-explorer.md');
  writeFileSync(tplPath, readFileSync(tplPath, 'utf8') + '\n<pi-mstack-worker sha256="stale">\n');
  assert.throws(() => render(duplicateMarker.root, duplicateMarker.source, duplicateMarker.manifest), /Existing worker embedding marker/);

  for (const targetName of ['pstack-local-explorer', 'poteto-agent', 'comment-sicko']) {
    for (const badBody of ['No frontmatter at all.\n', `---\nname: ${targetName}\n---\n   \n`]) {
      const malformed = roleFixture(t);
      writeFileSync(join(malformed.root, 'port/templates', `${targetName}.md`), badBody);
      assert.throws(() => render(malformed.root, malformed.source, malformed.manifest), new RegExp(`Malformed packaged agent target: agents/${targetName}\\.md`));
    }
  }
});
