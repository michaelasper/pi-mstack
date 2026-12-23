import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { parseConfig } from '../extensions/pstack/config.ts';
import { checkLaunchModel, extractLaunchItems, formatRoleUsageSummary, injectRestatedRoleTable, registerRoleUsage, resolveLaunchRole, roleLaunchType, roleTableRestatedType, roleUsageKey, summarizeBranchRoleUsage } from '../extensions/pstack/role-usage.ts';

const parent = { provider: 'provider', id: 'script/model', reasoning: true };
const other = { provider: 'provider', id: 'other', reasoning: true };
const colon = { provider: 'openrouter', id: 'anthropic/claude-opus-5.5:batch', reasoning: true };
const withSuffix = { provider: 'provider', id: 'model:high', reasoning: true };
const url = { provider: 'https://example.test/v1', id: 'script/model', reasoning: true };
const slash = { provider: 'team/custom', id: 'script/model', reasoning: true };
const ctx = { model: parent, thinkingLevel: 'medium', scopedModels: [], modelRegistry: { getAvailable: () => [parent, other, colon, withSuffix, url, slash] } };
const state = (roles = {}) => ({ kind: 'valid', config: parseConfig({ version: 'pi-mstack/1', roles }) });
const check = (role, model, config = state(), context = ctx) => checkLaunchModel('subagent', 'call', { agent: 'poteto-agent', role, model }, config, context);

test('role launch matching compares exact combined model IDs and thinking suffixes', () => {
  for (const [expected, requested, status, reason] of [
    ['provider/script/model:medium', 'provider/script/model:medium', 'matched'],
    ['provider/script/model:medium', 'provider/script/model:high', 'mismatched', 'model-differs'],
    ['provider/script/model:medium', 'provider/script/model', 'mismatched', 'model-differs'],
    ['provider/script/model', 'provider/script/model', 'matched'],
    ['provider/script/model', 'provider/script/model:high', 'mismatched', 'model-differs'],
    ['openrouter/anthropic/claude-opus-5.5:batch:high', 'openrouter/anthropic/claude-opus-5.5:batch:high', 'matched'],
    ['provider/model:high:off', 'provider/model:high:off', 'matched'],
    ['https://example.test/v1/script/model:off', 'https://example.test/v1/script/model:off', 'matched'],
    ['team/custom/script/model:off', 'team/custom/script/model:off', 'matched'],
    ['provider/script/model:off', 'script/model:off', 'mismatched', 'model-differs'],
    ['provider/other:off', 'other:off', 'mismatched', 'bare-or-invalid'],
    ['provider/other:off', 'provider/other :off', 'mismatched', 'bare-or-invalid'],
  ]) {
    const result = check('bug-fix', requested, state({ 'bug-fix': expected }));
    assert.deepEqual(result.record.resolvedSelectors, [expected]);
    assert.equal(result.record.status, status, requested);
    assert.equal(result.record.reason, reason, requested);
    if (status === 'matched') assert.equal(result.notice, undefined);
    else assert.match(result.notice, /^\[pstack role check\] role "bug-fix" requested [^\n]+\.$/);
  }
  const unusual = check('bug-fix', 'bad\n' + '🟨'.repeat(300));
  assert.ok(Buffer.byteLength(unusual.notice) <= 512);
  assert.ok(Buffer.byteLength(unusual.record.requestedModel) <= 512);
  assert.doesNotMatch(unusual.notice, /[\n\r\ufffd]/);
});

