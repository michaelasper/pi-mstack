import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import {
  checkAgentTools,
  formatAgentChecks,
  inspectPackageAgents,
  inspectPackagedAgents,
  packagedAgentDirectories,
  parseAgentDeclaration,
} from '../extensions/pstack/agent-tools.ts';

const repoRoot = resolve(import.meta.dirname, '..');
const readOnlyTools = ['read', 'grep', 'find', 'ls'];
const workerTools = ['read', 'grep', 'find', 'ls', 'bash', 'edit', 'write'];

test('parses all six shipped packaged agent declarations and verifies their extension paths', () => {
  const agentsDir = join(repoRoot, 'generated/agents');
  const checks = inspectPackageAgents(
    repoRoot,
    [...workerTools, 'subagent'].map(name => ({ name, exposure: 'direct' })),
    new Set([...workerTools, 'subagent']),
  );
  assert.equal(checks.length, 6);
  const byName = new Map();
  for (const check of checks) {
    assert.equal(check.kind, 'checked', JSON.stringify(check));
    assert.deepEqual(check.unresolved, [], check.agent.name);
    assert.deepEqual(check.inactive, [], check.agent.name);
    assert.deepEqual(check.unverified, [], check.agent.name);
    assert.deepEqual(check.missingExtensions, [], check.agent.name);
    assert.equal(check.agent.toolsDeclared, true);
    byName.set(check.agent.name, check.agent);
  }
  assert.deepEqual(byName.get('comment-sicko').tools, readOnlyTools);
  assert.deepEqual(byName.get('pstack-explorer').tools, readOnlyTools);
  assert.deepEqual(byName.get('pstack-explainer').tools, readOnlyTools);
  assert.deepEqual(byName.get('pstack-local-explorer').tools, readOnlyTools);
  assert.deepEqual(byName.get('poteto-agent').tools, ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls']);
  assert.deepEqual(byName.get('pstack-local-worker').tools, workerTools);
  assert.deepEqual(byName.get('comment-sicko').extensions, ['../../extensions/pstack/context.ts']);
  assert.deepEqual(byName.get('poteto-agent').extensions, ['../../extensions/pstack/context.ts']);
  assert.deepEqual(packagedAgentDirectories(repoRoot).directories, [agentsDir]);
});

test('supports pi-subagents CSV, quoted CSV, whole-quoted CSV, YAML block lists, deduplication, case sensitivity, and indented excludeTools', () => {
  const quotedCsv = parseAgentDeclaration(
    '/tmp/quoted.md',
    '---\nname: quoted-csv\ntools: "read", "bash", "read", "Read"\nexcludeTools: "bash"\n---\nbody\n',
  );
  assert.deepEqual(quotedCsv.tools, ['read', 'Read']);
  assert.equal(quotedCsv.toolsDeclared, true);

  const wholeQuotedCsv = parseAgentDeclaration(
    '/tmp/whole-quoted.md',
    '---\nname: whole-quoted-csv\ntools: "read, fixture_missing, bash"\nexcludeTools: "bash, grep"\nextensions: "./a.ts, ./b.ts"\nsubagentOnlyExtensions: "./c.ts", "./d.ts"\n---\n',
  );
  assert.deepEqual(wholeQuotedCsv.tools, ['read', 'fixture_missing']);
  assert.deepEqual(wholeQuotedCsv.extensions, ['./a.ts', './b.ts', './c.ts', './d.ts']);
  const wholeQuotedCheck = checkAgentTools(wholeQuotedCsv, new Set(['read']), new Set(['read']));
  assert.equal(wholeQuotedCheck.kind, 'checked');
  assert.deepEqual(wholeQuotedCheck.unresolved, ['fixture_missing']);

  const singleQuoted = parseAgentDeclaration(
    '/tmp/single.md',
    "---\nname: single-csv\ntools: 'read', 'grep'\nextensions: './e.ts, ./f.ts'\n---\n",
  );
  assert.deepEqual(singleQuoted.tools, ['read', 'grep']);
  assert.deepEqual(singleQuoted.extensions, ['./e.ts', './f.ts']);

  const blockList = parseAgentDeclaration(
    '/tmp/block.md',
    '---\nname: block-list\ntools:\n  - read # reading tool\n  - "edit"\n  - read\n  - write\nexcludeTools:\n  - write\n---\n',
  );
  assert.deepEqual(blockList.tools, ['read', 'edit']);

  const unindentedExclude = parseAgentDeclaration(
    '/tmp/unindented-exclude.md',
    '---\nname: unindented-exclude\ntools: read, fixture_missing\nexcludeTools:\n- fixture_missing\n- second_tool\n---\n',
  );
  assert.deepEqual(unindentedExclude.tools, ['read', 'fixture_missing']);
  const unindentedExcludeCheck = checkAgentTools(unindentedExclude, new Set(['read']), new Set(['read']));
  assert.equal(unindentedExcludeCheck.kind, 'checked');
  assert.deepEqual(unindentedExcludeCheck.unresolved, ['fixture_missing']);

  const indentedExclude = parseAgentDeclaration(
    '/tmp/indented-exclude.md',
    '---\nname: indented-exclude\ntools: read, fixture_missing\nexcludeTools:\n  - fixture_missing\n---\n',
  );
  assert.deepEqual(indentedExclude.tools, ['read']);
  const indentedExcludeCheck = checkAgentTools(indentedExclude, new Set(['read']), new Set(['read']));
  assert.equal(indentedExcludeCheck.kind, 'checked');
  assert.deepEqual(indentedExcludeCheck.unresolved, []);

  const omitted = parseAgentDeclaration('/tmp/omitted.md', '---\nname: omitted-tools\ndescription: x\n---\n');
  assert.deepEqual(omitted.tools, []);
  assert.equal(omitted.toolsDeclared, false);
});

test('rejects bracketed array syntax unsupported by pi-subagents frontmatter', () => {
  for (const bracketTools of [
    '---\nname: bracket-unquoted\ntools: [read, bash]\n---\n',
    '---\nname: bracket-json\ntools: ["read", "ls", "read"]\n---\n',
    '---\nname: bracket-exclude\ntools: read, fixture_missing\nexcludeTools: [fixture_missing]\n---\n',
  ]) {
    assert.throws(() => parseAgentDeclaration('/tmp/bracket.md', bracketTools), error => error.reason === 'tools');
  }
  for (const bracketExtensions of [
    '---\nname: bracket-ext\nextensions: [./local.ts]\n---\n',
    '---\nname: bracket-sub-ext\nsubagentOnlyExtensions: [./local.ts]\n---\n',
  ]) {
    assert.throws(() => parseAgentDeclaration('/tmp/bracket-ext.md', bracketExtensions), error => error.reason === 'frontmatter');
  }
});

test('rejects malformed frontmatter and malformed tool metadata independently', () => {
  for (const badFrontmatter of [
    'no frontmatter',
    '---\nname: unclosed\ntools: read',
    '---\ntools: read\n---\n',
    '---\nname:   \ntools: read\n---\n',
    '---\nname:\n  nested: bad\n---\n',
    '---\nbad line without colon\n---\n',
  ]) {
    assert.throws(() => parseAgentDeclaration('/tmp/bad.md', badFrontmatter), error => error.reason === 'frontmatter');
  }
  for (const badTools of [
    '---\nname: bad-obj\ntools: { read: true }\n---\n',
    '---\nname: bad-quote\ntools: "read\n---\n',
    '---\nname: bad-num\ntools: 123\n---\n',
    '---\nname: bad-bool\ntools: true\n---\n',
    '---\nname: bad-array\ntools: [1, 2]\n---\n',
    '---\nname: bad-map\ntools:\n  nested: value\n---\n',
  ]) {
    assert.throws(() => parseAgentDeclaration('/tmp/bad-tools.md', badTools), error => error.reason === 'tools');
  }
});

test('classifies unresolved, inactive, hidden, nonliteral unverified, contact_supervisor, and missing extensions', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mstack-agent-tools-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'present-ext.ts'), 'export default function () {}\n');
  const agentFile = join(dir, 'agent.md');
  const declaration = parseAgentDeclaration(
    agentFile,
    [
      '---',
      'name: classifier-fixture',
      'tools: read, Read, grep, hidden_tool, mcp:docs/search, +bash, -write, ./local.ts, contact_supervisor',
      'subagentOnlyExtensions: ./present-ext.ts, ./missing-ext.ts, npm:external-ext',
      '---',
    ].join('\n'),
  );
  const snapshot = [
    { name: 'read', exposure: 'direct' },
    { name: 'grep', exposure: 'direct' },
    { name: 'hidden_tool', exposure: 'hidden' },
    { name: 'subagent', exposure: 'direct' },
  ];
  const check = checkAgentTools(declaration, snapshot, new Set(['read', 'subagent']));
  assert.equal(check.kind, 'checked');
  assert.deepEqual(check.unresolved, ['Read', 'hidden_tool']);
  assert.deepEqual(check.inactive, ['grep']);
  assert.deepEqual(check.unverified, ['mcp:docs/search', '+bash', '-write', './local.ts', 'npm:external-ext']);
  assert.deepEqual(check.missingExtensions, ['./missing-ext.ts']);

  const withoutSubagent = checkAgentTools(declaration, [{ name: 'read', exposure: 'direct' }], new Set(['read']));
  assert.equal(withoutSubagent.kind, 'checked');
  assert.ok(withoutSubagent.unresolved.includes('contact_supervisor'));

  const withRegisteredInactivePlaceholder = checkAgentTools(
    declaration,
    [
      { name: 'read', exposure: 'direct' },
      { name: 'subagents_enable', exposure: 'direct' },
      { name: 'contact_supervisor', exposure: 'direct' },
    ],
    new Set(['read', 'subagents_enable']),
  );
  assert.equal(withRegisteredInactivePlaceholder.kind, 'checked');
  assert.deepEqual(withRegisteredInactivePlaceholder.inactive, []);
  assert.equal(withRegisteredInactivePlaceholder.unresolved.includes('contact_supervisor'), false);

  const withoutSubagentsInactivePlaceholder = checkAgentTools(
    declaration,
    [
      { name: 'read', exposure: 'direct' },
      { name: 'contact_supervisor', exposure: 'direct' },
    ],
    new Set(['read']),
  );
  assert.equal(withoutSubagentsInactivePlaceholder.kind, 'checked');
  assert.deepEqual(withoutSubagentsInactivePlaceholder.inactive, ['contact_supervisor']);

  const lines = formatAgentChecks([check, { kind: 'unavailable', file: join(dir, 'broken.md'), reason: 'frontmatter' }]);
  const text = lines.join('\n');
  assert.match(text, /Packaged agent tools: 1 checked, 1 unavailable; current parent registry only\./);
  assert.match(text, /classifier-fixture: unresolved \[Read, hidden_tool\]; inactive \[grep\]; unverified \[mcp:docs\/search, \+bash, -write, \.\/local\.ts, npm:external-ext\]; missing extensions \[\.\/missing-ext\.ts\]\./);
  assert.match(text, /broken\.md: unavailable \(frontmatter\)\./);
  assert.match(text, /Child tools, overrides and launch eligibility are unverified\./);
});

