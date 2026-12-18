import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { packed, isolated, captures, rpc } from './helpers.mjs';

const keep = !!process.env.MSTACK_KEEP_TEST_ARTIFACTS;
const tool = 'pstack_ask';

function start(t, flags = []) {
  const artifact = packed();
  const dir = join(artifact.dir, 'case'); mkdirSync(dir);
  const iso = isolated(dir, artifact.packageRoot, {});
  iso.env.MSTACK_PLAN = join(dir, 'planned-calls.json');
  iso.args.push(...flags);
  const client = rpc({ dir, ...iso });
  t.after(async () => {
    try { await client.stop(); } finally { if (!keep) rmSync(artifact.dir, { recursive: true, force: true }); }
  });
  return { client, iso };
}

const results = async client => (await client.send('get_entries')).entries.filter(e => e.message?.role === 'toolResult' && e.message.toolName === tool);

test('packed ask tool is absent without the flag', { timeout: 30000 }, async t => {
  const { client, iso } = start(t);
  writeFileSync(iso.env.MSTACK_PLAN, JSON.stringify([{ name: tool, arguments: { questions: [] } }]));
  await client.turn('EXECUTE_TEST_PLAN');
  assert.equal(captures(iso.env)[0].providerTools.some(entry => entry.name === tool), false);
  assert.doesNotMatch(captures(iso.env)[0].system, /pstack_ask/);
  assert.equal((await results(client)).at(-1)?.message.isError, true);
});

test('packed --pstack-ask exposes the tool and relays an operator answer', { timeout: 30000 }, async t => {
  const { client, iso } = start(t, ['--pstack-ask']);
  writeFileSync(iso.env.MSTACK_PLAN, JSON.stringify([{ name: tool, arguments: { questions: [{ id: 'db', question: 'Which database?', options: ['pg', 'sqlite'], recommended: 0 }] } }]));
  const asked = client.wait(v => v.type === 'extension_ui_request' && v.method === 'select');
  const settled = client.wait(v => v.type === 'agent_settled');
  await client.send('prompt', { message: 'EXECUTE_TEST_PLAN' });
  const request = await asked;
  assert.deepEqual(request.options, ['pg (recommended)', 'sqlite', 'Type my own answer']);
  client.respond(request.id, { value: 'sqlite' });
  await settled;
  assert.equal(captures(iso.env)[0].providerTools.some(entry => entry.name === tool), true);
  const result = (await results(client)).at(-1).message;
  assert.notEqual(result.isError, true);
  assert.equal(result.content.map(block => block.text).join(''), 'db: sqlite');
});