test('inherited selectors must be explicit, and unavailable roles are unknown', () => {
  for (const alias of ['inherit-parent', 'auto']) {
    const config = state({ 'bug-fix': alias });
    const exact = check('bug-fix', 'provider/script/model:medium', config);
    assert.equal(exact.record.status, 'matched');
    assert.deepEqual(exact.record.resolvedSelectors, ['provider/script/model:medium']);
    assert.equal(check('bug-fix', 'provider/script/model:high', config).record.reason, 'model-differs');
    for (const model of [undefined, '', ' ', 'null', 'inherit', 'inherit-parent', 'auto']) {
      const { record, notice } = check('bug-fix', model, config);
      assert.equal(record.status, 'mismatched');
      assert.equal(record.reason, model?.startsWith('inherit') || model === 'auto' ? 'unresolved-inherit' : 'omitted-model');
      assert.ok(notice);
    }
    const blocked = check('bug-fix', undefined, config, { ...ctx, model: undefined });
    assert.equal(blocked.record.status, 'unknown');
    assert.equal(blocked.record.reason, 'role-blocked');
    assert.equal(blocked.notice, undefined);
  }
  const invalid = check('bug-fix', undefined, { kind: 'invalid', diagnostic: 'broken config' });
  assert.equal(invalid.record.status, 'unknown');
  assert.equal(invalid.record.reason, 'config-invalid');
  assert.equal(invalid.notice, undefined);
});

test('panels match an unblocked member or one explicitly numbered seat', () => {
  for (const role of ['arena runners', 'arena cross-judge pool', 'interrogate reviewers']) {
    const config = state({ [role]: ['absent/model:off', 'provider/other:high', 'inherit-parent'] });
    const member = check(role, 'provider/script/model:medium', config);
    assert.equal(member.record.status, 'matched');
    assert.deepEqual(member.record.resolvedSelectors, ['provider/other:high', 'provider/script/model:medium']);
    assert.equal(check(role, 'absent/model:off', config).record.reason, 'model-differs');
    const seat = check(role + '#2', 'provider/other:high', config);
    assert.equal(seat.record.status, 'matched');
    assert.equal(seat.record.seat, 2);
    assert.deepEqual(seat.record.resolvedSelectors, ['provider/other:high']);
    assert.equal(check(role + '#2', 'provider/script/model:medium', config).record.status, 'mismatched');
    const blocked = check(role + '#1', 'provider/other:high', config);
    assert.equal(blocked.record.status, 'unknown');
    assert.equal(blocked.record.reason, 'role-blocked');
    assert.equal(blocked.notice, undefined);
    for (const suffix of ['#0', '#4', '#02', '#2.5', '#2#3']) {
      const bad = check(role + suffix, 'provider/other:high', config);
      assert.equal(bad.record.roleSource, 'explicit-unknown');
      assert.match(bad.notice, /unknown pstack-role/);
    }
  }
  const repeated = state({ 'arena runners': ['inherit-parent', 'inherit-parent'] });
  const same = check('arena runners', 'provider/script/model:medium', repeated);
  assert.equal(same.record.status, 'matched');
  assert.deepEqual(same.record.resolvedSelectors, ['provider/script/model:medium', 'provider/script/model:medium']);
  assert.equal(check('arena runners', 'provider/script/model:high', repeated).record.status, 'mismatched');
  const blocked = check('arena runners', 'provider/other:high', state({ 'arena runners': ['absent/model:off'] }));
  assert.equal(blocked.record.status, 'unknown');
  assert.equal(blocked.record.reason, 'role-blocked');
  assert.equal(blocked.notice, undefined);
  assert.equal(check('bug-fix#1', 'provider/script/model:medium').record.roleSource, 'explicit-unknown');
});

