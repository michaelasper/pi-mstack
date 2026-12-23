import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInsights, renderInsights } from '../extensions/pstack/insights-metrics.ts';
import { parseInsightsArgs, runInsights } from '../extensions/pstack/insights.ts';
import { counts, scanTranscripts } from '../extensions/pstack/insights-store.ts';
import { suggestInsights } from '../extensions/pstack/insights-suggest.ts';
import { before, from, through, window, header, transcript, textContent, writeSession } from './fixtures/insights.mjs';

const roleHeader = 'Pass exact effective selectors to native subagent. Native preflight required. Do not retry rejected selections by omission or substitution.';
const selector = 'team/custom/model:dated:high';
const valid = `${selector} [registry-valid; outside session picker scope; native preflight required]`;
const roleTable = `<pi-mstack-role-data>\n${roleHeader}\nhow explorer: ${valid}\nhow explainer: ${valid}\narena runners: ${valid} | ${valid} [repeated samples, not multi-model diversity]\n</pi-mstack-role-data>`;
const skill = '/private/skills/how/SKILL.md';
const playbook = '/private/skills/poteto-mode/playbooks/bug-fix.md';
const worker = '/private/skills/poteto-mode/worker.md';
const secret = where => `PRIVATE_${where}_SENTINEL`;

function fixture(t) {
  const agent = mkdtempSync(join(tmpdir(), 'insights-metrics-'));
  t.after(() => rmSync(agent, { recursive: true, force: true }));
  const root = join(agent, 'sessions');
  const project = join(root, secret('PATH'));
  const parent = join(project, 'parent.jsonl');
  return { agent, root, project, parent };
}
async function analyze(root, samples = false) {
  const diagnostics = counts();
  const insights = createInsights(window, samples, diagnostics);
  for await (const session of scanTranscripts(root, diagnostics)) insights.add(session);
  return insights.finish();
}

function schedulerCall(log, id, name, args, kind, action, tone, resourceId = id) {
  log.call(id, name, args);
  log.result(id, name, { details: { kind, action, tone, id: resourceId }, content: textContent(secret('OUTPUT')) });
}

