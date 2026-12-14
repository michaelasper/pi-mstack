import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { packed, isolated, captures, rpc } from './helpers.mjs';
import { cli } from '../scripts/pi-cli.mjs';

const toolName = 'pstack_playbook';
const customType = 'pi-mstack/playbook';
const reminderType = 'pi-mstack/playbook-reminder';
const section = /<pi-mstack-playbook>\n([\s\S]*?)\n<\/pi-mstack-playbook>/;
const choice = playbook => ({ name: toolName, arguments: { playbook } });
const requestSection = request => section.exec(request.system)?.[1];
const hasTool = request => request.providerTools.some(tool => tool.name === toolName);
const reminders = request => request.messages.filter(message => message.role === 'user' && JSON.stringify(message).includes('Poteto Mode reminder:'));
const saved = entries => entries.filter(entry => entry.customType === customType).map(entry => entry.data);
const result = (entries, name = toolName) => entries.findLast(entry => entry.message?.role === 'toolResult' && entry.message.toolName === name)?.message;
const text = message => message?.content.map(block => block.text).join('');
const status = client => client.records.findLast(event => event.method === 'setStatus' && event.statusKey === 'pi-mstack')?.statusText;
const keep = Boolean(process.env.MSTACK_KEEP_TEST_ARTIFACTS);

function fixture(name, settings) {
  const artifact = packed();
  const dir = join(artifact.dir, name);
  mkdirSync(dir);
  const iso = isolated(dir, artifact.packageRoot, settings);
  iso.env.MSTACK_PLAN = join(dir, 'planned-calls.json');
  return { artifact, dir, iso };
}

function cleanup(artifact) {
  if (keep) process.stdout.write(`Playbook native evidence ${artifact.dir}\n`);
  else rmSync(artifact.dir, { recursive: true, force: true });
}

function start(t, { settings, args = [], extension, child = false } = {}) {
  const { artifact, dir, iso } = fixture('rpc', settings);
  iso.args.push(...args);
  if (extension) {
    const path = join(dir, 'playbook-controls.ts');
    writeFileSync(path, extension);
    iso.args.push('-e', path);
  }
  if (child) iso.env.PI_SUBAGENT_CHILD = '1';
  const client = rpc({ dir, ...iso });
  const entries = async () => (await client.send('get_entries')).entries;
  const command = message => client.send('prompt', { message });
  const requests = () => captures(iso.env);
  async function doctor(pattern) {
    const beforeEntries = await entries(), beforeRequests = requests().length;
    const offset = client.records.length;
    await command('/pstack doctor');
    const report = client.records.slice(offset).find(event => event.method === 'notify' && event.message.startsWith('Mode '))?.message;
    assert.match(report, pattern);
    assert.deepEqual(await entries(), beforeEntries, 'doctor changes no session entries');
    assert.equal(requests().length, beforeRequests, 'doctor makes no provider requests');
    return report;
  }
  async function run(calls, marker = '') {
    const offset = requests().length;
    writeFileSync(iso.env.MSTACK_PLAN, JSON.stringify(calls));
    await client.turn(`EXECUTE_TEST_PLAN ${marker}`.trim());
    return requests().slice(offset);
  }
  t.after(async () => {
    try {
      if (keep) writeFileSync(join(dir, 'evidence.json'), JSON.stringify({ records: client.records, requests: requests(), entries: await entries() }, null, 2));
    } finally {
      try { await client.stop(); }
      finally { cleanup(artifact); }
    }
  });
  return { artifact, client, command, doctor, entries, requests, run };
}

const timeout = { timeout: 40000 };

