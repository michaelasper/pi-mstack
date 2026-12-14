import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, realpath, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import { createInsights, renderInsights } from './insights-metrics.ts';
import { counts, scanTranscripts } from './insights-store.ts';
import { suggestInsights, type InsightsSuggestions } from './insights-suggest.ts';

const usage = 'Usage: /pstack insights [--days N] [--samples] [--suggest]; N must be 1–3650.';
const dayMs = 24 * 60 * 60 * 1000;
export type InsightsOptions = Readonly<{ days: number; samples: boolean; suggest: boolean }>;
export function parseInsightsArgs(args: string): InsightsOptions | undefined {
  const tokens = args.trim() ? args.trim().split(/\s+/) : [];
  let days = 30, samples = false, suggest = false;
  const seen = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (seen.has(token)) return;
    seen.add(token);
    if (token === '--days') {
      if (!/^\d+$/.test(tokens[i + 1] ?? '')) return;
      days = Number(tokens[++i]);
      if (days < 1 || days > 3650) return;
    } else if (token === '--samples') samples = true;
    else if (token === '--suggest') suggest = true;
    else return;
  }
  return { days, samples, suggest };
}

async function reportDirectory(agentDir: string) {
  if (!(await lstat(agentDir)).isDirectory()) throw Error('Unsafe agent directory');
  let directory = await realpath(agentDir);
  for (const part of ['pstack', 'insights']) {
    directory = join(directory, part);
    try { await mkdir(directory, { mode: 0o700 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    if (!(await lstat(directory)).isDirectory() || await realpath(directory) !== directory) throw Error('Unsafe report directory');
  }
  return directory;
}

async function publish(directory: string, throughMs: number, markdown: string) {
  if (await realpath(directory) !== directory) throw Error('Unsafe report directory');
  const path = join(directory, `${new Date(throughMs).toISOString().replaceAll(':', '-')}-${randomUUID()}.md`);
  const fd = await open(path, 'wx', 0o600);
  try {
    try { await fd.writeFile(markdown, 'utf8'); }
    finally { await fd.close(); }
  } catch (error) {
    await unlink(path);
    throw error;
  }
  return path;
}

type Notify = (message: string, error?: boolean) => void;
export async function runInsights(args: string, ctx: ExtensionCommandContext, agentDir: string, notify: Notify, clock = Date.now) {
  const options = parseInsightsArgs(args);
  if (!options) { notify(usage, true); return; }
  if (options.suggest && !ctx.isIdle()) { notify('Insights suggestions refused while the agent is busy. Run without --suggest for the local report.', true); return; }
  agentDir = resolve(agentDir);
  const throughMs = clock();
  const diagnostics = counts();
  const aggregate = createInsights({ fromMs: throughMs - options.days * dayMs, throughMs }, options.samples, diagnostics);
  try {
    if (!(await lstat(agentDir)).isDirectory()) throw Error('Unsafe agent directory');
    for await (const session of scanTranscripts(join(agentDir, 'sessions'), diagnostics)) aggregate.add(session);
  } catch { notify('Insights could not safely read the local session store. No report was written.', true); return; }
  const report = aggregate.finish();
  const { sessions, launchOutcomes, workerReads } = report;
  try {
    const directory = await reportDirectory(agentDir);
    let suggestions: InsightsSuggestions | undefined;
    if (options.suggest) suggestions = await suggestInsights(ctx, join(agentDir, 'pstack', 'models.json'), {
      parentSessions: sessions.parents, childSessions: sessions.children, modeOnSessions: sessions.modeOn,
      modeOnSessionsWithPlaybook: sessions.modeOnWithPlaybook, neverOpenedPlaybooks: report.neverOpened.length,
      failedLaunchRequests: launchOutcomes.failed, acceptedLaunchRequests: launchOutcomes.accepted,
      unresolvedLaunchRequests: launchOutcomes.unresolved, laterFailedRuns: report.laterChildFailures,
      retriesByOmissionOrSubstitution: report.retryByOmissionOrSub, roleMismatches: report.adherence.mismatch,
      omittedRoleSelectors: report.adherence.omitted, blockedRoleSelections: report.adherence.blocked,
      repeatedWorkerReads: workerReads.repeated, totalWorkerReads: workerReads.total, bashTimeouts: report.bashTimeouts,
      sleepPolls: report.sleepPolls, corrections: report.corrections, compactions: report.compactions, aborts: report.aborts,
      matchedToolErrors: Object.values(report.tools).reduce((sum, tool) => sum + tool.errors, 0),
      matchedToolResults: Object.values(report.tools).reduce((sum, tool) => sum + tool.results, 0),
      identicalToolRetries: Object.values(report.tools).reduce((sum, tool) => sum + tool.retries, 0),
    });
    const path = await publish(directory, throughMs, renderInsights(report, suggestions));
    const expected = new Set(['sessions directory absent', 'deduplicated fork entries', 'unrelated JSONL files', 'nested tool records']);
    const partial = Object.keys(diagnostics).some(key => !expected.has(key));
    notify(`Insights: ${sessions.parents + sessions.children} sessions. Private report: ${path.replace(/[\p{Cc}\p{Cf}]/gu, '')}${partial ? '\nPartial evidence; see coverage diagnostics.' : ''}`);
  } catch { notify('Insights could not safely write the private report. Session data was not changed.', true); }
}
