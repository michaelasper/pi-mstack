import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { cli } from '../scripts/pi-cli.mjs';
import { packed, isolated, captures, rpc } from './helpers.mjs';

const host = resolve(dirname(cli), '../..');
const piVersion = JSON.parse(readFileSync(join(host, 'package.json'), 'utf8')).version;
const sub = process.env.MSTACK_PI_CLI ? resolve(host, '../../pi-subagents') : resolve('node_modules/pi-subagents');
const roleUsageKey = 'pi-mstack/role-usage';
const roleLaunchType = 'pi-mstack/role-launch';
const restatedType = 'pi-mstack/role-table-restated';
const restated = 'Restated pstack role table after compaction.';
const notice = '[pstack role check]';
const scriptModel = 'mstack-test/script/model:off';
const otherModel = 'mstack-test/other:off';
const noAcceptance = { level: 'none', reason: 'Local scripted launch fixture' };
const command = (client, message) => client.send('prompt', { message });

function fixture(t, { overflow = false, workflow = false } = {}) {
  const artifact = packed();
  symlinkSync(dirname(sub), join(artifact.packageRoot, 'node_modules'), 'dir');
  const dir = join(artifact.dir, 'role-usage'); mkdirSync(dir);
  const provider = join(artifact.packageRoot, 'tests/fixtures/provider.ts');
  const childExtensions = [provider, join(artifact.packageRoot, 'extensions/pstack/index.ts')];
  const agentOverrides = workflow ? Object.fromEntries(['pstack-explorer', 'pstack-explainer'].map(name => [name, { subagentOnlyExtensions: childExtensions }])) : {};
  const controls = join(dir, 'role-usage-controls.ts');
  writeFileSync(controls, `export default pi => {
    pi.registerCommand('test-role-tree', { handler: async (args, ctx) => { await ctx.navigateTree(args, { summarize: false }); } });
    pi.on('session_before_compact', event => ({ compaction: { summary: event.reason === 'overflow' ? 'EXECUTE_TEST_PLAN retry after overflow' : 'Role usage fixture summary', firstKeptEntryId: event.preparation.firstKeptEntryId, tokensBefore: event.preparation.tokensBefore } }));
    pi.on('tool_result', event => {
      if (event.toolName === 'subagent' && event.input.agent && !event.isError) {
        if (event.details?.['${roleUsageKey}']) throw Error('Role usage fixture must run before the audit hook');
        return { structuredContent: { fixture: 'native result' } };
      }
    });
  };`);
  const iso = isolated(dir, artifact.packageRoot, {
    packages: [artifact.packageRoot, sub], defaultProjectTrust: 'always',
    compaction: { enabled: overflow, keepRecentTokens: 1 },
    subagents: { defaultExtensions: [provider], agentOverrides, orcaProgressTabs: { enabled: false } },
  });
  // Explicit extension order lets the fixture supply structuredContent before pstack annotates the native result.
  iso.args.unshift('-e', controls);
  iso.args.push('--approve');
  iso.env.MSTACK_PLAN = join(dir, 'plan.json');
  iso.env.PI_SUBAGENTS_TEMP_ROOT = join(dir, 'native-state');
  iso.env.PI_SUBAGENTS_PI_CODING_AGENT_PACKAGE_ROOT = host;
  if (overflow) {
    iso.env.MSTACK_FAIL_ONCE = join(dir, 'overflow-once');
    iso.env.MSTACK_FAIL_ONCE_ERROR = 'prompt is too long: 300000 tokens > 200000 maximum';
    writeFileSync(iso.env.MSTACK_FAIL_ONCE, 'seed first');
  }
  const configPath = join(iso.agentDir, 'pstack/models.json');
  mkdirSync(dirname(configPath));
  const config = roles => writeFileSync(configPath, JSON.stringify({ version: 'pi-mstack/1', roles }));
  config({ 'bug-fix': otherModel, 'how explorer': scriptModel, 'how explainer': otherModel });
  const client = rpc({ dir, ...iso });
  const entries = async () => (await client.send('get_entries')).entries;
  const requests = () => captures(iso.env);
  t.after(async () => {
    try {
      if (process.env.MSTACK_KEEP_TEST_ARTIFACTS) {
        writeFileSync(join(dir, 'evidence.json'), JSON.stringify({ piVersion, records: client.records, requests: requests(), stderr: client.stderr() }, null, 2));
        process.stdout.write(`Role usage evidence ${dir}\n`);
      }
    } finally {
      await client.stop();
      if (!process.env.MSTACK_KEEP_TEST_ARTIFACTS) rmSync(artifact.dir, { recursive: true, force: true });
    }
  });
  const plan = (name, args) => writeFileSync(iso.env.MSTACK_PLAN, JSON.stringify([{ name, arguments: args }]));
  const call = async (name, args) => {
    plan(name, args);
    const start = client.records.length;
    await client.turn('EXECUTE_TEST_PLAN observe launch');
    const event = client.records.slice(start).find(e => e.type === 'tool_execution_end' && e.toolName === name);
    assert.ok(event, client.stderr());
    return event;
  };
  const inspect = async () => {
    await client.turn('Inspect the native launch tools');
    const request = requests().at(-1);
    for (const name of ['subagent', 'subagent_agents', 'subagent_workflow']) {
      assert.ok(request.tools.includes(name), `${name} active on first turn: ${client.stderr()}`);
      assert.ok(request.providerTools.some(tool => tool.name === name), `${name} declared on first turn`);
    }
  };
  const summary = async (route = '/pstack roles --usage') => {
    const count = requests().length, before = await entries(), start = client.records.length;
    await command(client, route);
    assert.equal(requests().length, count, 'diagnostics do not request inference');
    assert.deepEqual(await entries(), before, 'diagnostics do not change the session');
    const report = client.records.slice(start).find(e => e.method === 'notify');
    assert.ok(report, client.stderr());
    return report.message;
  };
  return { ...iso, dir, client, entries, requests, config, call, inspect, summary };
}

