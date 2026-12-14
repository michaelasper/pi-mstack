import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { modeType } from '../extensions/pstack/index.ts';
import { branchPlaybook, countUnselectedToolCalls, formatModeStatus, formatPlaybookDoctor, loadPlaybookCatalog, playbookReminderThreshold, playbookReminderType, playbookSectionKey, playbookToolName, playbookType, readVerifiedPlaybook, registerPlaybook, resolvePlaybook } from '../extensions/pstack/playbook.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const ownPath = fileURLToPath(import.meta.url);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const text = result => result.content[0].text;

function feature(options = {}) {
  const sessionManager = SessionManager.inMemory();
  const ctx = { sessionManager };
  let tool, active = ['read'], enabled = true, collision = false, changes = 0;
  const append = data => sessionManager.appendCustomEntry(playbookType, data);
  const pi = {
    registerTool(definition) { tool = { ...definition, sourceInfo: { path: options.foreign ? fileURLToPath(new URL('../package.json', import.meta.url)) : ownPath } }; },
    getAllTools() { return options.restricted || !tool ? [] : [tool]; },
    getActiveTools() { return active; },
    setActiveTools(names) { active = names; },
    appendEntry: options.append ?? ((type, data) => { assert.equal(type, playbookType); append(data); }),
  };
  const playbook = registerPlaybook(pi, { ownPath, root: options.root ?? root, modeType, isEnabled: () => enabled, hasModeCollision: () => collision, onChange: () => { changes++; } });
  playbook.start();
  playbook.syncActive(true);
  return {
    playbook, tool, pi, ctx, append, branch: () => sessionManager.getBranch(), changes: () => changes,
    run: (params, signal) => tool.execute('call', params, signal, undefined, ctx),
    setMode: value => { enabled = value; }, setModeCollision: value => { collision = value; },
  };
}

function catalogFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'mstack-playbook-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const relativePath = 'skills/poteto-mode/playbooks/feature.md';
  const leaf = join(root, 'generated', relativePath);
  const index = join(root, 'generated/index.json');
  const checksum = join(root, 'generated/index.sha256');
  mkdirSync(join(root, 'generated/skills/poteto-mode/playbooks'), { recursive: true });
  const original = '### Feature\nFixture body\n';
  const record = { path: relativePath, sha256: hash(original) };
  const writeIndex = (records = [record]) => {
    const json = JSON.stringify(records);
    writeFileSync(index, json);
    writeFileSync(checksum, hash(json) + '\n');
  };
  writeIndex(); writeFileSync(leaf, original);
  return { root, leaf, index, checksum, original, record, writeIndex };
}

test('verified catalog supplies every generated slug and its exact SKILL title', async () => {
  const catalog = loadPlaybookCatalog(root);
  assert.equal(catalog.kind, 'valid');
  assert.equal(catalog.ids.length, 22);
  assert.deepEqual(catalog.ids, [...catalog.ids].sort());
  const skill = readFileSync(join(root, 'generated/skills/poteto-mode/SKILL.md'), 'utf8');
  const titles = skill.split('## Playbooks\n')[1].trim().split('\n\n')[1].replace(/\.$/, '').split(', ');
  assert.equal(titles.length, catalog.ids.length);
  const f = feature();
  const advertised = f.tool.parameters.properties.playbook.enum;
  assert.deepEqual(new Set(advertised), new Set(['none', ...catalog.ids, ...titles]));
  for (const title of titles) {
    const id = title.toLowerCase().replaceAll(' ', '-');
    assert.equal(readVerifiedPlaybook(catalog.entries.get(id)).ok, true);
    assert.equal(text(await f.run({ playbook: title })), `Active Poteto Mode playbook: ${id}.`);
    assert.equal(text(await f.run({ playbook: id })), `Active Poteto Mode playbook: ${id}.`);
  }
  assert.equal(f.branch().length, catalog.ids.length, 'aliases and slugs persist the same canonical choice');
  for (const playbook of ['not-a-playbook', 'Bug Fix', 'bug fix', ' Bug fix', 'Bug  fix', 'Opening-a-PR', 'Bug fix\n', '../feature', '', '\x01', 'é'.repeat(65), 3, null]) {
    await assert.rejects(f.run({ playbook }), /Invalid playbook request.*none, authoring-a-skill/);
  }
  for (const params of [null, {}, { playbook: 'none', extra: true }, ['none']]) {
    await assert.rejects(f.run(params), /Invalid playbook request/);
  }
  assert.equal(f.branch().length, catalog.ids.length);
});

