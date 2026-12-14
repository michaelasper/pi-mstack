import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createAgentSessionFromServices, createAgentSessionServices, ModelRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import { packed, isolated, captures, rpc } from './helpers.mjs';

const keep = !!process.env.MSTACK_KEEP_TEST_ARTIFACTS;
const loop = resolve('node_modules/@trevonistrevon/pi-loop');

function setupStubs(dir) {
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  const failFlag = join(dir, 'fail-gh');
  writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nexit 0\n');
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nprintf 'FAKE_GH_CHECKS_OK\\n'\nif [ -f "${failFlag}" ]; then exit 2; fi\nexit 0\n`);
  chmodSync(join(bin, 'sleep'), 0o755);
  chmodSync(join(bin, 'gh'), 0o755);
  return { bin, failFlag };
}

function start(t, { flags = [], withLoop = true, args = [] } = {}) {
  const artifact = packed();
  const dir = join(artifact.dir, 'case');
  mkdirSync(dir, { recursive: true });
  const { bin, failFlag } = setupStubs(dir);
  const packages = withLoop ? [artifact.packageRoot, loop] : [artifact.packageRoot];
  const iso = isolated(dir, artifact.packageRoot, { packages });
  iso.env.PATH = `${bin}:${process.env.PATH}`;
  iso.env.PI_LOOP_SCOPE = 'memory';
  iso.env.MSTACK_PLAN = join(dir, 'planned-calls.json');
  iso.args.push(...flags, ...args);
  const client = rpc({ dir, ...iso });
  t.after(async () => {
    try {
      writeFileSync(join(dir, 'evidence.json'), JSON.stringify({
        records: client.records,
        requests: captures(iso.env),
        entries: (await client.send('get_entries')).entries,
      }, null, 2));
    } finally {
      try { await client.stop(); }
      finally {
        if (keep) process.stdout.write(`Sleep-poll RPC evidence ${artifact.dir}\n`);
        else rmSync(artifact.dir, { recursive: true, force: true });
      }
    }
  });
  return { client, iso, dir, failFlag };
}

async function runBash(client, iso, command) {
  writeFileSync(iso.env.MSTACK_PLAN, JSON.stringify([{ name: 'bash', arguments: { command } }]));
  await client.turn('EXECUTE_TEST_PLAN');
  const entries = (await client.send('get_entries')).entries;
  const results = entries.filter(entry => entry.message?.role === 'toolResult' && entry.message.toolName === 'bash');
  const message = results.at(-1)?.message;
  const text = message?.content.map(block => block.text ?? '').join('') ?? '';
  return { entries, message, text };
}

async function doctor(client) {
  const offset = client.records.length;
  await client.send('prompt', { message: '/pstack doctor' });
  return client.records.slice(offset).filter(event => event.method === 'notify').map(event => event.message).join('\n');
}

test('block mode leaves command unexecuted, delivers MonitorCreate guidance to provider, and keeps doctor passive', { timeout: 30000 }, async t => {
  const { client, iso, dir } = start(t, { flags: ['--pstack-no-sleep-poll=block'] });
  const sentinel = join(dir, 'sentinel-block');
  const { message, text } = await runBash(client, iso, `printf ran > "${sentinel}"; sleep 30; gh pr checks 123`);

  assert.equal(existsSync(sentinel), false, 'blocked command must not execute even before sleep');
  assert.equal(message.isError, true);
  assert.match(text, /MonitorCreate\(/);
  assert.match(text, /gh pr checks 123 --watch --interval 10/);
  assert.match(text, /"onDone"/);
  assert.match(text, /"timeout":0/);
  assert.match(text, /# pstack:allow-sleep/);

  const continuation = captures(iso.env).at(-1);
  assert.ok(JSON.stringify(continuation.messages).includes('gh pr checks 123 --watch --interval 10'));
  assert.equal(client.records.some(event => event.toolName === 'MonitorCreate'), false);

  const beforeCaptures = captures(iso.env).length;
  const beforeEntries = (await client.send('get_entries')).entries;
  const report = await doctor(client);
  assert.match(report, /Sleep-poll guard: requested block; effective block; monitors present; intercepted 1 this session\./);
  assert.equal(captures(iso.env).length, beforeCaptures);
  assert.deepEqual((await client.send('get_entries')).entries, beforeEntries);
});

test('warn mode lets command run, appends one note, preserves nonzero exit errors, and increments count', { timeout: 30000 }, async t => {
  const { client, iso, dir, failFlag } = start(t, { flags: ['--pstack-no-sleep-poll=warn'] });
  const sentinelOk = join(dir, 'sentinel-warn-ok');
  const first = await runBash(client, iso, `printf ran > "${sentinelOk}"; sleep 30; gh pr checks 123`);
  assert.equal(readFileSync(sentinelOk, 'utf8'), 'ran');
  assert.equal(first.message.isError, false);
  assert.match(first.text, /FAKE_GH_CHECKS_OK/);
  assert.equal(first.text.split('[pi-mstack]').length - 1, 1);
  assert.match(first.text, /MonitorCreate\(/);
  assert.match(first.text, /"timeout":0/);

  writeFileSync(failFlag, 'fail');
  const sentinelErr = join(dir, 'sentinel-warn-err');
  const second = await runBash(client, iso, `printf ran > "${sentinelErr}"; sleep 30; gh pr checks 123`);
  assert.equal(readFileSync(sentinelErr, 'utf8'), 'ran');
  assert.equal(second.message.isError, true);
  assert.match(second.text, /FAKE_GH_CHECKS_OK/);
  assert.equal(second.text.split('[pi-mstack]').length - 1, 1);

  const report = await doctor(client);
  assert.match(report, /Sleep-poll guard: requested warn; effective warn; monitors present; intercepted 2 this session\./);
});

test('escape hatch allows execution without notes or interceptions', { timeout: 45000 }, async t => {
  const guarded = start(t, { flags: ['--pstack-no-sleep-poll=block'] });
  const sentinelAllow = join(guarded.dir, 'sentinel-allow');
  const allowed = await runBash(guarded.client, guarded.iso, `printf ran > "${sentinelAllow}"; sleep 30; gh pr checks 123 # pstack:allow-sleep`);
  assert.equal(readFileSync(sentinelAllow, 'utf8'), 'ran');
  assert.equal(allowed.message.isError, false);
  assert.match(allowed.text, /FAKE_GH_CHECKS_OK/);
  assert.equal(allowed.text.includes('[pi-mstack]'), false);
  assert.match(await doctor(guarded.client), /Sleep-poll guard: requested block; effective block; monitors present; intercepted 0 this session\./);
});