test('traverses eligible subdirectories, enforces containment, skips symlinks/chains/pruned dirs, and isolates invalid paths', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mstack-agent-inv-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const outside = join(dir, 'outside');
  const pkgRoot = join(dir, 'pkg');
  const agentsDir = join(pkgRoot, 'agents');
  const teamDir = join(agentsDir, 'team');
  const prunedNodeModules = join(agentsDir, 'node_modules', 'ignored-pkg');
  const prunedGit = join(agentsDir, '.git');
  const emptySubdir = join(agentsDir, 'empty-subdir');
  mkdirSync(outside, { recursive: true });
  mkdirSync(teamDir, { recursive: true });
  mkdirSync(prunedNodeModules, { recursive: true });
  mkdirSync(prunedGit, { recursive: true });
  mkdirSync(emptySubdir, { recursive: true });

  writeFileSync(join(outside, 'secret.md'), '---\nname: secret\ntools: read\n---\n');
  symlinkSync(outside, join(pkgRoot, 'escaped'));
  writeFileSync(
    join(pkgRoot, 'package.json'),
    JSON.stringify({ pi: { subagents: { agents: ['./agents', './agents\u0000bad', './escaped', '../outside', './missing-dir'] } } }),
  );
  writeFileSync(join(agentsDir, 'good.md'), '---\nname: good\ntools: read\n---\n');
  writeFileSync(join(teamDir, 'reviewer.md'), '---\nname: reviewer\ntools: read, fixture_missing\n---\n');
  writeFileSync(join(teamDir, 'nested.chain.md'), '---\nname: nested-chain\ntools: fixture_missing\n---\n');
  writeFileSync(join(agentsDir, 'sample.chain.md'), '---\nname: chain\n---\n');
  writeFileSync(join(prunedNodeModules, 'ignored.md'), '---\nname: ignored-nm\ntools: fixture_missing\n---\n');
  writeFileSync(join(prunedGit, 'ignored.md'), '---\nname: ignored-git\ntools: fixture_missing\n---\n');
  symlinkSync(outside, join(agentsDir, 'linked-dir'));
  symlinkSync(join(outside, 'secret.md'), join(agentsDir, 'linked.md'));
  writeFileSync(join(agentsDir, 'bad-frontmatter.md'), 'not yaml');
  writeFileSync(join(agentsDir, 'bad-tools.md'), '---\nname: bad-tools\ntools: 42\n---\n');
  writeFileSync(join(agentsDir, 'nul-ext.md'), '---\nname: nul-ext\ntools: read\nsubagentOnlyExtensions: ./bad\u0000ext.ts\n---\n');

  const results = inspectPackageAgents(pkgRoot, new Set(['read']), new Set(['read']));
  const unavailable = results.filter(item => item.kind === 'unavailable');
  const checked = results.filter(item => item.kind === 'checked');
  assert.deepEqual(checked.map(item => item.agent.name).sort(), ['good', 'nul-ext', 'reviewer']);
  const reviewer = checked.find(item => item.agent.name === 'reviewer');
  assert.deepEqual(reviewer.unresolved, ['fixture_missing']);
  const nulExt = checked.find(item => item.agent.name === 'nul-ext');
  assert.deepEqual(nulExt.missingExtensions, ['./bad\u0000ext.ts']);
  assert.equal(unavailable.filter(item => item.reason === 'inventory').length, 4);
  assert.equal(unavailable.filter(item => item.reason === 'read').length, 1);
  assert.equal(unavailable.filter(item => item.reason === 'frontmatter').length, 1);
  assert.equal(unavailable.filter(item => item.reason === 'tools').length, 1);
  assert.equal(results.some(item => item.kind === 'checked' && ['chain', 'nested-chain', 'secret', 'ignored-nm', 'ignored-git'].includes(item.agent.name)), false);

  const emptyDir = join(dir, 'empty-agents');
  mkdirSync(emptyDir);
  assert.deepEqual(inspectPackagedAgents(emptyDir, new Set(), new Set()), [
    { kind: 'unavailable', file: emptyDir, reason: 'inventory' },
  ]);
  assert.deepEqual(inspectPackagedAgents(join(dir, 'does-not-exist'), new Set(), new Set()), [
    { kind: 'unavailable', file: join(dir, 'does-not-exist'), reason: 'inventory' },
  ]);
});