test('packed selection uses a canonical title, immediately delivers verified text, and reports passive branch status', timeout, async t => {
  const s = start(t);
  await s.command('/poteto-mode');
  assert.equal(status(s.client), 'Poteto Mode');
  await s.doctor(/^Mode on[^\n]+\nPlaybook: unselected\./);
  const invalid = await s.run([choice('Not a playbook')]);
  assert.equal(hasTool(invalid[0]), true, 'selection does not require --pstack-plan');
  assert.match(invalid[0].system, /Once the task is clear, call pstack_playbook/);
  assert.equal(result(await s.entries()).isError, true);
  assert.match(text(result(await s.entries())), /Not a playbook|enum|valid/i);
  assert.deepEqual(saved(await s.entries()), []);
  assert.equal(requestSection(invalid.at(-1)), undefined);
  assert.equal(status(s.client), 'Poteto Mode');
  await s.doctor(/^Mode on[^\n]+\nPlaybook: unselected\./);

  const [initial, continuation] = await s.run([choice('Bug fix')]);
  assert.equal(requestSection(initial), undefined);
  const prompt = requestSection(continuation);
  assert.match(prompt, /bug-fix \(sha256: [0-9a-f]{64}\)/);
  assert.match(prompt, /### Bug fix/);
  assert.equal(continuation.messages[0].role, 'system');
  assert.equal(continuation.messages[0].sections?.['pi-mstack-playbook'], undefined, 'mid-run update does not rewrite the leading system message');
  assert.equal(text(result(await s.entries())), 'Active Poteto Mode playbook: bug-fix.');
  assert.deepEqual(saved(await s.entries()), [{ version: 1, playbook: 'bug-fix' }]);
  assert.equal(status(s.client), 'Poteto Mode: bug-fix');
  await s.doctor(/^Mode on[^\n]+\nPlaybook: bug-fix \(sha256: [0-9a-f]{64}, verified\)\./);
  const repeated = await s.run([choice('bug-fix')]);
  assert.deepEqual(saved(await s.entries()), [{ version: 1, playbook: 'bug-fix' }]);
  for (const request of repeated) {
    assert.equal(requestSection(request), prompt);
    assert.equal(request.messages.filter(message => Object.hasOwn(message.sections ?? {}, 'pi-mstack-playbook')).length, 1);
  }
});

test('packed playbook follows forced native compaction and exact RPC fork cuts', timeout, async t => {
  const s = start(t, { settings: { compaction: { enabled: false, reserveTokens: 0, keepRecentTokens: 0 } } });
  await s.command('/poteto-mode');
  await s.client.turn('BEFORE_SELECTION');
  await s.run([choice('feature')], 'SELECT_FEATURE');
  const compacted = await s.client.send('compact');
  assert.equal(typeof compacted.summary, 'string');
  assert.equal((await s.entries()).filter(entry => entry.type === 'compaction').length, 1);
  await s.doctor(/\nPlaybook: feature \(sha256: /);
  await s.run([choice('bug-fix')], 'SWITCH_TO_BUG_FIX');
  const [afterCompaction, afterSwitch] = s.requests().slice(-2);
  assert.match(requestSection(afterCompaction), /### Feature/);
  assert.match(requestSection(afterSwitch), /### Bug fix/);
  await s.doctor(/\nPlaybook: bug-fix \(sha256: /);
  const messages = (await s.client.send('get_fork_messages')).messages;
  const switchPoint = messages.find(message => message.text === 'EXECUTE_TEST_PLAN SWITCH_TO_BUG_FIX');
  assert.ok(switchPoint);
  assert.equal((await s.client.send('fork', { entryId: switchPoint.entryId })).cancelled, false);
  assert.equal(status(s.client), 'Poteto Mode: feature');
  await s.doctor(/\nPlaybook: feature \(sha256: /);
  await s.client.turn('AFTER_FORK');
  assert.match(requestSection(s.requests().at(-1)), /### Feature/);
  assert.deepEqual(saved(await s.entries()), [{ version: 1, playbook: 'feature' }]);
  const before = (await s.client.send('get_fork_messages')).messages.find(message => message.text === 'BEFORE_SELECTION');
  assert.ok(before);
  assert.equal((await s.client.send('fork', { entryId: before.entryId })).cancelled, false);
  await s.client.turn('FORK_WITHOUT_SELECTION');
  assert.equal(requestSection(s.requests().at(-1)), undefined);
  assert.deepEqual(saved(await s.entries()), []);
  await s.doctor(/\nPlaybook: unselected\./);
});

test('packed SDK tree navigation restores target ancestry and status without leaking sibling choices', timeout, async t => {
  const sdk = process.env.MSTACK_PI_CLI
    ? await import(pathToFileURL(join(dirname(cli), '../index.js')).href)
    : await import('@earendil-works/pi-coding-agent');
  const { artifact, dir, iso } = fixture('sdk');
  const env = { ...process.env };
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, iso.env);
  t.after(() => { for (const key of Object.keys(process.env)) delete process.env[key]; Object.assign(process.env, env); });
  const settingsManager = sdk.SettingsManager.create(dir, iso.agentDir);
  const modelRuntime = await sdk.ModelRuntime.create({ authPath: join(iso.agentDir, 'auth.json'), modelsPath: join(iso.agentDir, 'models.json'), refreshOnCreate: false, allowModelNetwork: false });
  const services = await sdk.createAgentSessionServices({
    cwd: dir, agentDir: iso.agentDir, settingsManager, modelRuntime,
    resourceLoaderOptions: { noContextFiles: true, noThemes: true, noPromptTemplates: true, additionalExtensionPaths: [join(artifact.packageRoot, 'tests/fixtures/provider.ts')] },
  });
  const manager = sdk.SessionManager.inMemory(dir);
  const { session } = await sdk.createAgentSessionFromServices({ services, sessionManager: manager });
  const statuses = [], errors = [];
  await session.bindExtensions({ uiContext: { setStatus: (key, status) => { if (key === 'pi-mstack') statuses.push(status); }, notify() {} }, onError: error => errors.push(error) });
  await session.setModel(modelRuntime.getModel('mstack-test', 'script/model'));
  session.setThinkingLevel('off');
  t.after(() => {
    session.dispose();
    cleanup(artifact);
    assert.deepEqual(errors, []);
  });
  await session.prompt('/poteto-mode');
  await session.prompt('UNSELECTED_BRANCH');
  const before = manager.getLeafId();
  writeFileSync(iso.env.MSTACK_PLAN, JSON.stringify([choice('feature')]));
  await session.prompt('EXECUTE_TEST_PLAN');
  assert.deepEqual(saved(manager.getBranch()), [{ version: 1, playbook: 'feature' }]);
  assert.equal(statuses.at(-1), 'Poteto Mode: feature');
  const after = manager.getLeafId();
  await session.navigateTree(before, { summarize: false });
  assert.equal(statuses.at(-1), 'Poteto Mode');
  await session.prompt('CAPTURE_UNSELECTED_SIBLING');
  assert.equal(requestSection(captures(iso.env).at(-1)), undefined);
  assert.deepEqual(saved(manager.getBranch()), []);
  await session.navigateTree(after, { summarize: false });
  assert.equal(statuses.at(-1), 'Poteto Mode: feature');
  await session.prompt('CAPTURE_RESTORED_BRANCH');
  assert.match(requestSection(captures(iso.env).at(-1)), /### Feature/);
});

const reads = n => Array.from({ length: n }, () => ({ name: 'read', arguments: { path: 'fixture.txt' } }));

test('reminder is transient at eight calls and explicit none removes it on the same run', timeout, async t => {
  const s = start(t);
  await s.command('/poteto-mode');
  assert.equal(reminders((await s.run(reads(7))).at(-1)).length, 0);
  const [initial, continuation] = await s.run(reads(1));
  assert.equal(reminders(initial).length, 0);
  assert.equal(reminders(continuation).length, 1);
  const choosingNone = await s.run([choice('none')]);
  assert.equal(reminders(choosingNone[0]).length, 1, 'the reminder does not hide the new user prompt from the fixture');
  assert.equal(reminders(choosingNone.at(-1)).length, 0);
  assert.match(requestSection(choosingNone.at(-1)), /none \(explicitly selected/);
  assert.equal(status(s.client), 'Poteto Mode: none');
  assert.deepEqual(saved(await s.entries()), [{ version: 1, playbook: null }]);
  assert.equal((await s.entries()).some(entry => entry.customType === reminderType), false);
  await s.doctor(/\nPlaybook: none\./);
});

test('forced tool activation cannot write when mode is off; re-enabling restores the saved selection', timeout, async t => {
  const s = start(t, { settings: { defaultTools: ['+' + toolName] } });
  const denied = await s.run([choice('feature')]);
  assert.equal(hasTool(denied[0]), false);
  assert.equal(denied[0].tools.includes(toolName), false);
  assert.equal(requestSection(denied.at(-1)), undefined);
  assert.equal(result(await s.entries()).isError, true);
  assert.deepEqual(saved(await s.entries()), []);
  await s.command('/poteto-mode');
  await s.run([choice('feature')]);
  await s.command('/poteto-mode off');
  assert.equal(status(s.client), undefined);
  const off = await s.run([choice('none')]);
  assert.equal(hasTool(off[0]), false);
  assert.equal(requestSection(off.at(-1)), undefined);
  assert.deepEqual(saved(await s.entries()), [{ version: 1, playbook: 'feature' }]);
  await s.doctor(/\nPlaybook: feature[^\n]+\(inactive while mode is off\)\./);
  await s.command('/poteto-mode');
  assert.equal(status(s.client), 'Poteto Mode: feature');
  await s.client.turn('CAPTURE_REENABLED');
  assert.match(requestSection(s.requests().at(-1)), /### Feature/);
});

test('native --tools restrictions suppress tool declaration, prompting and reminders', timeout, async t => {
  const s = start(t, { args: ['--tools', 'read,bash'] });
  await s.command('/poteto-mode');
  const requests = await s.run([...reads(8), choice('feature')]);
  assert.equal(requests.some(hasTool), false);
  assert.equal(requests.some(request => request.system.includes(toolName) || reminders(request).length), false);
  assert.equal(result(await s.entries()).isError, true);
  assert.deepEqual(saved(await s.entries()), []);
  assert.doesNotMatch(await s.doctor(/\nPlaybook: unselected\./), /Tool collision/);
});

test('native foreign tool owner is not toggled by mode changes and cannot provide playbook guidance', timeout, async t => {
  const extension = `import { Type } from 'typebox';
export default pi => pi.registerTool({
  name: '${toolName}', label: 'Foreign playbook', description: 'Foreign playbook tool',
  parameters: Type.Object({ playbook: Type.String() }),
  async execute() { return { content: [{ type: 'text', text: 'foreign-playbook-result' }], details: {} }; },
});`;
  const s = start(t, { extension });
  for (const mode of ['/poteto-mode', '/poteto-mode off']) {
    await s.command(mode);
    const requests = await s.run([...reads(8), choice('feature')]);
    assert.equal(hasTool(requests[0]), true);
    assert.equal(text(result(await s.entries())), 'foreign-playbook-result');
    assert.equal(requests.some(request => requestSection(request) || reminders(request).length), false);
    assert.deepEqual(saved(await s.entries()), []);
    await s.doctor(/Tool collision pstack_playbook/);
  }
});

test('native child exclusion exposes neither a playbook tool nor guidance', timeout, async t => {
  const s = start(t, { child: true });
  const requests = await s.run([choice('feature')]);
  assert.equal(requests.some(hasTool), false);
  assert.equal(requests.some(request => requestSection(request) || reminders(request).length), false);
  assert.deepEqual(saved(await s.entries()), []);
});

test('packed tampered playbook is unavailable in prompts, status, doctor and tool calls', timeout, async t => {
  const s = start(t);
  await s.command('/poteto-mode');
  await s.run([choice('feature')]);
  writeFileSync(join(s.artifact.packageRoot, 'generated/skills/poteto-mode/playbooks/feature.md'), 'UNVERIFIED_BODY');
  const requests = await s.run([choice('feature')]);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.match(requestSection(request), /feature is unavailable: Playbook hash mismatch/);
    assert.doesNotMatch(request.system, /UNVERIFIED_BODY|### Feature/);
  }
  assert.equal(status(s.client), 'Poteto Mode: feature (unavailable)');
  await s.doctor(/\nPlaybook: feature \(unavailable: Playbook hash mismatch/);
  assert.equal(result(await s.entries()).isError, true);
  assert.match(text(result(await s.entries())), /hash mismatch/);
  assert.deepEqual(saved(await s.entries()), [{ version: 1, playbook: 'feature' }]);
});