test('catalog refuses tampered, malformed, duplicate, missing, or symlinked index files', t => {
  const f = catalogFixture(t);
  writeFileSync(f.checksum, 'wrong\n');
  assert.match(loadPlaybookCatalog(f.root).diagnostic, /hash mismatch/);
  f.writeIndex(); writeFileSync(f.index, '[]');
  assert.match(loadPlaybookCatalog(f.root).diagnostic, /hash mismatch/);
  f.writeIndex([f.record, f.record]);
  assert.match(loadPlaybookCatalog(f.root).diagnostic, /duplicate/);
  f.writeIndex([{ ...f.record, sha256: 'bad' }]);
  assert.equal(loadPlaybookCatalog(f.root).kind, 'invalid');
  f.writeIndex([]);
  assert.match(loadPlaybookCatalog(f.root).diagnostic, /No playbooks/);
  for (const path of [f.index, f.checksum]) {
    f.writeIndex();
    const backup = path + '.original';
    writeFileSync(backup, readFileSync(path)); rmSync(path);
    assert.equal(loadPlaybookCatalog(f.root).kind, 'invalid');
    symlinkSync(backup, path);
    assert.equal(loadPlaybookCatalog(f.root).kind, 'invalid');
    rmSync(path);
  }
});

test('selected playbook fails closed when verified bytes or its catalog entry become unavailable', async t => {
  const files = catalogFixture(t);
  const f = feature({ root: files.root });
  await f.run({ playbook: 'feature' });
  assert.match(f.playbook.sectionContent(f.ctx, true), /Fixture body/);
  writeFileSync(files.leaf, 'UNVERIFIED_BODY');
  assert.match(f.playbook.sectionContent(f.ctx, true), /hash mismatch/);
  assert.doesNotMatch(f.playbook.sectionContent(f.ctx, true), /UNVERIFIED_BODY/);
  await assert.rejects(f.run({ playbook: 'feature' }), /hash mismatch/);
  rmSync(files.leaf);
  assert.equal(f.playbook.resolve(f.ctx).kind, 'unavailable');
  const original = join(files.root, 'original.md');
  writeFileSync(original, files.original); symlinkSync(original, files.leaf);
  assert.equal(f.playbook.resolve(f.ctx).kind, 'unavailable');
  rmSync(files.leaf);
  const invalidUtf8 = Buffer.from([0xff]);
  writeFileSync(files.leaf, invalidUtf8);
  files.writeIndex([{ ...files.record, sha256: hash(invalidUtf8) }]);
  assert.match(f.playbook.resolve(f.ctx).diagnostic, /UTF-8/);
  const upgraded = 'Updated playbook bytes';
  writeFileSync(files.leaf, upgraded);
  files.writeIndex([{ ...files.record, sha256: hash(upgraded) }]);
  assert.equal(f.playbook.resolve(f.ctx).text, upgraded);
  assert.equal(f.branch().length, 1, 'a verified package update needs no new snapshot');
  files.writeIndex([{ ...files.record, path: files.record.path.replace('feature.md', 'bug-fix.md') }]);
  assert.match(f.playbook.resolve(f.ctx).diagnostic, /not in the installed catalog/);
  assert.equal(resolvePlaybook(branchPlaybook(f.branch()), { kind: 'invalid', diagnostic: 'Index invalid.' }).diagnostic, 'Index invalid.');
});