test('default off mode executes without notes or interceptions', { timeout: 45000 }, async t => {
  const unflagged = start(t);
  const sentinelDefault = join(unflagged.dir, 'sentinel-default');
  const normal = await runBash(unflagged.client, unflagged.iso, `printf ran > "${sentinelDefault}"; sleep 30; gh pr checks 123`);
  assert.equal(readFileSync(sentinelDefault, 'utf8'), 'ran');
  assert.equal(normal.message.isError, false);
  assert.match(normal.text, /FAKE_GH_CHECKS_OK/);
  assert.equal(normal.text.includes('[pi-mstack]'), false);
  assert.match(await doctor(unflagged.client), /Sleep-poll guard: requested off; effective off; monitors present; intercepted 0 this session\./);
});

test('missing pi-loop disables enforcement and reports monitors absent', { timeout: 30000 }, async t => {
  const { client, iso, dir } = start(t, { flags: ['--pstack-no-sleep-poll=block'], withLoop: false });
  const sentinel = join(dir, 'sentinel-absent');
  const res = await runBash(client, iso, `printf ran > "${sentinel}"; sleep 30; gh pr checks 123`);
  assert.equal(readFileSync(sentinel, 'utf8'), 'ran');
  assert.equal(res.message.isError, false);
  assert.match(res.text, /FAKE_GH_CHECKS_OK/);
  assert.match(await doctor(client), /Sleep-poll guard: requested block; effective off; monitors absent; intercepted 0 this session\./);
});

