import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { checkRepository } from '../scripts/guardrails.mjs';

const script = resolve('scripts/guardrails.mjs');
const versions = { host: '1.7.0', loop: '0.8.2', subagents: '0.90.0', typebox: '1.4.7', node: '22.19.0' };
const shortNode = version => version.split('.').slice(0, 2).join('.');

function guidance(v) {
  const loop = `npm:@trevonistrevon/pi-loop@${v.loop}`, subagents = `npm:pi-subagents@${v.subagents}`, node = shortNode(v.node);
  return {
    'README.md': `# pi-mstack\n\nRequires **Node.js ${node} or later** and **Pi ${v.host}**.\n\n\`\`\`sh\npi install ${loop}\npi install ${subagents}\npi install npm:pi-mstack\n\`\`\`\n`,
    'docs/how-to/install.md': `# Install\n\nPrerequisites are npm, Node.js ${node} or later, and Pi ${v.host}.\n\n\`\`\`sh\npi install ${loop}\npi install ${subagents}\n\`\`\`\n`,
    'docs/tutorials/first-session.md': `# First session\n\nUse a POSIX shell with npm, Node.js ${node} or later, and Pi ${v.host} already installed.\n\n\`\`\`sh\npi install ${loop}\npi install ${subagents}\n\`\`\`\n`,
    'docs/reference/compatibility.md': `# Compatibility\n\n| Component | Contract |\n| --- | --- |\n| Node.js | Minimum ${v.node}. |\n| Pi | Minimum ${v.host}; pinned SDK ${v.host}. |\n| pi-loop | Tested with \`@trevonistrevon/pi-loop\` ${v.loop}. |\n| pi-subagents | Tested with \`pi-subagents\` ${v.subagents}. |\n`,
    'docs/reference/grounding.md': `# Grounding\n\nThe npm package depends on exactly \`pi-subagents\` ${v.subagents}. The supported tested route is Pi ${v.host}.\n`,
    'docs/reference/local-agents.md': `# Local agents\n\nNative pi-subagents ${v.subagents} adds the supervisory tool.\n`,
    'generated/skills/poteto-help/SKILL.md': `# Help\n\n1. Install \`${loop}\`, \`${subagents}\`, and this local package with three explicit \`pi install\` commands.\n`,
  };
}

function manifest(v) {
  const dependencies = { 'pi-subagents': v.subagents };
  const devDependencies = { '@earendil-works/pi-ai': v.host, '@earendil-works/pi-coding-agent': v.host, '@trevonistrevon/pi-loop': v.loop, typescript: '7.0.2' };
  const peerDependencies = { '@earendil-works/pi-agent-core': `^${v.host}`, '@earendil-works/pi-ai': `^${v.host}`, '@earendil-works/pi-coding-agent': `^${v.host}`, typebox: `^${v.typebox}` };
  return { name: 'pi-mstack', version: '0.0.0', engines: { node: `>=${v.node}` }, dependencies, devDependencies, peerDependencies };
}

function lock(v) {
  const pkg = manifest(v);
  const packages = { '': { name: pkg.name, version: pkg.version, dependencies: pkg.dependencies, devDependencies: pkg.devDependencies, peerDependencies: pkg.peerDependencies } };
  for (const name of ['@earendil-works/pi-agent-core', '@earendil-works/pi-ai', '@earendil-works/pi-coding-agent', '@trevonistrevon/pi-loop', 'pi-subagents', 'typebox']) packages['node_modules/' + name] = { version: name === 'typebox' ? v.typebox : name === '@trevonistrevon/pi-loop' ? v.loop : name === 'pi-subagents' ? v.subagents : v.host };
  return { name: pkg.name, version: pkg.version, lockfileVersion: 3, packages };
}

const testFiles = ['importer', 'update', 'packed', 'runtime', 'setup', 'native', 'runtime-regressions', 'adapter', 'statechart', 'idle-compaction'];