test('launch role attribution prefers explicit tags, then structural evidence, never prose', () => {
  const task = 'Read /pstack/worker.md\r\n  pstack-role: bug-fix \r\nRead `playbooks/feature.md`';
  assert.deepEqual(resolveLaunchRole({ task, role: 'perf-issue', agent: 'pstack-explorer' }), { role: 'perf-issue', roleSource: 'explicit-param' });
  assert.deepEqual(resolveLaunchRole({ task, agent: 'pstack-explorer' }), { role: 'bug-fix', roleSource: 'explicit-kickoff' });
  assert.deepEqual(resolveLaunchRole({ task: 'pstack-role: arena runners#2' }), { role: 'arena runners', seat: 2, roleSource: 'explicit-kickoff' });
  assert.deepEqual(resolveLaunchRole({ task: 'Read /pstack/playbooks/feature.md', agent: 'pstack-explorer' }), { role: 'how explorer', roleSource: 'inferred-agent' });
  assert.deepEqual(resolveLaunchRole({ agent: 'pstack-explainer' }), { role: 'how explainer', roleSource: 'inferred-agent' });
  for (const [task, role] of [
    ['`playbooks/feature.md` and `playbooks/refactoring.md`', 'feature, refactoring'],
    ['/pstack/playbooks/bug-fix.md', 'bug-fix'], ['/pstack/playbooks/perf-issue.md', 'perf-issue'],
    ['Read playbooks/hillclimb.md.', 'hillclimb'], ['Read skills/swarm/SKILL.md', 'swarm workers'],
    ['Read skills/interrogate/SKILL.md', 'interrogate reviewers'],
  ]) assert.deepEqual(resolveLaunchRole({ task }), { role, roleSource: 'inferred-kickoff' });
  assert.deepEqual(resolveLaunchRole({ task: 'Read skills/arena/SKILL.md. Produce candidate 1 only; do not cross-judge other candidates.' }), { role: null, roleSource: 'unknown' });
  assert.deepEqual(resolveLaunchRole({ task: 'Read skills/arena/SKILL.md to cross-judge' }), { role: null, roleSource: 'unknown' });
  for (const task of ['Read playbooks/bug-fix.md and playbooks/feature.md', 'A bug-fix hillclimb', 'playbooks/bug-fix.md.backup']) {
    assert.deepEqual(resolveLaunchRole({ task, agent: 'poteto-agent' }), { role: null, roleSource: 'unknown' });
  }
  const typo = checkLaunchModel('subagent', 'call', { task: 'pstack-role: bugfix', agent: 'pstack-explorer' }, state(), ctx);
  assert.equal(typo.record.status, 'unknown');
  assert.equal(typo.record.declaredRole, 'bugfix');
  assert.match(typo.notice, /unknown pstack-role "bugfix"/);
});

test('launch extraction ignores management and walks structured tasks and parallel chain steps', () => {
  const first = { agent: 'pstack-explorer', task: 'one' }, second = { agent: 'pstack-explainer', task: 'two' };
  for (const action of ['list', 'status', 'stop', 'guide']) assert.deepEqual(extractLaunchItems('subagent', { ...first, action }), []);
  assert.deepEqual(extractLaunchItems('subagent', { ...first, action: 'null', workflow: 'false' }), [{ ...first, action: 'null', workflow: 'false' }]);
  assert.deepEqual(extractLaunchItems('subagent', { workflow: 'pstack.ground', args: first }), []);
  assert.deepEqual(extractLaunchItems('subagent', { options: { script: 'return {};' } }), []);
  assert.deepEqual(extractLaunchItems('subagent', { tasks: [first, second] }), [first, second]);
  assert.deepEqual(extractLaunchItems('subagent', { chain: [first, { parallel: [second, first] }] }), [first, second, first]);
  assert.deepEqual(extractLaunchItems('subagent', { options: { chain: [first, { parallel: [second, first] }] } }), [first, second, first]);
  assert.deepEqual(extractLaunchItems('subagent', { options: { tasks: [first, second] } }), [first, second]);
  for (const name of ['subagent_agents', 'subagent_status', 'subagent_resume', 'subagent_workflow']) {
    assert.deepEqual(extractLaunchItems(name, first), []);
  }
  assert.deepEqual(extractLaunchItems('subagent_launch', first), [first]);
  assert.deepEqual(extractLaunchItems('subagent_launch', { ...first, resume: 'run' }), []);
});

