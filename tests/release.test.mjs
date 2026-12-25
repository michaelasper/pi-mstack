import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync, appendFileSync, existsSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { validateRelease, validateVersionAdvance, packRelease, verifyArtifact, verifyPublished } from '../scripts/release.mjs';

test('registry propagation retries reads only, never a mismatched or unauthorized release', async () => {
  const artifact = { name: 'pi-mstack', version: '2.0.0', integrity: 'sha512-expected' };
  const document = { ...artifact, dist: { integrity: artifact.integrity } };
  const waits = [];
  const wait = ms => waits.push(ms);
  const replies = [new Response(null, { status: 404 }), new Response(null, { status: 503 }), Response.json(document)];
  await verifyPublished(artifact, url => {
    assert.equal(url, 'https://registry.npmjs.org/pi-mstack/2.0.0');
    return replies.shift();
  }, wait);
  assert.deepEqual(waits, [2000, 4000]);
  for (const change of [{ version: '1.0.0' }, { dist: {} }, { dist: { integrity: 'different' } }]) {
    await assert.rejects(verifyPublished(artifact, () => Response.json({ ...document, ...change }), wait), /mismatch/);
  }
  await assert.rejects(verifyPublished(artifact, () => new Response(null, { status: 403 }), wait), /HTTP 403/);
  assert.equal(waits.length, 2);
  await assert.rejects(verifyPublished(artifact, () => new Response(null, { status: 404 }), wait), /HTTP 404/);
  assert.deepEqual(waits.slice(2), [2000, 4000, 8000, 16000, ...Array(8).fill(30000)]);
});

function metadata() {
  return {
    pkg: JSON.parse(readFileSync('package.json', 'utf8')),
    lock: JSON.parse(readFileSync('package-lock.json', 'utf8')),
    changelog: readFileSync('CHANGELOG.md', 'utf8'),
  };
}

const shipped = ['package.json', 'package-lock.json', 'CHANGELOG.md', 'README.md', 'LICENSE', 'tsconfig.json', 'extensions', 'generated', 'upstream', 'port', 'tools', 'scripts', 'tests', 'docs'];

function sourceCopy(root) {
  for (const name of shipped) cpSync(name, join(root, name), { recursive: true });
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'));
}

test('release metadata binds a stable version, lockfile, changelog and exact tag', () => {
  const input = metadata();
  assert.equal(validateRelease({ ...input, tag: `v${input.pkg.version}` }).version, input.pkg.version);
  const cases = [
    x => x.pkg.private = true,
    x => x.pkg.publishConfig.access = 'restricted',
    x => x.pkg.publishConfig.registry = 'https://example.test/',
    x => x.pkg.repository.url = 'https://example.test/repo',
    x => x.pkg.name = 'other-package',
    x => x.pkg.version = '01.0.0',
    x => x.pkg.version = '1.0.0-rc.1',
    x => x.lock.version = '9.9.9',
    x => x.lock.packages[''].version = '9.9.9',
    x => x.lock = null,
    x => x.changelog = '# No release notes',
    x => x.tag = 'v999.0.0',
    x => x.tag = 'v0.1.0; echo unsafe',
  ];
  for (const mutate of cases) {
    const value = structuredClone(input); mutate(value);
    assert.throws(() => validateRelease(value));
  }
});

test('stable releases cannot reuse a version or move latest backwards', () => {
  const published = { versions: ['0.1.0', '0.2.0'], 'dist-tags': { latest: '0.2.0' } };
  for (const version of ['0.2.1', '0.3.0', '1.0.0']) assert.doesNotThrow(() => validateVersionAdvance(version, published));
  for (const version of ['0.1.0', '0.2.0', '0.1.1', '0.0.9', '0.3.0-rc.1']) assert.throws(() => validateVersionAdvance(version, published));
  assert.doesNotThrow(() => validateVersionAdvance('0.2.1', [published]));
  assert.doesNotThrow(() => validateVersionAdvance('0.1.1', { versions: '0.1.0', 'dist-tags': { latest: '0.1.0' } }));
  assert.throws(() => validateVersionAdvance('0.1.0', {}), /bootstrap/);
});

