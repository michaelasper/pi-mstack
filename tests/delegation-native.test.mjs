import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { validateToolArguments } from '@earendil-works/pi-ai';
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import { packed, isolated, captures, rpc } from './helpers.mjs';

const sub = resolve('node_modules/pi-subagents');
const keep = !!process.env.MSTACK_KEEP_TEST_ARTIFACTS;

function extractTaskExample(packageRoot) {
  const adapter = readFileSync(join(packageRoot, 'generated/docs/harness/pi.md'), 'utf8');
  const taskMatch = adapter.match(/### Task\n\n([\s\S]*?)\n### AskQuestion/);
  assert.ok(taskMatch, '### Task section present');
  const fences = [...taskMatch[1].matchAll(/Canonical `subagent` call example:\n\n```json\n([\s\S]*?)\n```/g)];
  assert.equal(fences.length, 1, 'exactly one canonical subagent example');
  return JSON.parse(fences[0][1]);
}

async function waitRun(dir, runId, timeout = 30000) {
  const path = join(dir, 'native-state/async-subagent-runs', runId, 'status.json');
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (existsSync(path)) {
      const status = JSON.parse(readFileSync(path, 'utf8'));
      if (!['pending', 'running'].includes(status.state)) return status;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error(`Async run ${runId} did not finish`);
}

function acceptanceFence(changedFiles, commandsRun = []) {
  return (
    '```acceptance-report\n' +
    JSON.stringify({
      criteriaSatisfied: [{ id: 'criterion-1', status: 'satisfied', evidence: 'Scripted child report.' }],
      changedFiles,
      testsAddedOrUpdated: [],
      commandsRun,
      validationOutput: commandsRun.length ? ['Scripted command output.'] : [],
      residualRisks: ['Synthetic fixture evidence only.'],
      reviewFindings: ['no blockers'],
      manualNotes: 'Scripted delegation test.',
    }) +
    '\n```\n'
  );
}

test('packed RPC /pstack doctor reports unresolved tools, missing extensions, malformed metadata, and refreshes without stale cache', { timeout: 60000 }, async t => {
  const artifact = packed();
  t.after(() => { if (!keep) rmSync(artifact.dir, { recursive: true, force: true }); });
  const fixturePath = join(artifact.packageRoot, 'generated/agents/fixture-broken.md');
  const nestedDir = join(artifact.packageRoot, 'generated/agents/team');
  const nestedPath = join(nestedDir, 'fixture-nested.md');
  const malformedPath = join(artifact.packageRoot, 'generated/agents/fixture-malformed.md');
  mkdirSync(nestedDir, { recursive: true });
  writeFileSync(
    fixturePath,
    '---\nname: fixture-broken\ndescription: Broken fixture\ntools: read, fixture_missing\nsubagentOnlyExtensions: ../../extensions/pstack/missing-fixture.ts\n---\nbody\n',
  );
  writeFileSync(
    nestedPath,
    '---\nname: fixture-nested\ndescription: Nested fixture\ntools: read, nested_missing\n---\nbody\n',
  );
  writeFileSync(malformedPath, 'not-valid-frontmatter');

  const invokeDoctor = async (client, iso) => {
    const beforeEntries = (await client.send('get_entries')).entries;
    const beforeNotifies = client.records.filter(event => event.method === 'notify').length;
    await client.send('prompt', { message: '/pstack doctor' });
    assert.equal(captures(iso.env).length, 0);
    assert.deepEqual((await client.send('get_entries')).entries, beforeEntries);
    assert.equal(existsSync(join(iso.agentDir, 'pstack/models.json')), false);
    if (client.records.filter(event => event.method === 'notify').length === beforeNotifies) {
      await client.wait(event => event.method === 'notify');
    }
    const newNotifies = client.records.filter(event => event.method === 'notify').slice(beforeNotifies);
    assert.equal(newNotifies.length, 1);
    return newNotifies[0].message ?? '';
  };

  const sameClientDir = join(artifact.dir, 'same-client');
  mkdirSync(sameClientDir, { recursive: true });
  const sameIso = isolated(sameClientDir, artifact.packageRoot, { packages: [artifact.packageRoot, sub] });
  const client = rpc({ dir: sameClientDir, ...sameIso });
  try {
    const withBroken = await invokeDoctor(client, sameIso);
    assert.match(withBroken, /Feature flags: pstack-plan off, pstack-ask off, pstack-idle-compact off\./);
    assert.match(withBroken, /Packaged agent tools: 8 checked, 1 unavailable; current parent registry only\./);
    assert.match(withBroken, /fixture-broken: unresolved \[fixture_missing\]; missing extensions \[\.\.\/\.\.\/extensions\/pstack\/missing-fixture\.ts\]\./);
    assert.match(withBroken, /fixture-nested: unresolved \[nested_missing\]\./);
    assert.match(withBroken, /fixture-malformed\.md: unavailable \(frontmatter\)\./);
    assert.match(withBroken, /Child tools, overrides and launch eligibility are unverified\./);

    writeFileSync(fixturePath, '---\nname: fixture-broken\ndescription: Fixed fixture\ntools: read\n---\nbody\n');
    unlinkSync(nestedPath);
    unlinkSync(malformedPath);
    const afterFix = await invokeDoctor(client, sameIso);
    assert.match(afterFix, /Packaged agent tools: 7 checked; current parent registry only\./);
    assert.doesNotMatch(afterFix, /fixture_missing/);
    assert.doesNotMatch(afterFix, /nested_missing/);
    assert.doesNotMatch(afterFix, /fixture-broken:/);
    assert.doesNotMatch(afterFix, /fixture-nested/);
    assert.doesNotMatch(afterFix, /fixture-malformed/);
  } finally {
    await client.stop();
  }

  const noSubDir = join(artifact.dir, 'no-subagents');
  mkdirSync(noSubDir, { recursive: true });
  const noSubIso = isolated(noSubDir, artifact.packageRoot, { packages: [artifact.packageRoot] });
  const noSubClient = rpc({ dir: noSubDir, ...noSubIso });
  try {
    const withoutSubagents = await invokeDoctor(noSubClient, noSubIso);
    assert.match(withoutSubagents, /subagent: absent/);
    assert.match(withoutSubagents, /Packaged agent tools: 7 checked; current parent registry only\./);
  } finally {
    await noSubClient.stop();
  }
});

test('SDK validates unchanged packed Task example against registered subagent tool and rejects misplaced top-level options', { timeout: 60000 }, async t => {
  const artifact = packed();
  const dir = join(artifact.dir, 'sdk');
  const plans = join(dir, 'plans');
  const finals = join(dir, 'finals');
  mkdirSync(plans, { recursive: true });
  mkdirSync(finals, { recursive: true });
  writeFileSync(join(dir, 'brief.md'), 'BOUNDED_BRIEF_LINE\n');
  writeFileSync(join(finals, 'pstack-local-explorer.txt'), acceptanceFence([]));

  const provider = join(artifact.packageRoot, 'tests/fixtures/provider.ts');
  const iso = isolated(dir, artifact.packageRoot, {
    packages: [artifact.packageRoot, sub],
    defaultProjectTrust: 'always',
    subagents: { orcaProgressTabs: { enabled: false }, defaultExtensions: [provider] },
  });
  const prior = { ...process.env };
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, iso.env, {
    MSTACK_PLAN: join(dir, 'planned-calls.json'),
    MSTACK_CHILD_PLAN: join(plans, 'default.json'),
    MSTACK_CHILD_PLAN_DIR: plans,
    MSTACK_CHILD_FINAL_DIR: finals,
    PI_SUBAGENTS_TEMP_ROOT: join(dir, 'native-state'),
  });
  t.after(() => {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, prior);
    if (!keep) rmSync(artifact.dir, { recursive: true, force: true });
  });

  const settingsManager = SettingsManager.create(dir, iso.agentDir);
  const modelRuntime = await ModelRuntime.create({
    authPath: join(iso.agentDir, 'auth.json'),
    modelsPath: join(iso.agentDir, 'models.json'),
    refreshOnCreate: false,
    allowModelNetwork: false,
  });
  const loader = new DefaultResourceLoader({
    cwd: dir,
    agentDir: iso.agentDir,
    settingsManager,
    noContextFiles: true,
    noThemes: true,
    noPromptTemplates: true,
    additionalExtensionPaths: [provider],
  });
  await loader.reload();
  assert.deepEqual(loader.getExtensions().errors, []);
  const manager = SessionManager.create(dir, join(iso.agentDir, 'sessions'));
  const { session } = await createAgentSession({ cwd: dir, agentDir: iso.agentDir, resourceLoader: loader, modelRuntime, settingsManager, sessionManager: manager });
  t.after(async () => {
    try { await session.extensionRunner?.emit({ type: 'session_shutdown', reason: 'quit' }); } catch {}
    session.dispose();
  });
  const extensionErrors = [];
  await session.bindExtensions({ onError: error => extensionErrors.push(error) });
  await session.setModel(modelRuntime.getModel('mstack-test', 'script/model'));
  session.setThinkingLevel('off');

  const extractedExample = extractTaskExample(artifact.packageRoot);

  await session.prompt('Inspect tools');
  if (captures(iso.env).at(-1).tools.includes('subagents_enable')) {
    writeFileSync(process.env.MSTACK_PLAN, JSON.stringify([{ name: 'subagents_enable', arguments: {} }]));
    await session.prompt('EXECUTE_TEST_PLAN enable');
  }
  const subagentTool = session.getAllTools().find(tool => tool.name === 'subagent');
  assert.ok(subagentTool, 'subagent tool registered');

  const validated = validateToolArguments(subagentTool, {
    type: 'toolCall',
    id: 'adapter-example',
    name: 'subagent',
    arguments: extractedExample,
  });
  assert.deepEqual(validated, extractedExample);

  const toolResults = () =>
    manager
      .getEntries()
      .filter(entry => entry.message?.role === 'toolResult' && entry.message.toolName === 'subagent')
      .map(entry => entry.message);

  writeFileSync(join(plans, 'pstack-local-explorer.json'), JSON.stringify([{ name: 'read', arguments: { path: join(dir, 'brief.md') } }]));
  const outputPath = join(dir, 'explorer-out.md');
  const runnable = {
    ...extractedExample,
    task: `Read ${join(dir, 'brief.md')} and complete EXECUTE_CHILD_PLAN SDK_EXAMPLE_LAUNCH.`,
    model: 'mstack-test/script/model:off',
    cwd: dir,
    output: outputPath,
  };
  writeFileSync(process.env.MSTACK_PLAN, JSON.stringify([{ name: 'subagent', arguments: runnable }]));
  await session.prompt('EXECUTE_TEST_PLAN launch');
  const launchResult = toolResults().at(-1);
  assert.equal(launchResult?.isError, false, JSON.stringify(launchResult));
  const runId = launchResult?.details?.runId;
  assert.ok(runId, JSON.stringify(launchResult));
  const status = await waitRun(dir, runId);
  assert.equal(status.state, 'complete');
  assert.match(readFileSync(outputPath, 'utf8'), /BOUNDED_BRIEF_LINE/);

  const beforeBadCount = captures(iso.env).length;
  for (const [field, misplaced] of [
    ['async', { ...runnable, async: undefined, options: { ...runnable.options, async: true } }],
    ['output', { ...runnable, output: undefined, options: { ...runnable.options, output: join(dir, 'misplaced-out.md') } }],
  ]) {
    const payload = Object.fromEntries(Object.entries(misplaced).filter(([, v]) => v !== undefined));
    validateToolArguments(subagentTool, { type: 'toolCall', id: `bad-${field}`, name: 'subagent', arguments: payload });
    writeFileSync(process.env.MSTACK_PLAN, JSON.stringify([{ name: 'subagent', arguments: payload }]));
    await session.prompt(`EXECUTE_TEST_PLAN bad-${field}`);
    const badResult = toolResults().at(-1);
    assert.equal(badResult?.isError, true, `${field} inside options must fail`);
    const text = badResult.content.map(block => block.text).join('');
    assert.match(text, new RegExp(`'${field}' is a top-level field, not an option`));
  }
  const newCaptures = captures(iso.env).slice(beforeBadCount);
  assert.equal(
    newCaptures.some(c => JSON.stringify(c.messages).includes('SDK_EXAMPLE_LAUNCH') && c.system?.includes('<active_agent name="pstack-local-explorer"/>')),
    false,
    'misplaced option fields never start a child',
  );
  assert.deepEqual(extensionErrors, []);
});

