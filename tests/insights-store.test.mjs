import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { counts, scanTranscripts } from '../extensions/pstack/insights-store.ts';
import { before, from, header, transcript, writeSession } from './fixtures/insights.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'insights-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, root: join(dir, 'sessions') };
}

test('scanner reads nested native sessions and replays, but deduplicates, copied fork entries', async t => {
  const { root } = fixture(t);
  const project = join(root, 'project');
  const parentPath = join(project, 'z-parent.jsonl');
  const childPath = join(project, 'z-parent/async-123/run-0/session.jsonl');
  const grandchildPath = join(project, 'z-parent/async-123/run-0/session/nested-1/run-1/session.jsonl');
  const forkPath = join(project, 'z-parent/forks/work-123/a-fork.jsonl');
  const parent = transcript();
  parent.message('copied', 'user', { content: 'parent history' });
  writeSession(parentPath, header('parent'), parent.entries);
  writeSession(childPath, header('child'), []);
  writeSession(grandchildPath, header('grandchild'), []);
  writeSession(forkPath, header('fork', { parentSession: parentPath, timestamp: from }), parent.entries);
  writeSession(join(project, 'z-parent/async-123/run-1/session.jsonl'), header('parallel-child'), []);
  writeSession(join(project, 'a-ordinary-fork.jsonl'), header('ordinary', { parentSession: './z-parent.jsonl', timestamp: from }), parent.entries);
  writeSession(join(project, 'zz-copy.jsonl'), header('parent'), parent.entries);
  const diagnostics = counts();
  const sessions = await Array.fromAsync(scanTranscripts(root, diagnostics));
  assert.equal(sessions.length, 6);
  const [original, ordinary] = sessions;
  assert.equal(original.kind, 'parent');
  assert.equal(ordinary.kind, 'parent');
  assert.deepEqual([...ordinary.inherited], ['copied']);
  const fork = sessions.find(session => session.path.endsWith('a-fork.jsonl'));
  assert.equal(fork.kind, 'fork-child');
  assert.equal(fork.runId, 'work-123');
  assert.equal(fork.ownerPath, original.path);
  assert.deepEqual([...fork.inherited], ['copied']);
  assert.equal(fork.entries.length, 1, 'the history remains available to replay');
  assert.equal(sessions.filter(s => s.kind === 'child').length, 3);
  assert.ok(sessions.some(s => s.path.endsWith('nested-1/run-1/session.jsonl') && s.ownerPath.endsWith('async-123/run-0/session.jsonl')));
  assert.deepEqual({ ...diagnostics }, { 'duplicate session IDs': 1, 'deduplicated fork entries': 2 });
});

test('scanner bounds live files and lines, preserves bytes, and never opens a fork reference', async t => {
  const { dir, root } = fixture(t);
  const a = join(root, 'a.jsonl'), b = join(root, 'b.jsonl');
  const outside = join(dir, 'PRIVATE_OUTSIDE_PATH.jsonl');
  const history = transcript();
  history.message('old', 'user', { content: 'outside history' }, before);
  history.message('new', 'user', { content: 'new activity' });
  writeSession(a, header('a', { parentSession: outside, timestamp: from }), history.entries);
  writeSession(b, header('b'), []);
  writeSession(outside, header('outside'), []);
  const tail = JSON.stringify({ type: 'message', id: 'tail', parentId: 'new', timestamp: from, message: { role: 'user' } });
  appendFileSync(a, 'x'.repeat(8 * 1024 * 1024 + 1) + '\n{broken\n' + tail + '\n' + tail);
  const original = readFileSync(a);
  const late = JSON.stringify({ type: 'message', id: 'late', parentId: null, timestamp: from, message: { role: 'user' } }) + '\n';
  writeSession(join(root, 'v2.jsonl'), header('unsupported', { version: 2 }), []);
  writeSession(join(root, 'invalid.jsonl'), header('invalid', { timestamp: 'never' }), []);
  writeFileSync(join(root, 'artifact.jsonl'), '{"type":"unrelated"}\n');
  writeFileSync(join(root, 'empty.jsonl'), '');
  symlinkSync(outside, join(root, 'symlink.jsonl'));
  symlinkSync(dir, join(root, 'escape-directory'));
  const diagnostics = counts();
  const reader = scanTranscripts(root, diagnostics);
  const { value: first } = await reader.next();
  assert.deepEqual(first.entries.map(entry => entry.id), ['old', 'new', 'tail']);
  assert.deepEqual([...first.inherited], ['old']);
  appendFileSync(b, late);
  const [second] = await Array.fromAsync(reader);
  assert.equal(second.entries.length, 0, 'invocation does not tail an append');
  assert.deepEqual(readFileSync(a), original);
  assert.deepEqual({ ...diagnostics }, {
    'symlinks skipped': 2, 'unrelated JSONL files': 1, 'empty JSONL files': 1, 'invalid session headers': 1,
    'unsupported session versions': 1, 'uncertain fork ancestry': 1, 'deduplicated fork entries': 1,
    'oversized records': 1, 'malformed records': 1, 'truncated records': 1,
  });
});

test('scanner distinguishes an absent store from an unsafe root', async t => {
  const { dir, root } = fixture(t);
  const diagnostics = counts();
  assert.deepEqual(await Array.fromAsync(scanTranscripts(root, diagnostics)), []);
  assert.equal(diagnostics['sessions directory absent'], 1);
  mkdirSync(join(dir, 'other'));
  symlinkSync(join(dir, 'other'), root);
  await assert.rejects(Array.fromAsync(scanTranscripts(root, counts())), /Unsafe sessions directory/);
});