const text = event => event.result.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
const custom = entries => entries.filter(e => e.type === 'custom' && e.customType === roleLaunchType).map(e => e.data);
const observations = event => event.result.details?.[roleUsageKey];
const launch = (role, model) => ({ agent: 'poteto-agent', async: false, timeoutMs: 15000, options: { acceptance: noAcceptance }, task: `Read worker.md first.\n${role ? `pstack-role: ${role}\n` : ''}NATIVE_CHILD`, ...(model === undefined ? {} : { model }) });

function assertRestatement(request, expected) {
  const messages = request.messages.map(m => JSON.stringify(m));
  const summary = messages.findIndex(m => m.includes('was compacted into the following summary'));
  assert.ok(summary >= 0, 'compaction summary reached the provider');
  assert.match(messages[summary + 1], new RegExp(restated.replace('.', '\\.')));
  assert.ok(messages[summary + 1].includes(expected), 'restatement uses the current configuration');
  assert.equal(messages.filter(m => m.includes(restated)).length, 1);
}

test(`packed Pi ${piVersion} checks launches without blocking and reports durable branch usage`, { timeout: 90000 }, async t => {
  const f = fixture(t);
  await f.inspect();
  assert.match(f.requests()[0].system, /pstack-role: <exact role name>/);
  const sessionPath = (await f.client.send('get_state')).sessionFile;
  const anchor = (await f.entries()).find(e => e.message?.role === 'user');

  const mismatch = await f.call('subagent', launch('bug-fix', 'mstack-test/script/model:high'));
  assert.equal(mismatch.isError, false, JSON.stringify(mismatch));
  assert.equal(mismatch.result.details.mode, 'single');
  assert.deepEqual(mismatch.result.structuredContent, { fixture: 'native result' });
  assert.match(text(mismatch), /\[pstack role check\] role "bug-fix" requested mstack-test\/script\/model:high, expected mstack-test\/other:off \(model-differs\)\./);
  assert.equal(mismatch.result.content.filter(block => block.text?.includes(notice)).length, 1);
  const [observed] = observations(mismatch);
  assert.deepEqual(observed, { version: 1, role: 'bug-fix', roleSource: 'explicit-kickoff', toolName: 'subagent', toolCallId: mismatch.toolCallId, agent: 'poteto-agent', requestedModel: 'mstack-test/script/model:high', resolvedSelectors: [otherModel], status: 'mismatched', reason: 'model-differs' });
  assert.deepEqual(custom(await f.entries()), [observed]);
  const providerResult = f.requests().at(-1).messages.find(m => m.role === 'toolResult' && m.toolCallId === mismatch.toolCallId);
  assert.ok(JSON.stringify(providerResult).includes(notice), 'the model receives the notice');
  const branchCut = (await f.entries()).find(e => e.message?.role === 'user' && JSON.stringify(e.message.content).includes('observe launch'));

  const omitted = await f.call('subagent', launch('bug-fix'));
  assert.equal(omitted.isError, false, JSON.stringify(omitted));
  assert.equal(observations(omitted)[0].reason, 'omitted-model');
  assert.match(text(omitted), /requested \(omitted\)/);
  const beforeMatches = custom(await f.entries());
  for (const [role, model, status] of [['bug-fix', otherModel, 'matched'], ['feature, refactoring', scriptModel, 'matched'], [undefined, scriptModel, 'unknown']]) {
    const event = await f.call('subagent', launch(role, model));
    assert.equal(event.isError, false, JSON.stringify(event));
    assert.ok(!text(event).includes(notice));
    assert.deepEqual(event.result.structuredContent, { fixture: 'native result' });
    assert.equal(observations(event)[0].status, status);
  }
  const management = await f.call('subagent_agents', { agent: 'poteto-agent' });
  assert.equal(management.isError, false, JSON.stringify(management));
  assert.equal(observations(management), undefined);
  assert.ok(!text(management).includes(notice));
  assert.deepEqual(custom(await f.entries()), beforeMatches);

  const children = f.requests().filter(request => request.system?.includes('<active_agent name="poteto-agent"/>'));
  assert.equal(children.length, 5);
  for (const request of children) {
    assert.doesNotMatch(request.system, /<pi-mstack-role-data>/);
    assert.ok(!JSON.stringify(request.messages).includes(restated));
  }
  const summary = /5 launches; 2 matched, 2 mismatched, 1 unknown\./;
  assert.match(await f.summary('/pstack doctor'), summary);
  assert.match(await f.summary(), /bug-fix: 1 matched, 2 mismatched, 0 unknown\./);
  assert.match(await f.summary('/pstack roles --typo'), /^Usage: \/pstack roles --usage$/);
  assert.ok(f.requests().every(request => !JSON.stringify(request.messages).includes(restated)));
  await f.client.send('compact');
  f.config({ 'bug-fix': scriptModel });
  await f.client.turn('Continue after manual compaction');
  assertRestatement(f.requests().at(-1), 'bug-fix: ' + scriptModel);
  assert.ok(!(await f.entries()).some(e => e.customType === restatedType));
  assert.match(await f.summary(), summary, 'stored observations are not recomputed under changed roles');

  await f.client.send('new_session');
  await f.client.send('switch_session', { sessionPath });
  assert.match(await f.summary(), summary);
  assert.equal((await f.client.send('fork', { entryId: branchCut.id })).cancelled, false);
  assert.match(await f.summary(), /0 launches;/);
  await f.client.send('switch_session', { sessionPath });
  await command(f.client, '/test-role-tree ' + anchor.id);
  assert.match(await f.summary(), /0 launches;/);
});

