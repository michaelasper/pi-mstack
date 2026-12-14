import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { packed, isolated, captures, rpc } from './helpers.mjs';

const sub = resolve('node_modules/pi-subagents');
const loop = resolve('node_modules/@trevonistrevon/pi-loop');
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const sessionHashes = agent => Object.fromEntries(readdirSync(join(agent, 'sessions'), { recursive: true })
  .filter(path => path.endsWith('.jsonl')).sort().map(path => [path, hash(join(agent, 'sessions', path))]));

function start(t, native = false) {
  const artifact = packed();
  const dir = join(artifact.dir, 'insights'); mkdirSync(dir);
  const provider = join(artifact.packageRoot, 'tests/fixtures/provider.ts');
  const iso = isolated(dir, artifact.packageRoot, native ? {
    packages: [artifact.packageRoot, sub, loop], subagents: { defaultExtensions: [provider], orcaProgressTabs: { enabled: false } },
  } : {});
  iso.env.PI_SUBAGENTS_TEMP_ROOT = join(dir, 'native-state');
  iso.env.PI_LOOP_SCOPE = 'memory';
  iso.env.MSTACK_PLAN = join(dir, 'plan.json');
  iso.env.MSTACK_CHILD_PLAN = join(dir, 'child-plan.json');
  iso.env.MSTACK_INSIGHTS_RULES = join(dir, 'rules.json');
  const pstack = join(iso.agentDir, 'pstack');
  mkdirSync(pstack, { mode: 0o700 });
  const config = join(pstack, 'models.json');
  const projectRules = join(dir, 'AGENTS.md');
  writeFileSync(projectRules, 'Existing project rules.\n');
  const setRole = selector => writeFileSync(config, JSON.stringify({ version: 'pi-mstack/1', roles: { 'judgment and prose': selector } }));
  setRole('mstack-test/other:off');
  const client = rpc({ dir, ...iso });
  const reportDir = join(pstack, 'insights');
  const files = () => existsSync(reportDir) ? readdirSync(reportDir).filter(path => path.endsWith('.md')).map(path => join(reportDir, path)) : [];
  async function result(command) {
    const before = new Set(files());
    assert.equal((await client.send('prompt', { message: command, streamingBehavior: 'followUp' })).disposition, 'handled');
    const paths = files().filter(path => !before.has(path));
    assert.equal(paths.length, 1);
    assert.equal(statSync(paths[0]).mode & 0o777, 0o600);
    return readFileSync(paths[0], 'utf8');
  }
  t.after(async () => {
    await client.stop();
    if (process.env.MSTACK_KEEP_TEST_ARTIFACTS) {
      writeFileSync(join(dir, 'evidence.json'), JSON.stringify({ events: client.records, requests: captures(iso.env) }, null, 2));
      process.stdout.write(`Insights native evidence ${dir}\n`);
    } else rmSync(artifact.dir, { recursive: true, force: true });
  });
  return { iso, client, config, projectRules, setRole, result, files, packageRoot: artifact.packageRoot };
}

test('packed insights scans real parent and async child transcripts, bash timeout and monitor completion without provider calls', { timeout: 60000 }, async t => {
  const { iso, client, config, result, packageRoot } = start(t, true);
  assert.equal((await client.send('prompt', { message: '/poteto-mode' })).disposition, 'handled');
  await client.turn('Check native capabilities');
  if (captures(iso.env).at(-1).tools.includes('subagents_enable')) {
    writeFileSync(iso.env.MSTACK_PLAN, JSON.stringify([{ name: 'subagents_enable', arguments: {} }]));
    await client.turn('EXECUTE_TEST_PLAN enable');
  }
  assert.ok(captures(iso.env).at(-1).tools.includes('subagent'));
  writeFileSync(iso.env.MSTACK_CHILD_PLAN, JSON.stringify([
    { name: 'read', arguments: { path: join(packageRoot, 'generated/skills/poteto-mode/worker.md') } },
  ]));
  writeFileSync(iso.env.MSTACK_PLAN, JSON.stringify([
    { name: 'subagent', arguments: { agent: 'comment-sicko', task: 'EXECUTE_CHILD_PLAN NATIVE_CHILD', model: 'mstack-test/script/model:off', async: true,
      options: { timeoutMs: 15000, acceptance: { level: 'none', reason: 'scripted native transcript contract' } } } },
    { name: 'MonitorCreate', arguments: { command: 'sleep 0.3; printf PRIVATE_MONITOR_BODY', onDone: 'PRIVATE_MONITOR_WAKE' } },
    { name: 'bash', arguments: { command: `sed -n '1p' "${join(packageRoot, 'generated/skills/poteto-mode/playbooks/bug-fix.md')}"` } },
    { name: 'bash', arguments: { command: 'printf PRIVATE_BASH_BODY; sleep 5', timeout: 1 } },
  ]));
  const wake = type => client.records.find(e => e.type === 'message_end' && e.message?.customType === type);
  const settled = client.wait(e => e.type === 'agent_settled' && wake('pi-loop') && wake('subagent-notify'), 40000);
  await client.turn('EXECUTE_TEST_PLAN native insights');
  await settled;
  assert.equal(wake('pi-loop').message.details.trigger.source, 'monitor:done');
  const runId = wake('subagent-notify').message.details.runs[0].runId;
  assert.equal(wake('subagent-notify').message.details.runs[0].status, 'completed');
  const hashes = sessionHashes(iso.agentDir);
  assert.ok(Object.keys(hashes).some(path => path.includes(`/${runId}/run-0/session.jsonl`)), Object.keys(hashes).join('\n'));
  assert.ok(client.records.some(e => e.type === 'tool_execution_end' && e.toolName === 'bash' && e.isError && /PRIVATE_BASH_BODY.*Command timed out/s.test(e.result.content[0].text)));
  const requests = captures(iso.env);
  const configHash = hash(config), settingsHash = hash(join(iso.agentDir, 'settings.json'));
  assert.match(requests.find(c => c.pid === client.child.pid).system, /<pi-mstack-role-data>[\s\S]*how explorer:/);
  const markdown = await result('/pstack insights --days 7');
  assert.match(markdown, /Parent sessions: 1; child sessions: 1/);
  assert.match(markdown, /Mode-on parent sessions: 1/);
  assert.match(markdown, /Mode-on parents with an observed playbook read while enabled: 100\.0% \(1\/1\)/);
  assert.match(markdown, /Child worker\.md reads — total: 1; zero: 0; one: 1/);
  assert.match(markdown, /Requested child selectors\n\n- `mstack-test\/script\/model:off`: 1/);
  assert.match(markdown, /Child models linked to an accepted run\n\n- `mstack-test\/script\/model`: 1/);
  assert.match(markdown, /Generic agent selectors .*member: 1/);
  assert.match(markdown, /Monitors — created: 1; completedObserved: 1; deletedOrStopped: 0; failed: 0; wakes: 1/);
  assert.match(markdown, /Bash timeouts: 1; bash calls with a sleep in a loop or a wait of at least 30 seconds: 0/);
  assert.doesNotMatch(markdown, /PRIVATE_|NATIVE_CHILD/);
  assert.deepEqual(captures(iso.env), requests);
  assert.deepEqual(sessionHashes(iso.agentDir), hashes);
  assert.equal(hash(config), configHash);
  assert.equal(hash(join(iso.agentDir, 'settings.json')), settingsHash);
});

