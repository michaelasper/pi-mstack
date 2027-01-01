import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

try {
  const { values: { repo, commit } } = parseArgs({
    options: { repo: { type: 'string' }, commit: { type: 'string' } },
  });
  if (!repo || !commit) throw Error('Usage: npm run upstream:status -- --repo PATH --commit FULL_SHA');
  const { fullCommit, subtree } = JSON.parse(readFileSync('upstream/manifest.json', 'utf8'));

  function tree(sha) {
    if (!/^[0-9a-f]{40}$/.test(sha)) throw Error('Full commit SHA required');
    const git = (...args) => execFileSync('git', ['-C', repo, ...args], {
      encoding: 'utf8',
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (git('cat-file', '-t', sha).trim() !== 'commit') throw Error(`Not a commit: ${sha}`);
    const entry = git('ls-tree', sha, '--', subtree);
    const match = /^040000 tree ([0-9a-f]{40})\t/.exec(entry);
    if (!match) throw Error(`Missing ${subtree}/ tree at ${sha}`);
    return match[1];
  }

  const changed = tree(fullCommit) !== tree(commit);
  console.log(`Pinned:    ${fullCommit}\nCandidate: ${commit}`);
  console.log(changed
    ? `${subtree}/ changed. Run upstream:propose to review the candidate.`
    : `${subtree}/ unchanged. No source update needed.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