test('branch reduction counts only completed results and reports unsupported records', () => {
  const session = SessionManager.inMemory();
  const append = value => session.appendMessage({ role: 'toolResult', toolName: 'subagent', toolCallId: 'call', content: [], isError: false, timestamp: Date.now(), details: { [roleUsageKey]: value } });
  const matched = check('bug-fix', 'provider/script/model:medium').record;
  const mismatch = check('bug-fix', 'provider/script/model:high').record;
  const unknown = check(undefined, undefined).record;
  append([matched]);
  const ancestor = session.getLeafId();
  session.appendCustomEntry(roleLaunchType, mismatch);
  append([mismatch, unknown, { ...matched, version: 2 }, { ...matched, extra: true }]);
  append('bad');
  session.appendCustomEntry(roleLaunchType, { version: 2 });
  const summary = summarizeBranchRoleUsage(session.getBranch());
  assert.deepEqual(summary, { total: 3, matched: 1, mismatched: 1, unknown: 1, unsupported: 4, byRole: [
    { role: 'bug-fix', matched: 1, mismatched: 1, unknown: 0 }, { role: '(unknown)', matched: 0, mismatched: 0, unknown: 1 },
  ] });
  assert.match(formatRoleUsageSummary(summary), /3 launches; 1 matched, 1 mismatched, 1 unknown\. 4 unsupported records\./);
  session.branch(ancestor);
  append([check('feature, refactoring', 'provider/script/model:high').record]);
  const sibling = summarizeBranchRoleUsage(session.getBranch());
  assert.equal(sibling.total, 2);
  assert.equal(sibling.unsupported, 0);
  assert.deepEqual(sibling.byRole.map(row => row.role), ['feature, refactoring', 'bug-fix']);
});

test('role usage hooks strip explicit params, preserve structured results, and clear abandoned observations', () => {
  const handlers = new Map(), custom = [];
  registerRoleUsage({ on: (name, run) => handlers.set(name, run), appendEntry: (...entry) => custom.push(entry) }, '/nonexistent/pstack/models.json');
  const call = handlers.get('tool_call'), result = handlers.get('tool_result');
  const event = { toolName: 'subagent', toolCallId: 'call', input: { role: 'bug-fix', agent: 'poteto-agent', model: 'provider/other:high' } };
  const output = { ...event, content: [{ type: 'text', text: 'native' }], structuredContent: { accepted: true }, details: { native: 'data' } };
  assert.equal(call(event, ctx), undefined);
  assert.equal('role' in event.input, false);
  const annotated = result(output);
  assert.equal(annotated.details.native, 'data');
  assert.equal(annotated.structuredContent, output.structuredContent);
  assert.equal(annotated.content[0], output.content[0]);
  assert.deepEqual(custom, [[roleLaunchType, annotated.details[roleUsageKey][0]]]);
  assert.equal(result(output), undefined, 'drained once');
  for (const lifecycle of ['session_start', 'session_tree', 'agent_end', 'session_shutdown']) {
    call({ ...event, input: { ...event.input, role: 'bug-fix' } }, ctx);
    handlers.get(lifecycle)();
    assert.equal(result(output), undefined, lifecycle);
  }
});

test('registerRoleUsage applies parent model defaults once per task or chain item without rewriting native models', () => {
  const handlers = new Map();
  registerRoleUsage({ on: (name, run) => handlers.set(name, run), appendEntry: () => {} }, '/nonexistent/pstack/models.json');
  const call = handlers.get('tool_call'), result = handlers.get('tool_result');
  for (const batch of ['tasks', 'chain']) {
    const first = { agent: 'pstack-explorer', task: 'one' }, second = { agent: 'pstack-explainer', task: 'two', model: 'provider/other:high' };
    const input = { model: 'provider/script/model:medium', ...(batch === 'tasks' ? { tasks: [first, second] } : { options: { chain: [first, { parallel: [second] }] } }) };
    const parent = { toolName: 'subagent', toolCallId: batch, input, content: [] };
    const nested = { toolName: 'subagent_launch', toolCallId: batch + '/1', parentToolCallId: batch, input: { ...first, model: input.model } };
    call(parent, ctx);
    call(nested, ctx);
    result({ ...nested, isError: false });
    const records = result(parent).details[roleUsageKey];
    assert.deepEqual(records.map(r => [r.requestedModel, r.status]), [[input.model, 'matched'], [second.model, 'mismatched']]);
    assert.equal('model' in first, false);
  }
});