function patches(v) {
  return JSON.stringify({ 'skills/poteto-help/SKILL.md': { sourceHash: 'fixture', edits: [
    { old: '1. Install with `/add-plugin pstack` in chat.', new: `1. Install \`npm:@trevonistrevon/pi-loop@${v.loop}\`, \`npm:pi-subagents@${v.subagents}\`, and this local package with three explicit \`pi install\` commands.` },
  ] } }, null, 2);
}

function verification() {
  const rows = testFiles.map((name, index) => `| Contract ${index + 1} | \`tests/${name}.test.mjs\` covers it. |`).join('\n');
  return `# Verification\n\n## Evidence by contract\n\n| Contract | Executable evidence |\n| --- | --- |\n${rows}\n`;
}

function base(v = versions) {
  return {
    'package.json': JSON.stringify(manifest(v), null, 2),
    'package-lock.json': JSON.stringify(lock(v), null, 2),
    ...guidance(v),
    'port/patches.json': patches(v),
    'docs/verification.md': verification(),
    'extensions/pstack/index.ts': "import { helper } from './helper.ts';\nimport type { AgentMessage } from '@earendil-works/pi-agent-core';\nimport { readFileSync } from 'node:fs';\n// import { packed } from '../../tests/helpers.mjs';\nconst note = \"require('../../tests/helpers.mjs')\";\nsetTimeout(() => {}, 1000);\nexport const value = helper + note.length + typeof readFileSync + (null as AgentMessage | null);\n",
    'extensions/pstack/helper.ts': 'export const helper = 1;\n',
    'tools/build.mjs': "import { join } from 'node:path';\nexport const build = () => join('a', 'b');\n",
    'scripts/run.mjs': "import { build } from '../tools/build.mjs';\nprocess.stdout.write(build());\n",
    'tests/helpers.mjs': "export const packed = () => 'packed';\n",
    ...Object.fromEntries(testFiles.map(name => [`tests/${name}.test.mjs`, '// fixture test file.\n'])),
  };
}

function temporaryRoot(t, prefix = 'mstack-guardrails-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFiles(dir, files) {
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  return dir;
}

function fixture(t, files) {
  return writeFiles(temporaryRoot(t), files);
}

function run(dir) {
  return spawnSync(process.execPath, [script, '--root', dir], { encoding: 'utf8', cwd: process.cwd() });
}

const boundary = findings => findings.filter(finding => ['import-boundary', 'computed-loading', 'undeclared-dependency', 'unresolved-local', 'self-import'].includes(finding.rule)).map(finding => `${finding.path}:${finding.line ?? 0} [${finding.rule}]`);
const drift = findings => findings.filter(finding => finding.rule === 'version-drift');

test('repository checks pass on the real tree', async () => {
  assert.deepEqual(await checkRepository(process.cwd()), []);
});

test('valid control fixture passes every check through the real CLI', async t => {
  const dir = fixture(t, base());
  assert.deepEqual(await checkRepository(dir), []);
  const result = run(dir);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /repository checks passed/);
});