test('insights replays branches, fork copies, historical roles, compactions, and native child request shapes', async t => {
  const { root, project, parent } = fixture(t);
  const log = transcript();
  log.add('mode', 'custom', { customType: 'pi-mstack/mode', data: { version: 1, enabled: true } }, before);
  log.message('table', 'system', { sections: { 'pi-mstack-role-data': roleTable, 'pi-mstack-mode': 'on' } }, before);
  log.message('skill', 'user', { content: textContent(`<skill name="how" location="${skill}">\n${secret('SKILL')}\n</skill>\n\nPlease start`) });
  log.call('read-skill', 'read', { path: skill }); log.result('read-skill', 'read');
  log.call('read-playbook', 'read', { path: playbook.replaceAll('/', '\\') }); log.result('read-playbook', 'read');
  log.call('read-lookalike', 'read', { path: '/not-skills/poteto-mode/playbooks/feature.md' }); log.result('read-lookalike', 'read');
  log.call('read-fail', 'read', { path: playbook });
  log.result('read-fail', 'read', { isError: true, content: textContent('EACCES ' + secret('ERROR')) });
  log.call('parent-worker', 'read', { path: worker }); log.result('parent-worker', 'read');
  log.call('launch', 'subagent', { agent: 'pstack-explorer', task: secret('ARGUMENT'), model: selector });
  log.result('launch', 'subagent', { details: { runId: 'async-1' } });
  for (let i = 0; i < 2; i++) log.add(`notice-${i}`, 'custom_message', { customType: 'subagent-notify', content: secret('NOTICE'), details: { runs: [{ runId: 'async-1', status: 'failed' }] } });
  const checkpoint = log.add('compact', 'compaction', { summary: secret('SUMMARY'), fromHook: true, systemMessage: { role: 'system', sections: { 'pi-mstack-mode': 'on', 'pi-mstack-role-data': roleTable } } });
  log.call('rejected', 'subagent', { agent: 'pstack-explainer', task: 'Task', model: selector });
  const rejected = log.result('rejected', 'subagent', { isError: true, content: textContent('policy rejected ' + secret('ERROR')) });
  log.call('omitted', 'subagent', { agent: 'pstack-explainer', task: 'Task' }); log.result('omitted', 'subagent');
  log.branch(rejected);
  log.call('substitute', 'subagent', { agent: 'pstack-explainer', task: 'Task', model: 'test/sub:low' }); log.result('substitute', 'subagent');
  log.branch(checkpoint);
  log.add('off', 'custom', { customType: 'pi-mstack/mode', data: { version: 1, enabled: false } });
  log.message('remove', 'system', { sections: { 'pi-mstack-mode': null, 'pi-mstack-role-data': null } });
  log.call('read-off', 'read', { path: '/private/skills/poteto-mode/playbooks/feature.md' }); log.result('read-off', 'read');
  log.call('sibling', 'subagent', { agent: 'pstack-explainer', task: 'Task' }); log.result('sibling', 'subagent');
  log.message('blocked-table', 'system', { sections: { 'pi-mstack-role-data': `${roleHeader}\nhow explorer: ${selector} [BLOCKED, unavailable]` } });
  log.call('blocked', 'subagent', { agent: 'pstack-explorer', task: 'Task', model: selector }); log.result('blocked', 'subagent', { isError: true });
  log.branch(checkpoint);
  log.call('management', 'subagent', { action: 'list' }); log.result('management', 'subagent');
  log.call('batch', 'subagent', { tasks: [{ agent: 'reviewer', model: selector }, { agent: 'worker' }] }); log.result('batch', 'subagent', { isError: true });
  log.call('chain', 'subagent', { chain: [{ agent: 'reviewer' }, { parallel: [{ agent: 'worker', model: 'test/sub:low' }] }] }); log.result('chain', 'subagent');
  log.call('workflow', 'subagent', { workflow: secret('WORKFLOW') });
  log.add('second-compact', 'compaction', { fromHook: false, summary: secret('SUMMARY') });
  log.message('abort', 'assistant', { stopReason: 'aborted' }, through);
  log.message('future', 'assistant', { stopReason: 'aborted' }, '2026-01-03T00:00:00.001Z');
  writeSession(parent, header('parent'), log.entries);

  const fork = transcript('notice-1');
  fork.message('fork-turn', 'user', { content: 'fork work' });
  writeSession(join(project, 'ordinary-fork.jsonl'), header('fork', { parentSession: parent, timestamp: from }), [...log.entries.slice(0, log.entries.findIndex(e => e.id === 'compact')), ...fork.entries]);
  const child = transcript();
  for (let i = 0; i < 2; i++) { child.call(`worker-${i}`, 'read', { path: worker }); child.result(`worker-${i}`, 'read'); }
  child.message('child-model', 'assistant', { provider: 'team/custom', model: 'model:dated', stopReason: 'stop' });
  child.message('kickoff', 'user', { content: 'No, ' + secret('CHILD') });
  writeSession(join(project, 'parent/async-1/run-0/session.jsonl'), header('child'), child.entries);
  writeSession(join(project, 'parent/async-1/run-1/session.jsonl'), header('parallel'), child.entries.slice(-1).map(e => ({ ...e, parentId: null })));
  const forkChild = transcript('parent-worker-result');
  forkChild.call('fork-child-worker', 'read', { path: worker }); forkChild.result('fork-child-worker', 'read');
  writeSession(join(project, 'parent/forks/async-2/fork.jsonl'), header('fork-child', { parentSession: parent, timestamp: from }), [...log.entries.slice(0, log.entries.findIndex(e => e.id === 'launch-call')), ...forkChild.entries]);
  const stale = transcript(null, before); stale.message('stale', 'user', { content: 'old activity' });
  writeSession(join(project, 'stale.jsonl'), header('stale'), stale.entries);

  const report = await analyze(root);
  assert.deepEqual(report.sessions, { parents: 2, children: 3, modeOn: 2, modeUnknown: 0, modeOnWithPlaybook: 1 });
  assert.deepEqual({ ...report.skills }, { how: 1 });
  assert.deepEqual({ ...report.skillExpansions }, { how: 1 });
  assert.deepEqual({ ...report.playbooks }, { 'bug-fix': 1, feature: 1 });
  assert.equal(report.neverOpened.length, 20);
  assert.ok(report.neverOpened.includes('hillclimb'));
  assert.deepEqual(report.workerReads, { total: 3, zero: 1, one: 1, repeated: 1 });
  assert.deepEqual(report.launchRequests, { single: 6, batch: 2, workflow: 1 });
  assert.deepEqual(report.launchOutcomes, { accepted: 5, failed: 3, unresolved: 1 });
  assert.deepEqual({ ...report.launchesByAgent }, { 'pstack-explorer': 2, 'pstack-explainer': 4, reviewer: 2, worker: 2 });
  assert.deepEqual({ ...report.launchesByRequestedModel }, { [selector]: 4, omitted: 4, 'test/sub:low': 2 });
  assert.deepEqual({ ...report.observedChildModels }, { 'team/custom/model:dated': 1 });
  assert.deepEqual({ ...report.linkedChildModels }, { 'team/custom/model:dated': 1 });
  assert.equal(report.laterChildFailures, 1);
  assert.equal(report.retryByOmissionOrSub, 2, 'same-branch retries only');
  assert.deepEqual(report.adherence, { exact: 2, omitted: 1, mismatch: 1, blocked: 1, unknown: 5 });
  assert.deepEqual(report.genericSelectors, { omitted: 2, member: 1, notMember: 1, unknown: 0 });
  assert.deepEqual({ ...report.roleEvidence }, { 'table observed': 9, absent: 1 });
  assert.equal(report.compactions, 2);
  assert.equal(report.aborts, 1);
  assert.equal(report.corrections, 0);
  assert.ok(report.diagnostics['deduplicated fork entries'] > 15);
  const markdown = renderInsights(report);
  assert.match(markdown, /50\.0% \(1\/2\)/);
  assert.doesNotMatch(markdown, /PRIVATE_.*_SENTINEL|parent\.jsonl|async-1|\/projects\/private/);
});