test(`packed Pi ${piVersion} folds workflow child observations into the parent result`, { timeout: 60000 }, async t => {
  const f = fixture(t, { workflow: true });
  await f.inspect();
  writeFileSync(join(f.dir, 'role-workflow.js'), `const explorer = await runs.run('explore', ${JSON.stringify({ agent: 'pstack-explorer', task: 'NATIVE_CHILD', acceptance: noAcceptance })});
if (!explorer.ok) return explorer;
return runs.run('explain', ${JSON.stringify({ agent: 'pstack-explainer', model: scriptModel, task: 'NATIVE_CHILD', acceptance: noAcceptance })});`);
  const event = await f.call('subagent_workflow', { file: './role-workflow.js', async: false, options: { model: scriptModel, timeoutMs: 30000 } });
  assert.equal(event.isError, false, JSON.stringify(event));
  assert.match(text(event), /\[pstack role check\] role "how explainer" requested mstack-test\/script\/model:off, expected mstack-test\/other:off/);
  assert.deepEqual(observations(event).map(r => [r.toolName, r.role, r.status]), [
    ['subagent_launch', 'how explorer', 'matched'], ['subagent_launch', 'how explainer', 'mismatched'],
  ]);
  assert.deepEqual(custom(await f.entries()), [observations(event)[1]]);
  assert.match(await f.summary(), /2 launches; 1 matched, 1 mismatched, 0 unknown\./);
  const notice = await f.summary('/pstack insights');
  const path = /Private report: ([^\n]+)/.exec(notice)?.[1];
  assert.ok(path, notice);
  const report = readFileSync(path, 'utf8');
  assert.match(report, /Parent sessions: 1; child sessions: 2/);
  assert.match(report, /Launch requests .*workflow: 1/);
  assert.match(report, /Requested child selectors\n\n- `mstack-test\/script\/model:off`: 2/);
  assert.match(report, /Observed role adherence .*exact: 1; omitted: 0; mismatch: 1; blocked: 0; unknown: 0/);
  const children = f.requests().filter(request => request.pid !== f.client.child.pid);
  assert.equal(children.length, 2);
  for (const request of children) {
    assert.doesNotMatch(request.system, /<pi-mstack-role-data>/);
    assert.ok(!JSON.stringify(request.messages).includes(restated));
  }
});

test(`packed Pi ${piVersion} restates roles on overflow retry without persisting the restatement`, { timeout: 60000 }, async t => {
  const f = fixture(t, { overflow: true });
  await f.inspect();
  rmSync(f.env.MSTACK_FAIL_ONCE);
  writeFileSync(f.env.MSTACK_PLAN, '[]');
  await f.client.turn('EXECUTE_TEST_PLAN overflow and recover');
  assert.ok(f.client.records.some(e => e.type === 'compaction_end' && e.willRetry), f.client.stderr());
  assertRestatement(f.requests().at(-1), 'bug-fix: ' + otherModel);
  const entries = await f.entries();
  assert.ok(entries.some(e => e.type === 'compaction'));
  assert.ok(!entries.some(e => e.customType === restatedType));
});