test('installed child completes file-backed multiline brief and rejects nonexistent or non-directory cwd', { timeout: 60000 }, async t => {
  const artifact = packed();
  const dir = join(artifact.dir, 'rpc-cwd');
  const plans = join(dir, 'plans');
  const finals = join(dir, 'finals');
  mkdirSync(plans, { recursive: true });
  mkdirSync(finals, { recursive: true });

  const provider = join(artifact.packageRoot, 'tests/fixtures/provider.ts');
  const iso = isolated(dir, artifact.packageRoot, {
    packages: [artifact.packageRoot, sub],
    defaultProjectTrust: 'always',
    subagents: { orcaProgressTabs: { enabled: false }, defaultExtensions: [provider] },
  });
  Object.assign(iso.env, {
    MSTACK_PLAN: join(dir, 'plan.json'),
    MSTACK_CHILD_PLAN: join(plans, 'default.json'),
    MSTACK_CHILD_PLAN_DIR: plans,
    MSTACK_CHILD_FINAL_DIR: finals,
    PI_SUBAGENTS_TEMP_ROOT: join(dir, 'native-state'),
  });

  const briefPath = join(dir, 'multiline-brief.md');
  const multiline = ['# Brief header', ...Array.from({ length: 350 }, (_, i) => `Line ${i + 1}: bounded scope requirement`), 'END_OF_MULTILINE_BRIEF'].join('\n');
  writeFileSync(briefPath, multiline);
  const regularFile = join(dir, 'regular-file.txt');
  writeFileSync(regularFile, 'not-a-directory');
  const targetFile = join(dir, 'worker-result.txt');
  writeFileSync(
    join(finals, 'pstack-local-worker.txt'),
    acceptanceFence(['worker-result.txt'], [{ command: 'cat worker-result.txt', result: 'passed', summary: 'Verified result.' }]),
  );

  const client = rpc({ dir, ...iso });
  t.after(async () => {
    await client.stop();
    if (!keep) rmSync(artifact.dir, { recursive: true, force: true });
  });

  await client.turn('Inspect native tools');
  if (captures(iso.env).at(-1).tools.includes('subagents_enable')) {
    writeFileSync(iso.env.MSTACK_PLAN, JSON.stringify([{ name: 'subagents_enable', arguments: {} }]));
    await client.turn('EXECUTE_TEST_PLAN enable');
  }

  const example = extractTaskExample(artifact.packageRoot);
  const workerOutput = join(dir, 'worker-report.md');
  writeFileSync(
    join(plans, 'pstack-local-worker.json'),
    JSON.stringify([
      { name: 'read', arguments: { path: briefPath } },
      { name: 'write', arguments: { path: targetFile, content: 'BRIEF_CONSUMED\n' } },
      { name: 'bash', arguments: { command: `cat ${JSON.stringify(targetFile)}` } },
    ]),
  );
  writeFileSync(
    iso.env.MSTACK_PLAN,
    JSON.stringify([
      {
        name: 'subagent',
        arguments: {
          ...example,
          agent: 'pstack-local-worker',
          task: `Read ${briefPath} and complete EXECUTE_CHILD_PLAN MULTILINE_BRIEF_WORKER.`,
          model: 'mstack-test/script/model:off',
          cwd: dir,
          output: workerOutput,
        },
      },
    ]),
  );
  await client.turn('EXECUTE_TEST_PLAN worker');
  const launch = client.records.filter(e => e.type === 'tool_execution_end' && e.toolName === 'subagent').at(-1);
  assert.equal(launch?.isError, false, JSON.stringify(launch));
  const status = await waitRun(dir, launch.result.details.runId);
  assert.equal(status.state, 'complete');
  assert.equal(readFileSync(targetFile, 'utf8'), 'BRIEF_CONSUMED\n');
  assert.match(readFileSync(workerOutput, 'utf8'), /END_OF_MULTILINE_BRIEF/);

  const missingCwd = join(dir, 'does-not-exist-cwd');
  for (const [label, badCwd, expectedMessage] of [
    ['missing', missingCwd, /cwd does not exist/],
    ['file', regularFile, /cwd is not a directory/],
  ]) {
    const beforeRecords = client.records.length;
    const beforeCaptures = captures(iso.env).length;
    writeFileSync(
      iso.env.MSTACK_PLAN,
      JSON.stringify([
        {
          name: 'subagent',
          arguments: {
            agent: 'pstack-local-explorer',
            task: `EXECUTE_CHILD_PLAN CWD_REJECTED_${label}`,
            async: false,
            model: 'mstack-test/script/model:off',
            cwd: badCwd,
            options: { timeoutMs: 10000 },
          },
        },
      ]),
    );
    await client.turn(`EXECUTE_TEST_PLAN cwd-${label}`);
    const turnRecords = client.records.slice(beforeRecords);
    const subagentEnds = turnRecords.filter(e => e.type === 'tool_execution_end' && e.toolName === 'subagent');
    assert.equal(subagentEnds.length, 1, `${label} cwd turn must execute subagent once`);
    const [rejected] = subagentEnds;
    assert.equal(rejected.isError, true, `${label} cwd must be rejected`);
    const text = rejected.result?.content?.map(block => block.text ?? '').join('') ?? '';
    assert.match(text, expectedMessage);
    assert.equal(
      captures(iso.env).slice(beforeCaptures).some(c => JSON.stringify(c.messages).includes(`CWD_REJECTED_${label}`) && c.system?.includes('<active_agent name="pstack-local-explorer"/>')),
      false,
      `${label} cwd never triggers child provider request`,
    );
  }
  assert.equal(existsSync(missingCwd), false);
});