test('packed insights requires two RPC confirmations, sends only numeric aggregates, and refuses busy suggestions', { timeout: 35000 }, async t => {
  const { iso, client, config, projectRules, setRole, result, files } = start(t);
  writeFileSync(iso.env.MSTACK_INSIGHTS_RULES, JSON.stringify(['Record timeouts before retrying.']));
  await client.turn('Actually, PRIVATE_CORRECTION_DO_NOT_SEND');
  const rulesHash = hash(projectRules), configHash = hash(config), sessions = sessionHashes(iso.agentDir);
  const promptsBefore = captures(iso.env).length;
  const dialog = () => client.wait(e => e.type === 'extension_ui_request' && e.method === 'confirm');
  let first = dialog();
  let command = result('/pstack insights --samples --suggest');
  const approval = await first;
  assert.match(approval.message, /mstack-test\/other:off.*leave this machine/);
  client.respond(approval.id, { confirmed: false });
  const declined = await command;
  assert.match(declined, /aggregate sharing was declined/);
  assert.equal(captures(iso.env).length, promptsBefore);

  first = dialog(); command = result('/pstack insights --samples --suggest');
  const firstAnswer = await first, second = dialog();
  client.respond(firstAnswer.id, { confirmed: true });
  const secondAnswer = await second;
  assert.match(secondAnswer.message, /Record timeouts/);
  client.respond(secondAnswer.id, { confirmed: true });
  const approved = await command;
  assert.match(approved, /Record timeouts before retrying/);
  assert.match(approved.replaceAll('\\_', '_'), /PRIVATE_CORRECTION_DO_NOT_SEND/);
  const request = captures(iso.env).at(-1);
  assert.equal(captures(iso.env).length, promptsBefore + 1);
  assert.equal(request.model, 'other');
  assert.equal(request.reasoning, undefined);
  assert.deepEqual(request.providerTools, []);
  assert.doesNotMatch(JSON.stringify(request), /PRIVATE_CORRECTION|pstack-role-data|pstack-mode|AGENTS\.md was not changed|mstack-test\/script\/model/);
  const aggregate = JSON.parse(request.messages.find(m => m.role === 'user').content);
  assert.equal(aggregate.corrections, 1);
  assert.ok(Object.values(aggregate).every(Number.isInteger));
  assert.deepEqual(sessionHashes(iso.agentDir), sessions);
  assert.equal(hash(config), configHash);
  assert.equal(hash(projectRules), rulesHash);

  first = dialog(); command = result('/pstack insights --suggest');
  const share = await first, proposal = dialog();
  client.respond(share.id, { confirmed: true });
  client.respond((await proposal).id, { confirmed: false });
  assert.match(await command, /proposed rules were declined/);
  assert.equal(captures(iso.env).length, promptsBefore + 2);
  setRole('mstack-test/not-available:off');
  assert.match(await result('/pstack insights --suggest'), /role is blocked/);
  assert.equal(captures(iso.env).length, promptsBefore + 2);

  await client.send('prompt', { message: '/test-provider-hold' });
  const held = client.wait(e => e.method === 'notify' && e.message === 'Test provider held');
  const settled = client.wait(e => e.type === 'agent_settled');
  await client.send('prompt', { message: 'Hold a real provider request' });
  await held;
  try {
    const count = files().length, ui = client.records.length;
    assert.equal((await client.send('prompt', { message: '/pstack insights --suggest', streamingBehavior: 'followUp' })).disposition, 'handled');
    assert.equal(files().length, count);
    assert.ok(client.records.slice(ui).some(e => e.method === 'notify' && /suggestions refused while the agent is busy/i.test(e.message)));
    assert.ok(!client.records.slice(ui).some(e => e.method === 'confirm'));
    assert.match(await result('/pstack insights'), /Parent sessions: 1/);
    assert.equal(captures(iso.env).length, promptsBefore + 3);
  } finally {
    await client.send('prompt', { message: '/test-provider-release', streamingBehavior: 'followUp' });
    await settled;
  }
});