test('every supported loading form is inspected and comments and strings are not', async t => {
  const dir = fixture(t, {
    ...base(),
    'extensions/pstack/forms.ts': [
      "import { a } from '../../tools/build.mjs';",
      "import type { B } from '../../tests/helpers.mjs';",
      "import * as c from '../../scripts/run.mjs';",
      "import d = require('../../scripts/run.mjs');",
      "export { e } from '../../tests/helpers.mjs';",
      "export * from '../../scripts/run.mjs';",
      "export type { G } from '../../tools/build.mjs';",
      "const h = await import('../../tests/helpers.mjs');",
      "const i = require('../../scripts/run.mjs');",
      "const j = await import('./helper.ts');",
      "// import commented from '../../tests/helpers.mjs';",
      "const s = \"require('../../tests/helpers.mjs')\";",
      'export const value = [a, c, d, e, h, i, j, s] as unknown[];',
    ].join('\n') + '\n',
  });
  const result = run(dir);
  assert.equal(result.status, 1);
  assert.deepEqual(boundary(await checkRepository(dir)), [
    'extensions/pstack/forms.ts:1 [import-boundary]',
    'extensions/pstack/forms.ts:2 [import-boundary]',
    'extensions/pstack/forms.ts:3 [import-boundary]',
    'extensions/pstack/forms.ts:4 [import-boundary]',
    'extensions/pstack/forms.ts:5 [import-boundary]',
    'extensions/pstack/forms.ts:6 [import-boundary]',
    'extensions/pstack/forms.ts:7 [import-boundary]',
    'extensions/pstack/forms.ts:8 [import-boundary]',
    'extensions/pstack/forms.ts:9 [import-boundary]',
  ]);
  assert.match(result.stdout, /extensions\/pstack\/forms\.ts:1 \[import-boundary\]/);
  assert.match(result.stdout, /remediation: /);
});

test('hidden and JSX source files cannot hide forbidden imports', async t => {
  const dir = fixture(t, {
    ...base(),
    'extensions/pstack/.hidden.ts': "import '../../tests/helpers.mjs';\n",
    'extensions/pstack/.private/inside.ts': "import '../../../tests/helpers.mjs';\n",
    'extensions/pstack/view.tsx': "import '../../tests/helpers.mjs';\nexport const view = <div />;\n",
    'scripts/view.jsx': "import '../tests/helpers.mjs';\nexport const view = <div />;\n",
  });
  const findings = boundary(await checkRepository(dir));
  for (const path of ['extensions/pstack/.hidden.ts', 'extensions/pstack/.private/inside.ts', 'extensions/pstack/view.tsx', 'scripts/view.jsx']) {
    assert.ok(findings.includes(`${path}:1 [import-boundary]`), path);
  }
  assert.equal(run(dir).status, 1);
});

test('duplicate active installation instructions fail without banning historical versions', async t => {
  const files = base();
  files['README.md'] += `\npi install npm:pi-subagents@${versions.subagents}\n`;
  const dir = fixture(t, files);
  assert.ok(drift(await checkRepository(dir)).some(finding => finding.path === 'README.md' && finding.message.includes('appears 2 times')));
  assert.equal(run(dir).status, 1);
});

test('computed loading fails closed instead of guessing a target', async t => {
  const dir = fixture(t, {
    ...base(),
    'extensions/pstack/computed.ts': "const name = '../../tests/helpers.mjs';\nconst a = await import(name);\nconst b = require(name.startsWith('x') ? 'a' : 'b');\nexport const value = [a, b];\n",
    'tools/computed.mjs': 'export const load = name => require(name);\n',
  });
  assert.deepEqual(boundary(await checkRepository(dir)), [
    'extensions/pstack/computed.ts:2 [computed-loading]',
    'extensions/pstack/computed.ts:3 [computed-loading]',
    'tools/computed.mjs:1 [computed-loading]',
  ]);
});

test('traversal, aliases, self imports, unresolved targets and outside files cannot bypass the policy', async t => {
  const outside = temporaryRoot(t, 'mstack-guardrails-outside-');
  writeFileSync(join(outside, 'shared.mjs'), 'export const shared = 1;\n');
  const dir = writeFiles(temporaryRoot(t), { ...base(), 'scripts/traversal.mjs': "import a from '../tests/../tests/helpers.mjs';\nprocess.stdout.write(String(a));\n" });
  writeFiles(dir, {
    'extensions/pstack/bypass.ts': [
      "import b from '#internal';",
      "import c from 'pi-mstack/scripts/run.mjs';",
      "import d from './missing.ts';",
      `import e from '${relative(join(dir, 'extensions/pstack'), join(outside, 'shared.mjs'))}';`,
      'export const value = [b, c, d, e];',
    ].join('\n') + '\n',
  });
  assert.deepEqual(boundary(await checkRepository(dir)), [
    'extensions/pstack/bypass.ts:1 [import-boundary]',
    'extensions/pstack/bypass.ts:2 [self-import]',
    'extensions/pstack/bypass.ts:3 [unresolved-local]',
    'extensions/pstack/bypass.ts:4 [import-boundary]',
    'scripts/traversal.mjs:1 [import-boundary]',
  ]);
  assert.ok((await checkRepository(dir)).some(finding => finding.message.includes('outside the repository')));
});

