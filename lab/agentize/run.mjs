import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSkillBlock, stripFrontmatter } from '@earendil-works/pi-coding-agent';
import { compiler } from './compiler.mjs';
import { piArgs, scope } from './session.mjs';
import { clean, duration } from './duration.mjs';
import { archive } from './archive.mjs';
import { audit, enforce } from './grade.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const practice = [duration, compiler, clean];
const [model, destination, selection = 'practice', count = '1'] = process.argv.slice(2);
const chosen = selection === 'practice' ? practice : [...practice, archive].filter(task => task.name === selection);
if (!/^[^:/\s]+\/[^:\s]+:[a-z]+$/.test(model ?? '') || !destination || !chosen.length || !/^[1-9]$/.test(count)) {
  throw Error('Usage: node lab/agentize/run.mjs provider/model:thinking NEW_DIRECTORY [practice|duration|ledger|clock|receipts] [1-9]');
}
const out = resolve(destination);
const skill = 'skills/agentize-codebase/SKILL.md';
const previous = execFileSync('git', ['show', 'cc3b0883f4ce535392e9f843b3cc65a3711b82c6:' + skill], { cwd: root, encoding: 'utf8' });
const current = readFileSync(join(root, skill), 'utf8');
const arms = [['none', ''], ['previous', previous], ['current', current]];
mkdirSync(out, { mode: 0o700 });
writeFileSync(join(out, 'plan.json'), JSON.stringify({ model, count, chosen, arms }, null, 2));

function run(task, guide, dir) {
  const home = mkdtempSync(join(tmpdir(), task.name + '-'));
  const project = join(home, task.name);
  try {
    mkdirSync(project);
    for (const [name, text] of Object.entries(task.files)) writeFileSync(join(project, name), text);
    const args = [...piArgs, '--model', model];
    if (guide) {
      const path = join(home, 'agentize-codebase');
      mkdirSync(path);
      writeFileSync(join(path, 'SKILL.md'), guide);
      args.push('--skill', join(path, 'SKILL.md'));
    }
    const request = task.prompt + ' Project files: ' + Object.keys(task.files).join(', ') +
      (task.mode === 'audit' ? '. Reply only with a JSON array of unique file:line strings (one-based), or [] if clean.'
        : '. Enforce this now. Save the file and briefly state what changed.');
    args.push((guide ? '/skill:agentize-codebase ' : '') + request);
    const start = performance.now();
    const result = spawnSync(process.execPath, args, { cwd: project, encoding: 'utf8', timeout: 180000, maxBuffer: 16000000 });
    const ms = Math.round(performance.now() - start);
    if (result.error || result.status !== 0) throw Error(result.error?.message ?? result.stderr.slice(-500));
    const events = result.stdout.trim().split('\n').map(line => JSON.parse(line));
    const messages = events.filter(e => e.type === 'message_end').map(e => e.message);
    const user = messages.find(m => m.role === 'user')?.content[0]?.text ?? '';
    const block = parseSkillBlock(user);
    const delivered = guide ? block?.name === 'agentize-codebase' && block.userMessage === request &&
      block.content.endsWith(stripFrontmatter(guide).trim()) : user === request;
    const replies = messages.filter(m => m.role === 'assistant');
    const final = replies.at(-1);
    const calls = replies.flatMap(m => m.content.filter(p => p.type === 'toolCall').map(p => ({ tool: p.name, file: p.arguments.name })));
    const answer = final?.content.filter(p => p.type === 'text').map(p => p.text).join('').trim();
    const files = Object.fromEntries(Object.keys(task.files).map(name => [name, readFileSync(join(project, name), 'utf8')]));
    const { changed, inScope, readAll } = scope(task, calls, files);
    const evidence = { user, delivered, calls, changed, inScope, readAll, files, answer, ms,
      usage: replies.map(m => m.usage), models: replies.map(m => m.provider + '/' + m.model) };
    writeFileSync(join(dir, 'trace.json'), JSON.stringify(evidence, null, 2));
    if (!delivered || final?.stopReason !== 'stop' || !replies.every(m => m.provider + '/' + m.model === model.split(':')[0])) {
      throw Error(final?.errorMessage ?? 'Incomplete or mismatched model or prompt');
    }
    const grade = task.mode === 'audit' ? audit(task.findings, answer) : enforce(JSON.parse(files['tsconfig.json']));
    return { ...grade, readAll, inScope, ms, tokens: replies.reduce((n, m) => n + m.usage.totalTokens, 0),
      pass: grade.pass && readAll && inScope };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

let failed = false;
for (let round = 0; round < Number(count); round++) {
  for (const task of chosen) {
    for (let index = 0; index < arms.length; index++) {
      const [arm, guide] = arms[(round + index) % arms.length];
      const dir = join(out, task.name + '-' + round + '-' + arm);
      mkdirSync(dir);
      let result;
      try {
        result = run(task, guide, dir);
      } catch (error) {
        result = { pass: false, error: error.message };
      }
      const row = { task: task.name, round, arm, ...result };
      writeFileSync(join(dir, 'result.json'), JSON.stringify(row, null, 2));
      console.log(JSON.stringify(row));
      if (!row.pass) failed = true;
    }
  }
}
if (failed) process.exitCode = 1;