test('verifies only explicit agent-relative and absolute extension paths and leaves ambiguous or package sources unverified', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mstack-agent-ext-paths-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const agentsDir = join(dir, 'agents');
  const nestedDir = join(agentsDir, 'nested');
  mkdirSync(nestedDir, { recursive: true });
  writeFileSync(join(dir, 'parent-ext.ts'), 'export default function () {}\n');
  writeFileSync(join(agentsDir, 'present-ext.ts'), 'export default function () {}\n');
  writeFileSync(join(agentsDir, 'helper.ts'), 'export default function () {}\n');
  writeFileSync(join(nestedDir, 'sub-helper.ts'), 'export default function () {}\n');
  const absPresent = join(dir, 'abs-ext.ts');
  const absMissing = join(dir, 'abs-missing.ts');
  writeFileSync(absPresent, 'export default function () {}\n');

  const declaration = parseAgentDeclaration(
    join(agentsDir, 'agent.md'),
    [
      '---',
      'name: ext-path-fixture',
      'tools: read',
      `subagentOnlyExtensions: ./present-ext.ts, ../parent-ext.ts, ${absPresent}, ./missing-ext.ts, ${absMissing}, helper.ts, nested/sub-helper.ts, npm:helper.js`,
      '---',
    ].join('\n'),
  );
  const check = checkAgentTools(declaration, new Set(['read']), new Set(['read']));
  assert.equal(check.kind, 'checked');
  assert.deepEqual(check.missingExtensions, ['./missing-ext.ts', absMissing]);
  assert.deepEqual(check.unverified, ['helper.ts', 'nested/sub-helper.ts', 'npm:helper.js']);
});