test('a symlinked module cannot smuggle a forbidden target past the policy', async t => {
  const dir = fixture(t, base());
  symlinkSync(join(dir, 'tests/helpers.mjs'), join(dir, 'tools/link.mjs'));
  writeFileSync(join(dir, 'scripts/symlinked.mjs'), "import { packed } from '../tools/link.mjs';\nprocess.stdout.write(packed());\n");
  assert.deepEqual(boundary(await checkRepository(dir)), ['scripts/symlinked.mjs:1 [import-boundary]', 'tools/link.mjs:0 [import-boundary]']);
  symlinkSync(join(dir, 'tests'), join(dir, 'extensions/hidden-directory'));
  assert.ok(boundary(await checkRepository(dir)).includes('extensions/hidden-directory:0 [import-boundary]'));
});

test('scripts may reach tools but not tests or runtime, and tools stay inside tools', async t => {
  const dir = fixture(t, {
    ...base(),
    'scripts/bad.mjs': "import a from '../tests/helpers.mjs';\nimport b from '../extensions/pstack/helper.ts';\nimport c from '../tools/build.mjs';\nexport const value = [a, b, c];\n",
    'tools/bad.mjs': "import a from '../scripts/run.mjs';\nimport b from './build.mjs';\nexport const value = [a, b];\n",
  });
  assert.deepEqual(boundary(await checkRepository(dir)), [
    'scripts/bad.mjs:1 [import-boundary]',
    'scripts/bad.mjs:2 [import-boundary]',
    'tools/bad.mjs:1 [import-boundary]',
  ]);
});

test('relative node_modules imports cannot bypass declared dependency checks', async t => {
  const dir = fixture(t, {
    ...base(),
    'extensions/pstack/node_modules/hidden/index.mjs': 'export const value = 1;\n',
    'extensions/pstack/relative-dependency.ts': "import './node_modules/hidden/index.mjs';\n",
  });
  assert.deepEqual(boundary(await checkRepository(dir)), ['extensions/pstack/relative-dependency.ts:1 [import-boundary]']);
  assert.equal(run(dir).status, 1);
});

test('external packages must be declared in the metadata the file may rely on', async t => {
  const dir = fixture(t, {
    ...base(),
    'extensions/pstack/external.ts': "import { Type } from 'typebox';\nimport { marked } from 'marked';\nexport const value = [Type, marked];\n",
    'scripts/external.mjs': "import ts from 'typescript';\nimport { marked } from 'marked';\nprocess.stdout.write(String(ts) + String(marked));\n",
  });
  assert.deepEqual(boundary(await checkRepository(dir)), [
    'extensions/pstack/external.ts:2 [undeclared-dependency]',
    'scripts/external.mjs:2 [undeclared-dependency]',
  ]);
});

test('malformed syntax fails even when no forbidden edge is recoverable', async t => {
  const dir = fixture(t, {
    ...base(),
    'extensions/pstack/malformed.ts': "import { packed } from '../../tests/helpers.mjs';\nexport const value = {{{ ;\n",
  });
  const findings = await checkRepository(dir);
  assert.deepEqual(boundary(findings), ['extensions/pstack/malformed.ts:1 [import-boundary]']);
  assert.ok(findings.some(finding => finding.rule === 'parser'));
  assert.equal(run(dir).status, 1);
  writeFileSync(join(dir, 'extensions/pstack/malformed.ts'), 'export const value = {{{ ;\n');
  assert.ok((await checkRepository(dir)).some(finding => finding.rule === 'parser'));
  assert.equal(run(dir).status, 1);
});