test('branch snapshots are closed, latest wins, and cancellation and storage errors never report success', async () => {
  const f = feature();
  assert.deepEqual(branchPlaybook(f.branch()), { kind: 'absent' });
  await f.run({ playbook: 'feature' });
  await f.run({ playbook: 'bug-fix' });
  for (const data of [{ version: 2, playbook: 'feature' }, { version: 1 }, { version: 1, playbook: 'Bug fix' }, { version: 1, playbook: 'none' }, { version: 1, playbook: 'x'.repeat(129) }, { version: 1, playbook: null, extra: 'DO_NOT_ECHO' }, [], null]) {
    f.append(data);
    assert.equal(branchPlaybook(f.branch()).kind, 'unsupported');
    assert.doesNotMatch(f.playbook.sectionContent(f.ctx, true), /DO_NOT_ECHO|### Bug fix/);
  }
  await f.run({ playbook: 'none' }); await f.run({ playbook: 'none' });
  assert.equal(branchPlaybook(f.branch()).kind, 'none');
  assert.deepEqual(f.branch().at(-1).data, { version: 1, playbook: null });
  assert.equal(f.changes(), 3);
  const before = f.branch();
  assert.match(text(await f.run({ playbook: 'bug-fix' }, AbortSignal.abort())), /Cancelled before commit/);
  assert.deepEqual(f.branch(), before);
  await assert.rejects(feature({ append() { throw Error('disk'); } }).run({ playbook: 'feature' }), /Playbook storage failed/);
  await assert.rejects(feature({ append() {} }).run({ playbook: 'feature' }), /did not retain/);
});

test('activation preserves other tools and refuses writes for off, restricted or foreign tools', async () => {
  const f = feature();
  assert.equal(f.tool.defaultActive, false);
  assert.equal(f.tool.executionMode, 'sequential');
  assert.deepEqual(f.pi.getActiveTools(), ['read', playbookToolName]);
  f.setMode(false);
  await assert.rejects(f.run({ playbook: 'feature' }), /Poteto Mode is off/);
  f.playbook.syncActive(false);
  assert.deepEqual(f.pi.getActiveTools(), ['read']);
  f.setMode(true); f.setModeCollision(true);
  await assert.rejects(f.run({ playbook: 'feature' }), /unavailable/);
  assert.equal(f.branch().length, 0);
  for (const options of [{ foreign: true }, { restricted: true }]) {
    const f = feature(options);
    f.pi.setActiveTools(['read', playbookToolName]);
    f.playbook.syncActive(false);
    assert.deepEqual(f.pi.getActiveTools(), ['read', playbookToolName], 'leaves non-owned tools alone');
    await assert.rejects(f.run({ playbook: 'feature' }), /owned by another extension/);
    assert.equal(f.playbook.sectionContent(f.ctx, true), undefined);
    assert.equal(Boolean(f.playbook.collisionDiagnostic()), Boolean(options.foreign));
    assert.equal(f.branch().length, 0);
  }
});

test('reminder threshold follows branch activation, deduplicates, and stops after selection', async () => {
  const f = feature();
  const appendResult = toolName => f.ctx.sessionManager.appendMessage({ role: 'toolResult', toolName, toolCallId: 'call', content: [], isError: false, timestamp: 0 });
  const cached = [{ role: 'custom', customType: playbookReminderType, content: 'stale' }];
  appendResult('read');
  f.ctx.sessionManager.appendCustomEntry(modeType, { version: 1, enabled: true });
  appendResult(playbookToolName);
  for (let i = 0; i < playbookReminderThreshold - 1; i++) appendResult('read');
  assert.equal(countUnselectedToolCalls(f.branch(), modeType), 7);
  assert.equal(f.playbook.injectReminder(f.ctx, [], true), undefined);
  assert.deepEqual(f.playbook.injectReminder(f.ctx, cached, true), []);
  appendResult('read');
  const reminder = f.playbook.injectReminder(f.ctx, [...cached, ...cached], true);
  assert.equal(reminder.length, 1);
  assert.match(reminder[0].content, /Poteto Mode reminder:.*pstack_playbook/);
  assert.deepEqual(f.playbook.injectReminder(f.ctx, reminder, false), []);
  f.playbook.syncActive(false);
  assert.deepEqual(f.playbook.injectReminder(f.ctx, reminder, true), []);
  f.playbook.syncActive(true);
  await f.run({ playbook: 'none' });
  assert.deepEqual(f.playbook.injectReminder(f.ctx, reminder, true), []);
  assert.equal(countUnselectedToolCalls(f.branch(), modeType), 0);
});

test('status, passive doctor and system deltas distinguish every playbook state', async () => {
  const f = feature();
  const status = [
    [{ kind: 'absent' }, 'Poteto Mode', 'Playbook: unselected.'],
    [{ kind: 'none' }, 'Poteto Mode: none', 'Playbook: none.'],
    [{ kind: 'selected', playbook: 'feature', sha256: 'digest' }, 'Poteto Mode: feature', 'Playbook: feature (sha256: digest, verified).'],
    [{ kind: 'unavailable', playbook: 'feature', diagnostic: 'Missing.' }, 'Poteto Mode: feature (unavailable)', 'Playbook: feature (unavailable: Missing.).'],
    [{ kind: 'unsupported', diagnostic: 'Bad version.' }, 'Poteto Mode: unsupported', 'Playbook: unsupported (Bad version.).'],
  ];
  for (const [state, label, doctorLine] of status) {
    assert.equal(formatModeStatus(state, true), label);
    assert.equal(formatModeStatus(state, false), undefined);
    assert.equal(formatPlaybookDoctor(state, true), doctorLine);
    assert.equal(formatPlaybookDoctor(state, false), doctorLine.slice(0, -1) + ' (inactive while mode is off).');
  }
  const head = { role: 'system', content: 'Base', sections: { other: 'Preserve' }, timestamp: 1 };
  const patch = (messages, enabled = true) => f.playbook.syncContextWithSystem(f.ctx, messages, enabled);
  assert.equal(patch([]), undefined);
  assert.equal(patch([head]), undefined);
  await f.run({ playbook: 'none' });
  const added = patch([head]);
  assert.equal(added[0], head);
  assert.match(added[1].sections[playbookSectionKey], /^<pi-mstack-playbook>\n.*explicitly selected.*\n<\/pi-mstack-playbook>$/);
  assert.equal(patch(added), undefined);
  const removed = patch(added, false);
  assert.deepEqual(removed.at(-1).sections, { [playbookSectionKey]: null });
  assert.equal(patch(removed, false), undefined);
});
