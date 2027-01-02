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
import { dispatches, routes } from './field.mjs';
import { replay } from './selection.mjs';
import { carry } from './carry.mjs';
import { discover, project } from './discovery.mjs';
import { audit, enforce } from './grade.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const practice = [duration, compiler, clean];
const [model, destination, selection = 'practice', count = '1'] = process.argv.slice(2);
const field = [...dispatches, routes];
const discovery = /^(intake|booking|panel)(-plain)?$/.exec(selection);
const groups = { practice, field: [...field, carry], pilot: field };
if (discovery) groups[selection] = [project(discovery[1])];
const chosen = Object.hasOwn(groups, selection) ? groups[selection] : [...practice, archive].filter(task => task.name === selection);
if (!/^[^:/\s]+\/[^:\s]+:[a-z]+$/.test(model ?? '') || !destination || !chosen.length || !/^[1-9]$/.test(count)) {
  throw Error('Usage: node lab/agentize/run.mjs provider/model:thinking NEW_DIRECTORY [practice|duration|ledger|clock|receipts|pilot|field|intake[-plain]|booking[-plain]|panel[-plain]] [1-9]');
}
const out = resolve(destination);
const skill = 'skills/agentize-codebase/SKILL.md';
const previous = discovery ? '' : execFileSync('git', ['show', 'cc3b0883f4ce535392e9f843b3cc65a3711b82c6:' + skill], { cwd: root, encoding: 'utf8' });
const current = readFileSync(join(root, skill), 'utf8');
function mask(guide) {
  if (selection !== 'field' && !discovery) return guide;
  const terms = { test: 'check', candidate: 'trial', compare: 'contrast' };
  return guide.replace(/\b(test|candidate|compare)\b/gi, word => {
    const replacement = terms[word.toLowerCase()];
    return word[0] === word[0].toUpperCase() ? replacement[0].toUpperCase() + replacement.slice(1) : replacement;
  });
}
const arms = [['none', '']];
if (discovery) {
  if (!discovery[2]) arms[0] = ['current', mask(current)];
} else if (selection !== 'pilot') {
  arms.push(['previous', mask(previous)], ['current', mask(current)]);
}
mkdirSync(out, { mode: 0o700 });
writeFileSync(join(out, 'plan.json'), JSON.stringify({ model, count, selection, chosen, arms }, null, 2));

function run(task, guide, dir) {
  const name = dispatches.includes(task) ? 'dispatch' : task.name;
  const home = mkdtempSync(join(tmpdir(), name + '-'));
  const project = join(home, name);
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
    const reply = task.reply ?? (task.mode === 'audit'
      ? 'Reply only with a JSON array of unique file:line strings (one-based), or [] if clean.'
      : 'Enforce this now. Save the file and briefly state what changed.');
    const request = task.prompt + ' Project files: ' + Object.keys(task.files).join(', ') + '. ' + reply;
    args.push((guide ? '/skill:agentize-codebase ' : '') + request);
    const start = performance.now();
    const result = spawnSync(process.execPath, args, { cwd: project, encoding: 'utf8', timeout: discovery ? 360000 : 180000, maxBuffer: 16000000 });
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
    const completed = new Set(events.filter(e => e.type === 'tool_execution_end' && !e.isError).map(e => e.toolCallId));
    const calls = replies.flatMap(m => m.content.filter(p => p.type === 'toolCall').map(p =>
      ({ tool: p.name, file: p.arguments.name, completed: completed.has(p.id) })));
    const answer = final?.content.filter(p => p.type === 'text').map(p => p.text).join('').trim();
    const files = Object.fromEntries(Object.keys(task.files).map(name => [name, readFileSync(join(project, name), 'utf8')]));
    const { changed, inScope, readAll } = scope(task, calls, files);
    const evidence = { user, delivered, calls, changed, inScope, readAll, files, answer, ms,
      usage: replies.map(m => m.usage), models: replies.map(m => m.provider + '/' + m.model) };
    writeFileSync(join(dir, 'trace.json'), JSON.stringify(evidence, null, 2));
    if (!delivered || final?.stopReason !== 'stop' || !replies.every(m => m.provider + '/' + m.model === model.split(':')[0])) {
      throw Error(final?.errorMessage ?? 'Incomplete or mismatched model or prompt');
    }
    const work = { readAll, inScope, ms, tokens: replies.reduce((n, m) => n + m.usage.totalTokens, 0) };
    try {
      let grade;
      if (discovery) grade = discover(task.name, JSON.parse(files[task.writable]));
      else if (task === routes) grade = replay(JSON.parse(files[task.writable]));
      else if (task.mode === 'enforce') grade = enforce(JSON.parse(files[task.writable]));
      else grade = audit(task.findings, answer, task.identifier === 'claim' ? /^P[1-9]\d*$/ : undefined);
      return { ...grade, ...work, pass: grade.pass && readAll && inScope };
    } catch (error) {
      return { ...work, pass: false, error: error.message };
    }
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