test('insights excludes artifact copies before deduplication and requires mode evidence, not path mentions', async t => {
  const { root, project, parent } = fixture(t);
  const prompt = transcript();
  prompt.message('review', 'user', { content: 'Review /private/skills/poteto-mode/SKILL.md' });
  writeSession(parent, header('parent'), prompt.entries);
  const child = join(project, 'z-parent/run-id/run-0/session.jsonl');
  writeSession(child, header('child'), prompt.entries);
  for (const id of ['child', 'other']) {
    writeSession(join(project, `subagent-artifacts/run-id_${id}_transcript.jsonl`), header(id), prompt.entries);
  }
  const legacy = transcript();
  legacy.add('on', 'custom', { customType: 'pstack-poteto-mode', data: { on: true } }, before);
  legacy.call('read', 'read', { path: playbook }); legacy.result('read', 'read');
  writeSession(join(project, 'z-parent.jsonl'), header('legacy'), legacy.entries);
  const off = transcript();
  off.add('invalid', 'custom', { customType: 'pstack-poteto-mode', data: { on: 'true' } });
  off.add('off', 'custom', { customType: 'pstack-poteto-mode', data: { on: false } });
  writeSession(join(project, 'off.jsonl'), header('off'), off.entries);
  const report = await analyze(root);
  assert.deepEqual(report.sessions, { parents: 3, children: 1, modeOn: 1, modeUnknown: 1, modeOnWithPlaybook: 1 });
  assert.equal(report.diagnostics['duplicate session IDs'], undefined);
});

test('malformed messages and tool arguments do not stop the report or hide later evidence', async t => {
  const { root, parent } = fixture(t);
  const log = transcript();
  log.add('missing', 'message');
  log.message('string', 'assistant', { content: 'sleep 60' });
  log.call('args', 'bash', 'sleep 60');
  log.call('null', 'bash', { command: null }); log.result('null', 'bash');
  log.message('bad', 'assistant', { content: [null, false, { type: 'toolCall', arguments: [] }] });
  log.message('valid', 'user', { content: 'Actually, keep going.' });
  log.call('after', 'read', { path: skill }); log.result('after', 'read');
  writeSession(parent, header('parent'), log.entries);
  const report = await analyze(root);
  assert.equal(report.skills.how, 1);
  assert.equal(report.corrections, 1);
  assert.equal(report.sleepPolls, 0);
  assert.equal(report.diagnostics['unsupported tool calls'], 2);
  assert.equal(report.diagnostics['invalid messages'], 1);
  assert.equal(report.diagnostics['invalid bash commands'], 1);
});