test('release pack verifies the real archive and rejects changed bytes or identity', t => {
  const root = mkdtempSync(join(tmpdir(), 'mstack-release-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  sourceCopy(root);
  const version = metadata().pkg.version;
  const result = packRelease(root, `v${version}`);
  assert.deepEqual(verifyArtifact(root, `v${version}`), result);
  rmSync(join(root, 'node_modules'));
  const verified = spawnSync(process.execPath, [join(root, 'scripts/release.mjs'), 'verify', '--tag', `v${version}`], { cwd: root, encoding: 'utf8' });
  assert.equal(verified.status, 0, verified.stderr);
  assert.deepEqual(JSON.parse(verified.stdout), result);
  const archive = join(root, 'dist', result.filename);
  const entries = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).split('\n');
  for (const name of ['package/scripts/release.mjs', 'package/CHANGELOG.md', 'package/generated/index.json']) assert.ok(entries.includes(name));
  assert.ok(!entries.some(path => /^package\/(?:dist|\.github|node_modules|\.cache|\.pi)\//.test(path)));
  const recordPath = join(root, 'dist/release.json');
  writeFileSync(recordPath, JSON.stringify({ ...result, filename: '../other.tgz' }));
  assert.throws(() => verifyArtifact(root), /filename/);
  writeFileSync(recordPath, JSON.stringify(result));
  appendFileSync(archive, 'tampered');
  assert.throws(() => verifyArtifact(root), /integrity/);
});

test('release pack refuses a source that fails repository guardrails even with lifecycle scripts disabled', t => {
  const root = mkdtempSync(join(tmpdir(), 'mstack-release-guardrails-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  sourceCopy(root);
  writeFileSync(join(root, 'extensions/pstack/shipping-leak.ts'), "import { packed } from '../../tests/helpers.mjs';\nexport const value = packed;\n");
  assert.throws(() => packRelease(root, `v${metadata().pkg.version}`), /Repository guardrails failed/);
  assert.equal(existsSync(join(root, 'dist')), false);
  rmSync(join(root, 'extensions/pstack/shipping-leak.ts'));
  assert.equal(packRelease(root, `v${metadata().pkg.version}`).version, metadata().pkg.version);
});

test('release CLI rejects malformed requests without packing', t => {
  const root = mkdtempSync(join(tmpdir(), 'mstack-release-cli-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const args of [[], ['publish'], ['pack', '--tag'], ['check', '--other', 'v0.1.0'], ['pack', '--tag', 'v0.1.0', 'extra']]) {
    const result = spawnSync(process.execPath, [join(process.cwd(), 'scripts/release.mjs'), ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Usage:/);
    assert.equal(existsSync(join(root, 'dist')), false);
  }
});

test('release CLI cannot silently skip validation through a symlink', t => {
  const root = mkdtempSync(join(tmpdir(), 'mstack-release-alias-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const alias = join(root, 'release-alias.mjs');
  symlinkSync(resolve('scripts/release.mjs'), alias);
  const result = spawnSync(process.execPath, [alias, 'unsupported'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Usage:/);
  assert.equal(existsSync(join(root, 'dist')), false);
});

test('release workflow retains explicit publication and artifact verification gates', { skip: !existsSync('.github/workflows/release.yml') && 'Workflow definitions are checkout-only' }, () => {
  const text = readFileSync('.github/workflows/release.yml', 'utf8');
  assert.match(text, /workflow_dispatch:/);
  assert.match(text, /default: false/);
  assert.match(text, /if: inputs.publish && github.ref == 'refs\/heads\/main'/);
  assert.match(text, /environment: npm/);
  assert.ok(text.includes('test "$(git rev-parse HEAD)" = "$GITHUB_SHA"'));
  assert.match(text, /id-token: write/);
  assert.match(text, /ref: \$\{\{ needs.prepare.outputs.commit \}\}/);
  assert.match(text, /npm run release:verify -- --tag/);
  assert.match(text, /--ignore-scripts --access public --provenance/);
  assert.ok(text.includes('node scripts/release.mjs published --tag "$RELEASE_TAG"'));
  assert.equal([...text.matchAll(/npm publish "\.\/dist\//g)].length, 2);
  assert.doesNotMatch(text, /pull_request_target|NODE_AUTH_TOKEN:|NPM_TOKEN/);
  for (const workflow of ['ci.yml', 'release.yml']) {
    const yaml = readFileSync(join('.github/workflows', workflow), 'utf8');
    assert.match(yaml, /- run: npm ci --ignore-scripts\n\s+- run: npm audit --audit-level=low/);
  }
  for (const workflow of ['ci.yml', 'release.yml', 'statechart.yml']) {
    const yaml = readFileSync(join('.github/workflows', workflow), 'utf8');
    for (const match of yaml.matchAll(/uses: ([^\s]+)/g)) assert.match(match[1], /^actions\/[\w-]+@[0-9a-f]{40}$/);
  }
});