test('registerRoleUsage only commits workflow launches with a successful child tool_result', () => {
  const handlers = new Map(), custom = [];
  registerRoleUsage({ on: (name, run) => handlers.set(name, run), appendEntry: (...entry) => custom.push(entry) }, '/nonexistent/pstack/models.json');
  const call = handlers.get('tool_call'), result = handlers.get('tool_result');
  const workflow = { toolName: 'subagent_workflow', toolCallId: 'workflow', input: { file: './workflow.js' } };
  const child = (id, model) => ({ toolName: 'subagent_launch', toolCallId: id, parentToolCallId: workflow.toolCallId, input: { role: 'bug-fix', agent: 'poteto-agent', model } });
  const approved = child('workflow/1', 'provider/other:high');
  const blocked = child('workflow/2', 'provider/other:low');
  const failed = child('workflow/3', 'provider/other:off');
  call(workflow, ctx);
  for (const event of [approved, blocked, failed]) {
    assert.equal(call(event, ctx), undefined);
    assert.equal('role' in event.input, false);
  }
  // A later tool_call handler can block a launch; Pi then skips its tool_result.
  assert.equal(result({ ...approved, isError: false }), undefined);
  assert.equal(result({ ...failed, isError: true }), undefined);
  assert.deepEqual(custom, [], 'child results are not persisted separately');
  const annotated = result({ ...workflow, content: [{ type: 'text', text: 'native' }], isError: true });
  const records = annotated.details[roleUsageKey];
  assert.deepEqual(records.map(record => [record.toolCallId, record.status]), [['workflow/1', 'mismatched']]);
  assert.deepEqual(annotated.content.map(block => block.text), [
    'native', '[pstack role check] role "bug-fix" requested provider/other:high, expected provider/script/model:medium (model-differs).',
  ]);
  assert.deepEqual(custom, [[roleLaunchType, records[0]]]);
});

test('registerRoleUsage discards unconfirmed workflow launches on parent result and lifecycle clear', () => {
  const handlers = new Map();
  registerRoleUsage({ on: (name, run) => handlers.set(name, run), appendEntry: () => assert.fail('unexpected mismatch entry') }, '/nonexistent/pstack/models.json');
  const call = handlers.get('tool_call'), result = handlers.get('tool_result');
  const workflow = { toolName: 'subagent', toolCallId: 'workflow', input: { workflow: './workflow.js' }, content: [] };
  for (const drain of ['tool_result', 'session_start', 'session_tree', 'agent_end', 'session_shutdown']) {
    const child = { toolName: 'subagent_launch', toolCallId: 'workflow/1', parentToolCallId: 'workflow', input: { role: 'bug-fix', agent: 'poteto-agent' } };
    call(workflow, ctx);
    call(child, ctx);
    assert.equal(handlers.get(drain)(workflow), undefined, drain);
    call(workflow, ctx);
    result({ ...child, isError: false });
    assert.equal(result(workflow), undefined, `late child result after ${drain}`);
  }
});

test('compaction restatement is transient, ordered, deduplicated and recomputed', () => {
  const user = { role: 'user', content: 'current task', timestamp: 0 };
  const earlier = { role: 'compactionSummary', summary: 'earlier', tokensBefore: 1000, timestamp: 0 };
  const latest = { role: 'compactionSummary', summary: 'latest', tokensBefore: 1000, timestamp: 1 };
  assert.equal(injectRestatedRoleTable([user], () => assert.fail('must not load the table')), undefined);
  const first = injectRestatedRoleTable([earlier, latest, user], () => 'provider/old:off');
  const second = injectRestatedRoleTable(first, () => 'provider/new:high');
  assert.deepEqual(second.slice(0, 2), [earlier, latest]);
  assert.equal(second[2].customType, roleTableRestatedType);
  assert.equal(second[2].display, false);
  assert.equal(second[2].content, 'Restated pstack role table after compaction.\nprovider/new:high');
  assert.deepEqual(second.slice(3), [user]);
});