test('successful bash cat and sed operands count as bundled reads, not mentions or edits', async t => {
  const { root, parent, project } = fixture(t);
  const log = transcript();
  log.add('on', 'custom', { customType: 'pi-mstack/mode', data: { version: 1, enabled: true } });
  const commands = [
    `cat -n -- '${skill}' "${playbook}" && /usr/bin/sed -n '1,40p' '/with spaces${playbook}'`,
    `sed -n -e '2p' ${skill} | head`, `echo cat ${skill}; printf 'sed -n 1p ${playbook}'`,
    `cat <<EOF\ncat ${skill}\nEOF\n# sed -n p ${playbook}`, `echo hello > ${skill}`,
    `sed -i 's/a/b/' ${playbook}`, `sed 's|${skill}|x|' other`, `cat "$ROOT${playbook}"`,
    `cat ${playbook}`,
  ];
  for (const [i, command] of commands.entries()) {
    log.call(`cmd-${i}`, 'bash', { command }); log.result(`cmd-${i}`, 'bash', { isError: i === commands.length - 1 });
  }
  writeSession(parent, header('parent'), log.entries);
  const child = transcript();
  child.call('worker', 'bash', { command: `cat ${worker}` }); child.result('worker', 'bash');
  writeSession(join(project, 'parent/run-id/run-0/session.jsonl'), header('child'), child.entries);
  const report = await analyze(root);
  assert.deepEqual({ ...report.skills }, { how: 2 });
  assert.deepEqual({ ...report.playbooks }, { 'bug-fix': 2 });
  assert.equal(report.sessions.modeOnWithPlaybook, 1);
  assert.equal(report.workerReads.one, 1);
});

test('sleep indicators exclude short standalone delays and count each qualifying bash call once', async t => {
  const { root, parent } = fixture(t);
  const log = transcript();
  const commands = ['sleep 2', 'kubectl port-forward svc/dev 8080 & sleep 3; curl localhost:8080', 'sleep 29.9',
    'echo sleep 90', 'printf "sleep 30"', '# sleep 60', 'cat <<EOF\nsleep 30\nEOF', 'sleep 30',
    'sleep .5m && sleep 60', 'while check; do sleep 2; done', 'for i in 1 2; do /bin/sleep 1; done'];
  for (const [i, command] of commands.entries()) {
    log.call(`cmd-${i}`, 'bash', { command }); log.result(`cmd-${i}`, 'bash');
  }
  writeSession(parent, header('parent'), log.entries);
  assert.equal((await analyze(root)).sleepPolls, 4);
});

