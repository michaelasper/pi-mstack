import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { parseSkillBlock, stripFrontmatter } from '@earendil-works/pi-coding-agent';
import { packed, isolated, captures, rpc } from './helpers.mjs';
import { cli } from '../scripts/pi-cli.mjs';
import { validateSnapshot, walk, sha } from '../tools/importer.mjs';

const artifact = packed();
after(() => { if (!process.env.MSTACK_KEEP_TEST_ARTIFACTS) rmSync(artifact.dir, { recursive: true, force: true }); });

test('tarball preserves source inventory and discoverable skill names', () => {
  const root = artifact.packageRoot;
  validateSnapshot(join(root, 'upstream/pstack'), JSON.parse(readFileSync(join(root, 'upstream/manifest.json'))));
  const names = walk(join(root, 'generated/skills')).filter(p => /^[^/]+\/SKILL.md$/.test(p));
  assert.equal(names.length, 60);
  assert.ok(names.includes('make-bot-ui/SKILL.md'));
  assert.ok(names.includes('reframe/SKILL.md'));
  assert.ok(!walk(join(root, 'generated')).some(p => p.includes('benny')));
});

test('packed statechart property tests use the root fast-check pin and its ESM exports', () => {
  const scripts = join(artifact.packageRoot, 'generated/skills/statechart/scripts');
  const pin = dir => JSON.parse(readFileSync(join(dir, 'package.json'))).devDependencies['fast-check'];
  assert.equal(pin(scripts), pin(artifact.packageRoot));
  for (const suite of ['lean-attribute', 'lean-render', 'differential']) {
    const source = readFileSync(join(scripts, 'test', suite + '.test.ts'), 'utf8');
    assert.match(source, /^import \* as fc from "fast-check";$/m, suite);
    assert.match(source, /(?:await|return) fc\.assert\(/, suite);
    if (suite === 'differential') assert.match(source, /fc\.defaultReporter\(\{ includeErrorInReport: true \}\)/);
  }
});

test('tarball ships local and grounding agent base templates with embedded worker rules', () => {
  const root = artifact.packageRoot;
  const pkg = JSON.parse(readFileSync(join(root, 'package.json')));
  assert.equal(pkg.dependencies['pi-subagents'], '0.91.0');
  assert.deepEqual(pkg.pi.subagents.agents, ['./generated/agents']);
  const index = JSON.parse(readFileSync(join(root, 'generated/index.json')));
  const workerBytes = readFileSync(join(root, 'generated/skills/poteto-mode/worker.md'));
  const workerHash = sha(workerBytes);
  const delimitedBlock = `<pi-mstack-worker sha256="${workerHash}">\n${workerBytes.toString('utf8')}</pi-mstack-worker>\n`;
  const stripEmbeddedSection = (bytes, name) => {
    const text = bytes.toString('utf8');
    const marker = '\nThe operator rules (`worker.md`) are already supplied below;';
    const start = text.indexOf(marker);
    assert.notEqual(start, -1, `${name} has embedded worker section`);
    const section = text.slice(start);
    assert.ok(section.endsWith(delimitedBlock), `${name} embeds exact worker bytes and ends after closing delimiter`);
    return Buffer.from(text.slice(0, start), 'utf8');
  };
  for (const name of ['pstack-local-explorer', 'pstack-local-worker']) {
    const bytes = readFileSync(join(root, 'generated/agents', name + '.md'));
    const templateBytes = readFileSync(join(root, 'port/templates', name + '.md'));
    assert.deepEqual(stripEmbeddedSection(bytes, name), templateBytes);
    const record = index.find(row => row.path === `agents/${name}.md`);
    assert.equal(record?.adapterId, 'local-general-agent');
    assert.equal(record?.sourceHash, sha(templateBytes));
    assert.equal(record?.sha256, sha(bytes));
    assert.deepEqual(record?.embeddedWorker, { path: 'skills/poteto-mode/worker.md', sha256: workerHash });
  }
  for (const [name, expected] of [['pstack-explorer', '385e2bffecd2f1134bb173a8695730fa6199967b6fa88bdde8460bbdd99757a2'], ['pstack-explainer', '3238da4c6e1ce4ff3a15b6c6461fa9da460ebecdbb9a6b79883e8a8c17248694']]) {
    const bytes = readFileSync(join(root, 'generated/agents', name + '.md'));
    const templateBytes = readFileSync(join(root, 'port/templates', name + '.md'));
    assert.equal(sha(templateBytes), expected, `${name} base template`);
    assert.deepEqual(stripEmbeddedSection(bytes, name), templateBytes);
    assert.equal(sha(stripEmbeddedSection(bytes, name)), expected, name);
    const record = index.find(row => row.path === `agents/${name}.md`);
    assert.equal(record?.adapterId, 'local-grounding-agent');
    assert.equal(record?.sourceHash, expected);
    assert.deepEqual(record?.embeddedWorker, { path: 'skills/poteto-mode/worker.md', sha256: workerHash });
  }
  for (const name of ['poteto-agent', 'comment-sicko']) {
    const bytes = readFileSync(join(root, 'generated/agents', name + '.md'));
    assert.ok(bytes.toString('utf8').endsWith(delimitedBlock), `${name} embeds exact worker bytes and ends after closing delimiter`);
    const record = index.find(row => row.path === `agents/${name}.md`);
    assert.deepEqual(record?.embeddedWorker, { path: 'skills/poteto-mode/worker.md', sha256: workerHash });
  }
});

test('packed maintenance check runs independently', () => {
  execFileSync(process.execPath, ['tools/upstream.mjs', 'check'], { cwd: artifact.packageRoot });
});

test('packed CLI exports source bytes, modes, visibility and license independently', () => {
  const root = artifact.packageRoot;
  const reconstructed = join(artifact.dir, 'reconstructed');
  execFileSync(process.execPath, ['tools/upstream.mjs', 'export', '--root', root, '--destination', reconstructed], { cwd: root });
  const manifest = JSON.parse(readFileSync(join(root, 'upstream/manifest.json')));
  assert.equal(walk(reconstructed).length, 643);
  for (const r of manifest.records) {
    assert.equal(sha(readFileSync(join(reconstructed, r.sourcePath))), r.sha256);
    assert.equal((statSync(join(reconstructed, r.sourcePath)).mode & 0o111) !== 0, r.gitMode === '100755');
    if (/^skills\/[^/]+\/SKILL.md$/.test(r.sourcePath)) {
      const source = readFileSync(join(reconstructed, r.sourcePath), 'utf8');
      const generated = readFileSync(join(root, 'generated', r.sourcePath), 'utf8');
      assert.equal(generated.match(/^name: (.+)$/m)?.[1], source.match(/^name: (.+)$/m)?.[1]);
      assert.equal(generated.match(/^disable-model-invocation: (.+)$/m)?.[1], source.match(/^disable-model-invocation: (.+)$/m)?.[1]);
    }
  }
  assert.deepEqual(readFileSync(join(root, 'LICENSE')), readFileSync(join(reconstructed, 'LICENSE')));
  assert.match(readFileSync(join(root, 'LICENSE'), 'utf8'), /MIT License/);
  assert.ok(existsSync(join(reconstructed, '.gitignore')));
});

test('advertised scripts reference shipped resources and tarball excludes private state', () => {
  const root = artifact.packageRoot;
  const pkg = JSON.parse(readFileSync(join(root, 'package.json')));
  for (const [name, script] of Object.entries(pkg.scripts)) {
    for (const path of script.match(/(?:tools|tests|scripts)\/[\w.*\/-]+/g) ?? []) {
      if (path.includes('*')) assert.ok(walk(root).some(p => p.startsWith(path.split('*')[0]) && p.endsWith(path.split('*')[1])), `${name}: ${path}`);
      else assert.ok(existsSync(join(root, path)), `${name}: ${path}`);
    }
    assert.ok(script.startsWith('node ') || script === 'tsc', `inspect new script ${name}`);
  }
  assert.ok(existsSync(join(root, 'tsconfig.json')));
  for (const path of walk(root)) assert.doesNotMatch(path, /(^|\/)(node_modules|\.cache|\.pi|\.git|\.env|auth\.json|capture\.jsonl)(\/|$)/);
});

function assertTask(env, packageRoot, task, native) {
  const request = captures(env).find(c => JSON.stringify(c.messages.at(-1)).includes(task));
  assert.ok(request, `captured task ${task}`);
  if (native) {
    assert.ok(JSON.stringify(request.messages).includes(join(packageRoot, 'generated/skills/poteto-mode/SKILL.md')));
    assert.match(request.system, /<pi-mstack-mode>/);
    assert.ok(request.system.includes(join(packageRoot, 'generated/skills/poteto-mode/SKILL.md')));
  }
}

test('packed headless insights handles flags and cannot infer; child runtime does not register it', async t => {
  const dir = join(artifact.dir, 'insights-headless'); mkdirSync(dir);
  const iso = isolated(dir, artifact.packageRoot);
  const destination = join(iso.agentDir, 'pstack/insights');
  const run = message => {
    const result = spawnSync(process.execPath, [cli, ...iso.args, '-p', message], { cwd: dir, env: iso.env, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stderr;
  };
  assert.match(run('/pstack insights --days -1'), /Usage: \/pstack insights/);
  assert.ok(!existsSync(destination));
  assert.match(run('/pstack insights --days 7'), /Private report:/);
  assert.match(run('/pstack insights --suggest'), /Private report:/);
  const reports = readdirSync(destination).map(file => join(destination, file));
  assert.equal(reports.length, 2);
  assert.ok(reports.some(file => readFileSync(file, 'utf8').includes('suggestions require confirmation UI')));
  assert.ok(reports.every(file => (statSync(file).mode & 0o777) === 0o600));
  assert.deepEqual(captures(iso.env), []);
  const child = rpc({ dir, ...iso, env: { ...iso.env, PI_SUBAGENT_CHILD: '1' } });
  t.after(() => child.stop());
  assert.ok(!(await child.send('get_commands')).commands.some(command => command.name === 'pstack'));
});

test('headless setup and bare mode toggles never infer or write config', () => {
  const dir = join(artifact.dir, 'headless'); mkdirSync(dir);
  const iso = isolated(dir, artifact.packageRoot);
  for (const command of ['/setup-pstack', '/poteto-mode', '/poteto-mode off']) {
    const result = spawnSync(process.execPath, [cli, ...iso.args, '-p', command], { cwd: dir, env: iso.env, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(captures(iso.env).length, 0);
    assert.equal(existsSync(join(iso.agentDir, 'pstack/models.json')), false);
    assert.match(result.stderr, /No changes written|Mode enabled|Mode disabled/);
  }
});

test('real CLI prototype records one-shot forwarding lifetime and native baseline', () => {
  for (const mode of ['print', 'json']) {
    for (const route of ['prototype-forward', 'skill:poteto-mode']) {
      const dir = join(artifact.dir, `${mode}-${route.replace(':', '-')}`); mkdirSync(dir);
      const iso = isolated(dir, artifact.packageRoot);
      const result = spawnSync(process.execPath, [cli, ...iso.args, '-e', join(artifact.packageRoot, 'tests/fixtures/prototype.ts'), ...(mode === 'print' ? ['-p'] : ['--mode', 'json']), `/${route} PROTOTYPE_TASK`], { cwd: dir, env: iso.env, encoding: 'utf8', timeout: 15000 });
      assert.equal(result.status, 0, result.stderr);
      if (route === 'skill:poteto-mode') {
        assertTask(iso.env, artifact.packageRoot, 'PROTOTYPE_TASK', true);
        if (mode === 'json') {
          const events = result.stdout.trim().split('\n').map(JSON.parse);
          assert.ok(events.some(e => e.type === 'message_end' && e.message?.role === 'assistant' && e.message.stopReason === 'stop' && e.message.content.some(c => c.type === 'text' && c.text === 'scripted-complete')));
          assert.ok(events.some(e => e.type === 'agent_end'));
        } else assert.match(result.stdout, /scripted-complete/);
      }
      process.stdout.write(`prototype ${mode} ${route}: completed-output=${result.stdout.includes('scripted-complete')} requests=${captures(iso.env).length}\n`);
    }
  }
});

test('real TUI prototype and native baseline complete through a PTY', { timeout: 40000 }, () => {
  for (const route of ['prototype-forward', 'skill:poteto-mode']) {
    const dir = join(artifact.dir, 'tui-' + route.replace(':', '-')); mkdirSync(dir);
    const iso = isolated(dir, artifact.packageRoot);
    const result = spawnSync('python3', [join(artifact.packageRoot, 'tests/pty-smoke.py'), process.execPath, cli, ...iso.args, '-e', join(artifact.packageRoot, 'tests/fixtures/prototype.ts'), `/${route} TUI_PROTOTYPE`], { cwd: dir, env: iso.env, encoding: 'utf8', timeout: 20000 });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(JSON.parse(result.stdout).completedOutput, true);
    assert.equal(JSON.parse(result.stdout).processExited, true);
    assertTask(iso.env, artifact.packageRoot, 'TUI_PROTOTYPE', route === 'skill:poteto-mode');
  }
});

test('real RPC packed mode, roles while off, busy refusal and retry, resume and collision refusal', { timeout: 45000 }, async t => {
  const dir = join(artifact.dir, 'rpc'); mkdirSync(dir);
  const iso = isolated(dir, artifact.packageRoot);
  const client = rpc({ dir, ...iso, args: [...iso.args, '-e', join(artifact.packageRoot, 'tests/fixtures/prototype.ts')] }); t.after(() => client.stop());
  let prototypeSettled = client.wait(e => e.type === 'agent_settled');
  assert.equal((await client.send('prompt', { message: '/prototype-forward RPC_PROTOTYPE' })).disposition, 'handled');
  await prototypeSettled;
  assert.ok(captures(iso.env).some(c => JSON.stringify(c.messages).includes('RPC_PROTOTYPE')));
  await client.send('new_session');
  const commands = (await client.send('get_commands')).commands;
  assert.equal(commands.filter(c => c.source === 'skill').length, 61);
  const guide = stripFrontmatter(readFileSync(new URL('../skills/agentize-codebase/SKILL.md', import.meta.url), 'utf8')).trim();
  for (const request of ['audit only', 'enforce for Python']) {
    await client.turn(`/skill:agentize-codebase ${request}`);
    const message = captures(iso.env).at(-1).messages.findLast(m => m.role === 'user');
    const invocation = parseSkillBlock(message.content[0].text);
    assert.equal(invocation.name, 'agentize-codebase');
    assert.ok(invocation.content.includes(guide), 'Pi must load the complete agentize guide');
    assert.equal(invocation.userMessage, request);
    await client.send('new_session');
  }
  assert.equal((await client.send('prompt', { message: '/poteto-mode' })).disposition, 'handled');
  await client.send('prompt', { message: '/poteto-mode' });
  assert.equal((await client.send('get_entries')).entries.filter(e => e.customType === 'pi-mstack/mode').length, 1);
  await client.turn('MODE_ON');
  assert.match(captures(iso.env).at(-1).system, /<pi-mstack-mode>/);
  await client.send('prompt', { message: '/skill:poteto-mode off' });
  mkdirSync(join(iso.agentDir, 'pstack'), { recursive: true });
  writeFileSync(join(iso.agentDir, 'pstack/models.json'), JSON.stringify({ version: 'pi-mstack/1', roles: { 'how explorer': 'mstack-test/other:off' } }));
  await client.turn('/skill:how MODE_OFF');
  assert.doesNotMatch(captures(iso.env).at(-1).system, /<pi-mstack-mode>/);
  assert.match(captures(iso.env).at(-1).system, /how explorer: mstack-test\/other:off/);
  const settled = client.wait(e => e.type === 'agent_settled');
  await client.send('prompt', { message: 'BUSY' });
  assert.equal((await client.send('prompt', { message: '/skill:poteto-mode REFUSED_FOLLOW_UP', streamingBehavior: 'followUp' })).disposition, 'handled');
  await settled;
  assert.ok(!captures(iso.env).some(c => JSON.stringify(c.messages).includes('REFUSED_FOLLOW_UP')));
  assert.doesNotMatch(captures(iso.env).at(-1).system, /<pi-mstack-mode>/);
  assert.ok(client.records.some(e => e.method === 'notify' && /request refused while the agent is busy/.test(e.message)));
  await client.turn('/skill:poteto-mode RETRIED_FOLLOW_UP');
  assert.match(JSON.stringify(captures(iso.env).at(-1).messages), /RETRIED_FOLLOW_UP/);
  assert.match(captures(iso.env).at(-1).system, /<pi-mstack-mode>/);
  prototypeSettled = client.wait(e => e.type === 'agent_settled');
  await client.send('prompt', { message: 'BUSY_PROTOTYPE' });
  assert.equal((await client.send('prompt', { message: '/prototype-forward RPC_BUSY_PROTOTYPE' })).disposition, 'handled');
  await prototypeSettled;
  assert.ok(captures(iso.env).some(c => JSON.stringify(c.messages).includes('RPC_BUSY_PROTOTYPE')));
  const file = (await client.send('get_state')).sessionFile;
  await client.send('new_session');
  await client.turn('FRESH');
  assert.doesNotMatch(captures(iso.env).at(-1).system, /<pi-mstack-mode>/);
  await client.send('switch_session', { sessionPath: file });
  await client.turn('RESUMED');
  assert.match(captures(iso.env).at(-1).system, /<pi-mstack-mode>/);
  const user = (await client.send('get_entries')).entries.find(e => e.type === 'message' && e.message.role === 'user' && JSON.stringify(e.message.content).includes('RESUMED'));
  assert.ok(user);
  await client.send('fork', { entryId: user.id });
  await client.turn('FORK_INHERITS');
  assert.match(captures(iso.env).at(-1).system, /<pi-mstack-mode>/);
  await client.send('prompt', { message: '/poteto-mode off' });
  await client.turn('FORK_OFF');
  assert.doesNotMatch(captures(iso.env).at(-1).system, /<pi-mstack-mode>/);
  await client.stop();

  const collisionDir = join(artifact.dir, 'collision'); mkdirSync(collisionDir);
  const collision = isolated(collisionDir, artifact.packageRoot);
  const competing = join(collisionDir, 'other.ts');
  writeFileSync(competing, 'export default pi => { pi.registerCommand("poteto-mode", { handler: async () => {} }); }');
  const other = rpc({ dir: collisionDir, ...collision, args: [...collision.args, '-e', competing] }); t.after(() => other.stop());
  const listed = (await other.send('get_commands')).commands;
  assert.ok(listed.some(c => c.source === 'extension' && c.name === 'poteto-mode' && c.sourceInfo.path === competing));
  await other.turn('/skill:poteto-mode COLLISION_TASK');
  assert.doesNotMatch(captures(collision.env).at(-1).system, /<pi-mstack-mode>/);
  assert.equal((await other.send('get_entries')).entries.filter(e => e.customType === 'pi-mstack/mode').length, 0);
  assert.ok(other.records.some(e => JSON.stringify(e).includes('collision')));
  await other.turn('/potete-mode off');
  assert.equal((await other.send('get_entries')).entries.filter(e => e.customType === 'pi-mstack/mode').length, 0);
  await other.stop();

  const skillDir = join(artifact.dir, 'skill-collision'); mkdirSync(skillDir);
  const skillIso = isolated(skillDir, artifact.packageRoot);
  const foreign = join(skillIso.agentDir, 'skills/poteto-mode'); mkdirSync(foreign, { recursive: true });
  writeFileSync(join(foreign, 'SKILL.md'), '---\nname: poteto-mode\ndescription: foreign skill\n---\nFOREIGN_SKILL\n');
  const skillClient = rpc({ dir: skillDir, ...skillIso }); t.after(() => skillClient.stop());
  await skillClient.send('get_commands');
  await skillClient.turn('/skill:poteto-mode off');
  assert.match(JSON.stringify(captures(skillIso.env).at(-1).messages), /FOREIGN_SKILL/);
  assert.equal((await skillClient.send('get_entries')).entries.filter(e => e.customType === 'pi-mstack/mode').length, 0);
  assert.ok(skillClient.records.some(e => JSON.stringify(e).includes(foreign)));
});