test('stale installation guidance fails while historical replacement text is ignored', async t => {
  const dir = fixture(t, {
    ...base(),
    'README.md': guidance({ ...versions, loop: '0.7.19' })['README.md'],
  });
  assert.ok(drift(await checkRepository(dir)).some(finding => finding.path === 'README.md' && finding.message.includes('0.7.19')));

  const historical = fixture(t, {
    ...base(),
    'port/patches.json': JSON.stringify({ 'skills/poteto-help/SKILL.md': { sourceHash: 'fixture', edits: [
      { old: 'pi install npm:@trevonistrevon/pi-loop@0.7.19', new: `1. Install \`npm:@trevonistrevon/pi-loop@${versions.loop}\`, \`npm:pi-subagents@${versions.subagents}\`, and this local package with three explicit \`pi install\` commands.` },
    ] } }),
  });
  assert.deepEqual(drift(await checkRepository(historical)), []);

  const stale = fixture(t, {
    ...base(),
    'port/patches.json': JSON.stringify({ 'skills/poteto-help/SKILL.md': { sourceHash: 'fixture', edits: [
      { old: 'pi install with a plugin', new: '1. Install `npm:@trevonistrevon/pi-loop@0.7.19`, `npm:pi-subagents@0.86.0`, and this local package with three explicit `pi install` commands.' },
    ] } }),
  });
  const findings = drift(await checkRepository(stale));
  assert.ok(findings.some(finding => finding.path === 'port/patches.json' && finding.message.includes('0.7.19')));
  assert.ok(findings.some(finding => finding.path === 'port/patches.json' && finding.message.includes('0.86.0')));
});

test('a deleted guidance anchor fails instead of passing silently', async t => {
  const dir = fixture(t, { ...base(), 'README.md': '# pi-mstack\n\nInstall from npm.\n' });
  const findings = drift(await checkRepository(dir));
  assert.ok(findings.some(finding => finding.path === 'README.md' && finding.message.includes('Required guidance text is absent')));
  assert.ok(findings.some(finding => finding.path === 'generated/skills/poteto-help/SKILL.md') === false);
});

test('the lockfile baseline must mirror the manifest', async t => {
  const stale = lock(versions);
  stale.packages[''].devDependencies['@trevonistrevon/pi-loop'] = '0.7.19';
  stale.packages['node_modules/pi-subagents'] = { version: '0.86.0' };
  const dir = fixture(t, { ...base(), 'package-lock.json': JSON.stringify(stale, null, 2) });
  const findings = drift(await checkRepository(dir));
  assert.ok(findings.some(finding => finding.path === 'package-lock.json' && finding.message.includes('devDependencies.@trevonistrevon/pi-loop')));
  assert.ok(findings.some(finding => finding.message.includes('Locked pi-subagents is "0.86.0"')));
});

test('Pi development pins can advance together within the supported host range', async t => {
  for (const sdk of ['1.12.0', '1.6.0', '2.0.0']) {
    const files = base();
    const pkg = manifest(versions);
    const locked = lock(versions);
    for (const name of ['@earendil-works/pi-ai', '@earendil-works/pi-coding-agent']) {
      pkg.devDependencies[name] = locked.packages[''].devDependencies[name] = sdk;
    }
    for (const name of Object.keys(pkg.peerDependencies)) {
      if (name.startsWith('@earendil-works/')) locked.packages['node_modules/' + name].version = sdk;
    }
    files['package.json'] = JSON.stringify(pkg);
    files['package-lock.json'] = JSON.stringify(locked);
    files['docs/reference/compatibility.md'] = files['docs/reference/compatibility.md'].replace('pinned SDK ' + versions.host, 'pinned SDK ' + sdk);
    const findings = drift(await checkRepository(fixture(t, files)));
    if (sdk === '1.12.0') assert.deepEqual(findings, []);
    else assert.ok(findings.some(f => f.message.includes('compatible with the Pi host minimum')));
  }
});