test('workflow requests prefer recorded launches, then literal requests, without evaluating scripts', async t => {
  const { root, parent } = fixture(t);
  const log = transcript();
  log.message('table', 'system', { sections: { 'pi-mstack-role-data': roleTable } });
  const inline = (id, script) => log.message(`${id}-call`, 'assistant', { content: [
    ...textContent('```js workflow\n' + script + '\n```'),
    { type: 'toolCall', name: 'subagent', id, arguments: { workflow: true } },
  ] });
  const script = `await runs.run('one', { agent: 'pstack-explorer', model: '${selector}', task: 'PRIVATE_TASK' });`;
  inline('recorded', script);
  const observed = { version: 1, toolName: 'subagent_launch', toolCallId: 'recorded/1', agent: 'poteto-agent',
    role: 'bug-fix', roleSource: 'explicit-kickoff', requestedModel: 'test/wrong:low', resolvedSelectors: [selector],
    status: 'mismatched', reason: 'model-differs' };
  log.result('recorded', 'subagent', { details: { 'pi-mstack/role-usage': [observed, null] }, nestedCalls: { complete: true, calls: [
    { id: 'recorded/1', name: 'subagent_launch', status: 'ok', arguments: { agent: observed.agent, model: observed.requestedModel } },
    { id: 'recorded/2', name: 'subagent_launch', status: 'ok', arguments: { agent: 'pstack-explorer', model: selector } },
    { id: 'recorded/3', name: 'subagent_launch', status: 'error', arguments: { agent: 'ignored' } },
  ] } });
  log.add('copy', 'custom', { customType: 'pi-mstack/role-launch', data: observed });
  inline('static', `${script}\n// runs.run('fake', {agent: 'ignored'})\nreturn runs.all([{key: 'two', agent: 'pstack-explainer', model: 'test/wrong:low'}, {key: 'dynamic', agent: 'unknown', model: choose()}]);`);
  log.result('static', 'subagent');
  log.call('options', 'subagent', { options: { script: "return runs.run('x', {agent: 'poteto-agent', task: `pstack-role: how explainer\\nPRIVATE_TASK`});" } });
  log.result('options', 'subagent');
  inline('broken', 'runs.run('); log.result('broken', 'subagent', { isError: true });
  log.call('validate', 'subagent', { action: 'validate', workflow: true }); log.result('validate', 'subagent');
  writeSession(parent, header('parent'), log.entries);
  const report = await analyze(root);
  assert.deepEqual(report.launchRequests, { single: 0, batch: 0, workflow: 4 });
  assert.deepEqual(report.launchOutcomes, { accepted: 3, failed: 1, unresolved: 0 });
  assert.deepEqual({ ...report.launchesByRequestedModel }, { [selector]: 2, 'test/wrong:low': 2, omitted: 1 });
  assert.deepEqual(report.adherence, { exact: 2, mismatch: 2, omitted: 1, blocked: 0, unknown: 0 });
  assert.equal(report.workflowLiteralRequests, 3);
  assert.equal(report.diagnostics['workflows without child evidence'], 1);
  assert.doesNotMatch(renderInsights(report), /PRIVATE_TASK|ignored|choose\(/);
});

test('insights counts split launches once, applies model defaults, and excludes validation and management', async t => {
  const { root, parent } = fixture(t);
  const log = transcript();
  log.message('table', 'system', { sections: { 'pi-mstack-role-data': roleTable } });
  const first = { agent: 'pstack-explorer', task: 'one' }, second = { agent: 'pstack-explainer', task: 'two', model: 'test/wrong:low' };
  const script = `return runs.all(${JSON.stringify([first, second])});`;
  const launch = (id, name, args, result = {}) => {
    log.call(id, name, args);
    log.result(id, name, result);
  };
  launch('agents', 'subagent_agents', { agent: first.agent });
  launch('resume', 'subagent_resume', { id: 'old-run', message: 'more' });
  launch('validate', 'subagent_workflow', { script, validate: true });
  launch('batch', 'subagent', { tasks: [first, second], model: selector }, { nestedCalls: { complete: true, calls: [
    { id: 'batch/1', name: 'subagent_launch', status: 'ok', arguments: first },
  ] } });
  launch('chain', 'subagent', { options: { chain: [first, { parallel: [second] }] }, model: selector });
  launch('source', 'subagent_workflow', { script, options: { model: selector } });
  launch('named', 'subagent_workflow', { name: 'review', options: { model: selector } }, { nestedCalls: { complete: true, calls: [
    { id: 'named/1', name: 'subagent_launch', status: 'ok', arguments: first },
  ] } });
  for (const [id, args] of [['inline', { options: { model: selector } }], ['file', { file: './workflow.js' }]]) {
    log.message(`${id}-call`, 'assistant', { content: [
      ...textContent('```js workflow\n' + script + '\n```'), { type: 'toolCall', name: 'subagent_workflow', id, arguments: args },
    ] });
    log.result(id, 'subagent_workflow', { isError: id === 'file' });
  }
  writeSession(parent, header('parent'), log.entries);
  const report = await analyze(root);
  assert.deepEqual(report.launchRequests, { single: 0, batch: 2, workflow: 4 });
  assert.deepEqual(report.launchOutcomes, { accepted: 5, failed: 1, unresolved: 0 });
  assert.equal(report.tools.subagent_workflow.calls, 5);
  assert.deepEqual({ ...report.launchesByRequestedModel }, { [selector]: 5, 'test/wrong:low': 4 });
  assert.deepEqual(report.adherence, { exact: 5, mismatch: 4, omitted: 0, blocked: 0, unknown: 0 });
  assert.equal(report.workflowLiteralRequests, 4);
  assert.equal(report.diagnostics['workflows without child evidence'], 1);
  assert.equal(report.diagnostics['unsupported subagent requests'], undefined);
});

test('insights normalizes shell failures, matches results on ancestry, and counts observed scheduler operations', async t => {
  const { root, parent } = fixture(t);
  const log = transcript();
  const origin = log.message('begin', 'user', { content: 'start' });
  log.call('key-1', '__proto__', { a: [{ b: 2, a: 1 }], z: 3 });
  log.result('key-1', '__proto__', { nestedCalls: { complete: false, calls: [{ name: 'bash', arguments: { command: secret('NESTED') } }] } });
  log.call('key-2', '__proto__', { z: 3, a: [{ a: 1, b: 2 }] }); log.result('key-2', '__proto__');
  log.call('key-3', '__proto__', { z: 3, a: [{ a: 1, b: 2 }, 8] }); log.result('key-3', '__proto__');
  log.message('user-turn', 'user', { content: 'Next' });
  log.call('key-4', '__proto__', { z: 3, a: [{ a: 1, b: 2 }, 8] }); log.result('key-4', '__proto__');
  log.add('compaction', 'compaction', { summary: 'Earlier tool calls' });
  log.call('key-5', '__proto__', { z: 3, a: [{ a: 1, b: 2 }, 8] }); log.result('key-5', '__proto__');
  const commands = ['printf fail; sleep 2', 'while :; do sleep .5; done', 'echo sleep 5', 'printf "sleep 4"', '# sleep 8', 'cat ./sleep', 'cat <<EOF\nsleep 5\nEOF'];
  for (const [i, command] of commands.entries()) {
    log.call(`bash-${i}`, 'bash', { command });
    log.result(`bash-${i}`, 'bash', { isError: i < 2, content: textContent(`${secret('OUTPUT')}\n\n${i === 0 ? 'Command timed out after 1 seconds' : 'Command exited with code 3'}`) });
  }
  schedulerCall(log, 'loop', 'LoopCreate', {}, 'loop', 'create', 'success', 'L');
  schedulerCall(log, 'pause', 'LoopDelete', { id: 'L' }, 'loop', 'pause', 'warning');
  schedulerCall(log, 'complete', 'LoopUpdate', { status: 'completed', id: 'L' }, 'loop', 'update', 'success');
  schedulerCall(log, 'completion-without-wake', 'LoopUpdate', { status: 'completed', id: 'L5' }, 'loop', 'update', 'success');
  schedulerCall(log, 'delete', 'LoopDelete', { id: 'L' }, 'loop', 'delete', 'success');
  schedulerCall(log, 'tombstone', 'LoopDelete', { id: 'L' }, 'loop', 'delete', 'warning');
  schedulerCall(log, 'logical-error', 'LoopDelete', {}, 'loop', 'delete', 'error');
  schedulerCall(log, 'monitor', 'MonitorCreate', { command: 'sleep 5' }, 'monitor', 'create', 'success', 'M');
  schedulerCall(log, 'stop', 'MonitorStop', { monitorId: 'M2' }, 'monitor', 'stop', 'success');
  const wake = (id, loopId, recurring, source, time, content = secret('WAKE')) => log.add(id, 'custom_message', {
    customType: 'pi-loop', content, details: { loopId, recurring, timestamp: time, trigger: { type: 'event', source, filter: '{"monitorId":"M"}' } },
  });
  wake('one-shot-after-explicit-completion', 'L', false, 'idle', 1);
  wake('recurring', 'L2', true, 'idle', 2);
  wake('expired', 'L3', false, 'idle', 3, '[pi-loop] Loop #L3 expired and was removed.');
  wake('done', 'wake-M', false, 'monitor:done', 4);
  wake('duplicate-done', 'wake-M', false, 'monitor:done', 4);
  wake('one-shot-without-update', 'L4', false, 'idle', 5);
  log.call('dangling', 'read', { path: secret('ARGUMENT') });
  log.branch(origin);
  log.result('dangling', 'read');
  writeSession(parent, header('parent'), log.entries);
  const report = await analyze(root);
  assert.deepEqual(report.loops, { created: 1, completedObserved: 3, deletedOrStopped: 1, failed: 1, wakes: 3 });
  assert.deepEqual(report.monitors, { created: 1, completedObserved: 1, deletedOrStopped: 1, failed: 0, wakes: 1 });
  assert.deepEqual(report.tools.LoopDelete, { calls: 4, results: 4, errors: 1, retries: 1, unmatched: 0 });
  assert.equal(report.tools.other.retries, 1);
  assert.equal(Object.getPrototypeOf(report.tools), null);
  assert.deepEqual(report.tools.read, { calls: 1, results: 0, errors: 0, retries: 0, unmatched: 2 });
  assert.deepEqual({ ...report.errorCategories }, { 'command timeout': 1, 'nonzero exit': 1, other: 1 });
  assert.equal(report.bashTimeouts, 1);
  assert.equal(report.sleepPolls, 1);
  assert.equal(report.diagnostics['nested tool records'], 1);
  assert.equal(report.diagnostics['incomplete nested tool metadata'], 1);
  assert.equal(report.diagnostics['calls without terminal results'], 1);
  assert.equal(report.diagnostics['unmatched tool results'], 1);
  assert.doesNotMatch(renderInsights(report), /PRIVATE_.*_SENTINEL/);
});

test('insights correction samples are opt-in, capped, escaped, masked, and omit edited text', async t => {
  const { root, parent } = fixture(t);
  const log = transcript();
  const user = (id, content) => log.message(id, 'user', { content });
  user('not', 'not a correction');
  user('stopwatch', 'stopwatch');
  user('long', 'Stop ' + '😀'.repeat(156));
  user('edited', 'No, ' + secret('EDITED'));
  log.add('edit', 'context_edit', { targetId: 'edited', replacement: null });
  user('mask', [{ type: 'image', data: secret('IMAGE') }, ...textContent('Actually, use <hello> [link](https://example.test) password=MASK_THIS\nnot that.')]);
  user('unicode', 'Don’t ' + '😀'.repeat(153));
  user('apostrophe', "Don't \u202Edo that");
  user('stop', 'stop\nnow');
  user('no', 'No, ' + secret('SAMPLE'));
  user('cap', 'Actually, ' + secret('BEYOND_CAP'));
  writeSession(parent, header(secret('SESSION')), log.entries);
  const report = await analyze(root);
  assert.equal(report.corrections, 7);
  assert.doesNotMatch(renderInsights(report), /Correction samples|PRIVATE_|MASK_THIS|example\.test/);
  const samples = await analyze(root, true);
  assert.equal(samples.correctionSamples.length, 5);
  assert.equal([...samples.correctionSamples[1]].length, 120);
  const markdown = renderInsights(samples);
  const unescaped = markdown.replaceAll('\\_', '_');
  assert.match(unescaped, /PRIVATE_SAMPLE_SENTINEL/);
  assert.ok(markdown.includes('&lt;hello&gt; \\[link\\]\\(https://example.test\\) \\[redacted\\]'));
  assert.doesNotMatch(unescaped, /MASK_THIS|PRIVATE_(BEYOND_CAP|IMAGE|EDITED|SESSION)_SENTINEL|\u202e/);
});

test('insights command validates exact flags, stays off the registry and network, and refuses unsafe destinations', async t => {
  const { agent, parent } = fixture(t);
  for (const args of ['--days', '--days 0', '--days -1', '--days +1', '--days 1.5', '--days 3651', '--days 1 --days 2', '--samples --samples', '--suggest --suggest', '--days=1', 'extra']) {
    assert.equal(parseInsightsArgs(args), undefined, args);
  }
  assert.deepEqual(parseInsightsArgs(' --samples\t--days 3650 --suggest'), { days: 3650, samples: true, suggest: true });
  assert.deepEqual(parseInsightsArgs(''), { days: 30, samples: false, suggest: false });
  const log = transcript(); log.message('u', 'user', { content: 'new activity' });
  writeSession(parent, header('parent'), log.entries);
  const source = readFileSync(parent);
  const config = join(agent, 'pstack/models.json');
  mkdirSync(join(agent, 'pstack'), { mode: 0o700 });
  writeFileSync(config, 'Invalid configuration stays untouched');
  const outside = join(agent, 'outside'); mkdirSync(outside);
  const destination = join(agent, 'pstack/insights');
  const forbidden = () => { assert.fail('offline command accessed model, auth, tool or network surface'); };
  const ctx = new Proxy({}, { get: forbidden });
  const fetch = t.mock.method(globalThis, 'fetch', forbidden);
  const connect = t.mock.method(Socket.prototype, 'connect', forbidden);
  const notes = [], notify = (...args) => notes.push(args);
  const run = args => runInsights(args, ctx, agent, notify, () => Date.parse(through));
  await run('--bad');
  assert.match(notes.pop()[0], /Usage:/);
  assert.ok(!existsSync(destination));
  symlinkSync(outside, destination);
  await run('--days 1');
  assert.deepEqual(notes.pop(), ['Insights could not safely write the private report. Session data was not changed.', true]);
  assert.deepEqual(readdirSync(outside), []);
  rmSync(destination);
  await run('--days 1'); await run('');
  assert.equal(readdirSync(destination).length, 2);
  assert.equal(statSync(destination).mode & 0o777, 0o700);
  for (const file of readdirSync(destination)) assert.equal(statSync(join(destination, file)).mode & 0o777, 0o600);
  assert.ok(notes.every(([message]) => message.includes('1 sessions')));
  assert.deepEqual(readFileSync(parent), source);
  assert.equal(readFileSync(config, 'utf8'), 'Invalid configuration stays untouched');
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(connect.mock.callCount(), 0);
});

test('insights suggestions leave the local report usable on SDK, auth, model response and timeout failures', async t => {
  const { agent } = fixture(t);
  const config = join(agent, 'models.json');
  const model = { provider: 'test', id: 'exact', reasoning: false };
  const metrics = { parentSessions: 1 };
  let requests = 0;
  const ctx = {
    hasUI: true, isIdle: () => true, scopedModels: [], model, thinkingLevel: 'off',
    modelRegistry: { getAvailable: () => [model], streamSimple: () => { requests++; throw Error(secret('AUTH')); } },
    ui: { confirm: async () => true },
  };
  const approve = (options = ctx, timeout) => suggestInsights(options, config, metrics, timeout);
  assert.match((await approve({ ...ctx, hasUI: false })).status, /confirmation UI/);
  assert.match((await approve({ ...ctx, modelRegistry: {} })).status, /does not support/);
  assert.match((await approve({ ...ctx, modelRegistry: { ...ctx.modelRegistry, getAvailable: () => [model, model] } })).status, /ambiguous/);
  writeFileSync(config, JSON.stringify({ version: 'pi-mstack/1', roles: { 'judgment and prose': 'test/exact:high' } }));
  assert.match((await approve()).status, /blocked/);
  assert.equal(requests, 0);
  writeFileSync(config, JSON.stringify({ version: 'pi-mstack/1', roles: { 'judgment and prose': 'test/exact:off' } }));
  const failed = await approve();
  assert.match(failed.status, /failed/);
  assert.doesNotMatch(failed.status, /PRIVATE_/);
  const malformed = { ...ctx, modelRegistry: { ...ctx.modelRegistry, streamSimple: () => ({ result: async () => ({ stopReason: 'stop', content: textContent('["<html>"]') }) }) } };
  assert.match((await approve(malformed)).status, /plain-text rule format/);
  const controller = new AbortController();
  const hung = { ...ctx, modelRegistry: { ...ctx.modelRegistry, streamSimple: () => ({ result: () => { queueMicrotask(() => controller.abort()); return new Promise(() => {}); } }) } };
  assert.match((await approve(hung, () => controller.signal)).status, /timed out/);
  assert.equal(requests, 1, 'failed auth is neither retried nor substituted');
});
