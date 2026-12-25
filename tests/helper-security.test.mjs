import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const git = (repo, ...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();

test('worktree audit preserves remote refs and handles spaces in worktree and transcript paths', t => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'mstack-helper-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const repo = join(scratch, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Fixture');
  git(repo, 'config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(repo, 'data'), 'first\n');
  git(repo, 'add', 'data');
  git(repo, 'commit', '-qm', 'first');
  const first = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'remote', 'add', 'origin', repo);
  writeFileSync(join(repo, 'data'), 'second\n');
  git(repo, 'commit', '-qam', 'second');
  git(repo, 'update-ref', 'refs/remotes/origin/main', first);

  const worktree = join(scratch, 'branch [one]');
  git(repo, 'worktree', 'add', '-qb', 'feature', worktree);
  const history = join(scratch, 'history files');
  mkdirSync(history);
  writeFileSync(join(history, '.pstack-workspace'), repo);
  writeFileSync(join(history, 'session with spaces.jsonl'), `{"cwd":"${worktree}/"}\n`);

  const bin = join(scratch, 'bin');
  mkdirSync(bin);
  const gh = join(bin, 'gh');
  writeFileSync(gh, '#!/bin/sh\nprintf "[]"\n');
  chmodSync(gh, 0o755);
  const result = spawnSync('bash', [resolve('generated/skills/poteto-mode/scripts/worktree-audit.sh'), '-b', 'origin/main', repo], {
    encoding: 'utf8', timeout: 10000,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PSTACK_WORKSPACE_SESSIONS: history },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(repo, 'rev-parse', 'refs/remotes/origin/main'), first, 'audit must not fetch or update the base ref');
  const row = result.stdout.split('\n').find(line => line.endsWith(`\t${worktree}`));
  assert.ok(row, result.stdout);
  assert.match(row.split('\t')[6], /^\d{4}-\d{2}-\d{2}$/, 'literal path matching must find the transcript');
});

test('decision log quotes formula cells after leading whitespace', t => {
  const scratch = mkdtempSync(join(tmpdir(), 'mstack-log-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const log = join(scratch, 'decisions.tsv');
  const result = spawnSync('bash', [resolve('generated/skills/show-me-your-work/scripts/log.sh'), log, '  =1+1', '\t-2+2', '@SUM(1)', '+3', 'ordinary'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const row = readFileSync(log, 'utf8').trimEnd().split('\n')[1].split('\t');
  assert.deepEqual(row.slice(1), ["'  =1+1", "' -2+2", "'@SUM(1)", "'+3", 'ordinary']);
});