test('SDK deactivation and reactivation toggles sleep-poll enforcement dynamically', { timeout: 30000 }, async t => {
  const artifact = packed();
  const dir = join(artifact.dir, 'sdk');
  mkdirSync(dir, { recursive: true });
  const { bin } = setupStubs(dir);
  const iso = isolated(dir, artifact.packageRoot, { packages: [artifact.packageRoot, loop] });
  iso.env.PATH = `${bin}:${process.env.PATH}`;
  iso.env.PI_LOOP_SCOPE = 'memory';
  const prior = { ...process.env };
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, iso.env);
  process.env.MSTACK_PLAN = join(dir, 'planned-calls.json');
  t.after(() => { for (const key of Object.keys(process.env)) delete process.env[key]; Object.assign(process.env, prior); });

  const settingsManager = SettingsManager.create(dir, iso.agentDir);
  const modelRuntime = await ModelRuntime.create({ authPath: join(iso.agentDir, 'auth.json'), modelsPath: join(iso.agentDir, 'models.json'), refreshOnCreate: false, allowModelNetwork: false });
  const services = await createAgentSessionServices({
    cwd: dir,
    agentDir: iso.agentDir,
    settingsManager,
    modelRuntime,
    extensionFlagValues: new Map([['pstack-no-sleep-poll', 'block']]),
    resourceLoaderOptions: { noContextFiles: true, noThemes: true, noPromptTemplates: true, additionalExtensionPaths: [join(artifact.packageRoot, 'tests/fixtures/provider.ts')] },
  });
  const manager = SessionManager.inMemory(dir);
  const { session } = await createAgentSessionFromServices({ services, sessionManager: manager });
  const errors = [];
  await session.bindExtensions({ onError: error => errors.push(error) });
  await session.setModel(modelRuntime.getModel('mstack-test', 'script/model'));
  session.setThinkingLevel('off');
  t.after(() => {
    writeFileSync(join(dir, 'evidence.json'), JSON.stringify({ entries: manager.getEntries(), requests: captures(iso.env), errors }, null, 2));
    session.dispose();
    if (keep) process.stdout.write(`Sleep-poll SDK evidence ${dir}\n`);
    else rmSync(artifact.dir, { recursive: true, force: true });
  });

  const runSdkBash = async command => {
    writeFileSync(process.env.MSTACK_PLAN, JSON.stringify([{ name: 'bash', arguments: { command } }]));
    await session.prompt('EXECUTE_TEST_PLAN');
    return manager.getEntries().filter(entry => entry.message?.role === 'toolResult' && entry.message.toolName === 'bash').at(-1).message;
  };

  session.setActiveToolsByName(['read', 'bash']);
  const sentinelInactive = join(dir, 'sentinel-inactive');
  const inactiveResult = await runSdkBash(`printf ran > "${sentinelInactive}"; sleep 30; gh pr checks 123`);
  assert.equal(readFileSync(sentinelInactive, 'utf8'), 'ran');
  assert.equal(inactiveResult.isError, false);

  let stderrCapture = '';
  const origWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk, ...rest) => { stderrCapture += String(chunk); return origWrite(chunk, ...rest); };
  try { await session.prompt('/pstack doctor'); }
  finally { process.stderr.write = origWrite; }
  assert.match(stderrCapture, /Sleep-poll guard: requested block; effective off; monitors inactive; intercepted 0 this session\./);

  session.setActiveToolsByName(['read', 'bash', 'MonitorCreate']);
  const sentinelActive = join(dir, 'sentinel-active');
  const activeResult = await runSdkBash(`printf ran > "${sentinelActive}"; sleep 30; gh pr checks 123`);
  assert.equal(existsSync(sentinelActive), false);
  assert.equal(activeResult.isError, true);
  assert.match(activeResult.content.map(block => block.text ?? '').join(''), /MonitorCreate\(/);
  assert.deepEqual(errors, []);
});

test('child runtime refuses --pstack-no-sleep-poll and does not enforce sleep-poll guard', { timeout: 30000 }, async t => {
  const artifact = packed();
  const dir = join(artifact.dir, 'child');
  mkdirSync(dir, { recursive: true });
  const { bin } = setupStubs(dir);
  const iso = isolated(dir, artifact.packageRoot, { packages: [artifact.packageRoot, loop] });
  iso.env.PATH = `${bin}:${process.env.PATH}`;
  iso.env.PI_LOOP_SCOPE = 'memory';
  iso.env.PI_SUBAGENT_CHILD = '1';
  iso.env.MSTACK_PLAN = join(dir, 'planned-calls.json');
  const prior = { ...process.env };
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, iso.env);
  t.after(() => { for (const key of Object.keys(process.env)) delete process.env[key]; Object.assign(process.env, prior); });

  const settingsManager = SettingsManager.create(dir, iso.agentDir);
  const modelRuntime = await ModelRuntime.create({ authPath: join(iso.agentDir, 'auth.json'), modelsPath: join(iso.agentDir, 'models.json'), refreshOnCreate: false, allowModelNetwork: false });
  const services = await createAgentSessionServices({
    cwd: dir,
    agentDir: iso.agentDir,
    settingsManager,
    modelRuntime,
    extensionFlagValues: new Map([['pstack-no-sleep-poll', 'block']]),
    resourceLoaderOptions: { noContextFiles: true, noThemes: true, noPromptTemplates: true, additionalExtensionPaths: [join(artifact.packageRoot, 'tests/fixtures/provider.ts')] },
  });
  assert.ok(services.diagnostics.some(diagnostic => diagnostic.message.includes('Unknown option: --pstack-no-sleep-poll')));
  const manager = SessionManager.inMemory(dir);
  const { session } = await createAgentSessionFromServices({ services, sessionManager: manager });
  const errors = [];
  await session.bindExtensions({ onError: error => errors.push(error) });
  await session.setModel(modelRuntime.getModel('mstack-test', 'script/model'));
  session.setThinkingLevel('off');
  t.after(() => {
    session.dispose();
    if (keep) process.stdout.write(`Sleep-poll child SDK evidence ${dir}\n`);
    else rmSync(artifact.dir, { recursive: true, force: true });
  });

  const sentinel = join(dir, 'sentinel-child');
  writeFileSync(iso.env.MSTACK_PLAN, JSON.stringify([{ name: 'bash', arguments: { command: `printf ran > "${sentinel}"; sleep 30; gh pr checks 123` } }]));
  await session.prompt('EXECUTE_TEST_PLAN');
  const result = manager.getEntries().filter(entry => entry.message?.role === 'toolResult' && entry.message.toolName === 'bash').at(-1).message;
  assert.equal(readFileSync(sentinel, 'utf8'), 'ran');
  assert.equal(result.isError, false);
  assert.deepEqual(errors, []);
});