test('unsupported manifest version forms fail with a diagnostic', async t => {
  const pkg = manifest(versions);
  pkg.peerDependencies.typebox = '1.4.7';
  pkg.engines.node = '22.19.0';
  const dir = fixture(t, { ...base(), 'package.json': JSON.stringify(pkg, null, 2), 'package-lock.json': JSON.stringify({ ...lock(versions), packages: { ...lock(versions).packages, '': { name: pkg.name, version: pkg.version } } }, null, 2) });
  const findings = drift(await checkRepository(dir));
  assert.ok(findings.some(finding => finding.message.includes('peerDependencies.typebox must be a caret minimum')));
  assert.ok(findings.some(finding => finding.message.includes('engines.node must be a minimum')));
});

test('verification evidence must name files that exist', async t => {
  const dir = fixture(t, {
    ...base(),
    'docs/verification.md': verification().replace('| Contract 2 | `tests/update.test.mjs` covers it. |', '| Contract 2 | `tests/missing.test.mjs` covers it. |'),
  });
  const findings = await checkRepository(dir);
  assert.deepEqual(findings.map(finding => `${finding.path}:${finding.line ?? 0} [${finding.rule}]`), ['docs/verification.md:8 [feature-map]']);
  assert.match(findings[0].message, /tests\/missing\.test\.mjs/);

  const empty = fixture(t, { ...base(), 'docs/verification.md': verification().split('\n').slice(0, 6).join('\n') + '\n' });
  assert.ok((await checkRepository(empty)).some(finding => finding.rule === 'feature-map' && finding.message.includes('no contracts')));
  const small = fixture(t, { ...base(), 'docs/verification.md': verification().split('\n').slice(0, 8).join('\n') + '\n' });
  assert.deepEqual(await checkRepository(small), []);
});

test('the CLI reports repository relative locations, rule and remediation', async t => {
  const dir = fixture(t, { ...base(), 'extensions/pstack/leak.ts': "import { packed } from '../../tests/helpers.mjs';\nexport const value = packed;\n" });
  const result = run(dir);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^extensions\/pstack\/leak\.ts:1 \[import-boundary\] Local import "\.\.\/\.\.\/tests\/helpers\.mjs" resolves to tests\/helpers\.mjs\./m);
  assert.match(result.stdout, /remediation: Move the imported behavior into extensions\//);
  assert.match(result.stderr, /1 guardrail finding/);
  assert.ok(!result.stdout.includes(dir), 'findings stay repository relative');
});

test('a missing parser fails closed rather than falling back to text matching', async t => {
  const dir = fixture(t, {
    'package.json': JSON.stringify(manifest(versions), null, 2),
    'node_modules/typescript/package.json': JSON.stringify({ name: 'typescript', version: '0.0.0', exports: {} }),
    'extensions/pstack/index.ts': "import a from '../../tests/helpers.mjs';\n",
  });
  const isolated = join(dir, 'scripts');
  mkdirSync(isolated);
  writeFileSync(join(isolated, 'guardrails.mjs'), (await import('node:fs')).readFileSync(script, 'utf8'));
  const result = spawnSync(process.execPath, [join(isolated, 'guardrails.mjs'), '--root', dir], { encoding: 'utf8', cwd: dir });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /\[parser\]/);
  assert.match(result.stdout, /npm ci --ignore-scripts/);
});

test('bad CLI arguments exit nonzero without checking', () => {
  for (const args of [['--root'], ['--unknown'], ['--root', 'a', 'extra']]) {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Usage:/);
  }
});