test('handles non-string and null-toString manifest agent entries without throwing', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mstack-agent-manifest-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const agentsDir = join(dir, 'generated', 'agents');
  mkdirSync(agentsDir, { recursive: true });
  writeFileSync(join(agentsDir, 'good.md'), '---\nname: good\ntools: read\n---\n');
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ pi: { subagents: { agents: [{ toString: null }, '', '   ', './generated/agents'] } } }),
  );

  const inventory = packagedAgentDirectories(dir);
  assert.equal(inventory.directories.length, 1);
  assert.equal(inventory.unavailable.length, 3);
  assert.deepEqual(
    inventory.unavailable.map(item => item.reason),
    ['inventory', 'inventory', 'inventory'],
  );

  const checks = inspectPackageAgents(dir, new Set(['read']), new Set(['read']));
  const checked = checks.filter(item => item.kind === 'checked');
  const unavailable = checks.filter(item => item.kind === 'unavailable');
  assert.deepEqual(checked.map(item => item.agent.name), ['good']);
  assert.equal(unavailable.length, 3);
  const formatted = formatAgentChecks(checks).join('\n');
  assert.match(formatted, /Packaged agent tools: 1 checked, 3 unavailable; current parent registry only\./);
  assert.match(formatted, /package\.json#0: unavailable \(inventory\)\./);
});
