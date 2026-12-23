import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { packed, isolated, captures, rpc } from './helpers.mjs';

const loop = resolve('node_modules/@trevonistrevon/pi-loop');

function setup(t) {
  const artifact = packed();
  const dir = join(artifact.dir, 'loops'); mkdirSync(dir);
  const iso = isolated(dir, artifact.packageRoot, { packages: [artifact.packageRoot, loop] });
  iso.args.push('--pstack-loop-stall-limit=2');
  iso.env.PI_LOOP_SCOPE = 'memory';
  iso.env.MSTACK_PLAN = join(dir, 'plan.json');
  const client = rpc({ dir, ...iso });
  t.after(async () => { await client.stop(); rmSync(artifact.dir, { recursive: true, force: true }); });
  const command = async message => {
    const start = client.records.length, before = captures(iso.env).length;
    await client.send('prompt', { message });
    assert.equal(captures(iso.env).length, before, message);
    return client.records.slice(start).filter(e => e.method === 'notify').map(e => e.message).join('\n');
  };
  const call = async (name, args) => {
    const start = client.records.length;
    writeFileSync(iso.env.MSTACK_PLAN, JSON.stringify([{ name, arguments: args }]));
    await client.turn('EXECUTE_TEST_PLAN');
    const end = client.records.slice(start).find(e => e.type === 'tool_execution_end' && e.toolName === name);
    assert.ok(end, `${name} not executed: ${client.stderr()}`);
    return end.result.content.map(block => block.text).join('\n');
  };
  const createIdle = async () => {
    const wake = client.wait(e => e.type === 'agent_settled' && client.records.some(r => r.type === 'message_end' && r.message?.customType === 'pi-loop' && r.message.details.trigger.type === 'dynamic'));
    const create = await call('LoopCreate', { trigger: 'idle', triggerType: 'idle', prompt: 'Check release readiness', maxFires: 10 });
    const id = /Loop #(\d+) created/.exec(create)?.[1];
    assert.ok(id, create);
    await wake;
    return id;
  };
  return { command, call, createIdle };
}

test('disabling inherited mode disarms existing loops even after re-enabling it', { timeout: 60000 }, async t => {
  const { command, call, createIdle } = setup(t);
  await command('/pstack default on');
  const id = await createIdle();
  const args = { id, status: 'continue', nextInterval: '1h' };
  assert.match(await call('LoopUpdate', args), /Retry LoopUpdate/);
  await command('/pstack default off');
  await command('/pstack default on');
  assert.match(await call('LoopUpdate', args), /Dynamic loop #\d+ updated/);
  assert.match(await call('LoopDelete', { id: Number(id) }), /deleted/);
  assert.match(await command('/pstack loops'), /No outstanding/);
});

test('packed idle loop requires criteria, pauses at an operator limit, and offers manual cleanup without inference', { timeout: 60000 }, async t => {
  const { command, call, createIdle } = setup(t);
  await command('/goal Check release');
  await command('/poteto-mode');
  const id = await createIdle();
  const update = { id, status: 'continue', state: 'Waiting on CI', metrics: '2 passed', nextInterval: '1h' };
  assert.match(await call('LoopUpdate', update), /Retry LoopUpdate with nonblank doneCriteria/);
  const first = await call('LoopUpdate', { ...update, doneCriteria: 'All checks green' });
  assert.doesNotMatch(first, /paused|rejected|not updated/);
  assert.doesNotMatch(await call('LoopUpdate', update), /paused|rejected|not updated/);
  const view = await command('/pstack loops');
  assert.match(view, /Check release readiness.*wakes: 1.*Waiting on CI.*2 passed.*done: All checks green.*unchanged: 1/);
  assert.match(await call('LoopUpdate', update), /paused[\s\S]*Operator stall limit/);
  assert.match(await call('LoopList', {}), new RegExp(`#${id} \\[paused\\]`));
  for (const cleanup of ['/goal --clear', '/poteto-mode off']) {
    const notice = await command(cleanup);
    assert.ok(notice.includes(`Nothing stopped. Review Loop #${id} (paused)`), notice);
    assert.match(notice, /\/loop → View loops/);
  }
  assert.match(await call('LoopList', {}), /\[paused\]/);
  assert.match(await call('LoopDelete', { id }), /deleted/);
  assert.match(await command('/pstack loops'), /No outstanding/);
});
