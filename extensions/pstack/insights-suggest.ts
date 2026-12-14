import type { ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import { loadConfig, resolveRole, splitSelector } from './config.ts';

export type SuggestionMetrics = Readonly<Record<string, number>>;
export type InsightsSuggestions = { status: string; rules?: readonly string[] };
const deadline = () => AbortSignal.timeout(15_000);

function boundedResult<T>(result: () => Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const cancelled = () => reject(signal.reason);
    signal.addEventListener('abort', cancelled, { once: true });
    Promise.resolve().then(() => { signal.throwIfAborted(); return result(); })
      .then(resolve, reject).finally(() => signal.removeEventListener('abort', cancelled));
  });
}

function parseRules(response: string): string[] | undefined {
  if (response.length > 4096) return;
  let rules: unknown;
  try { rules = JSON.parse(response); } catch { return; }
  if (!Array.isArray(rules) || rules.length > 5) return;
  const clean: string[] = [];
  for (const rule of rules) {
    if (typeof rule !== 'string' || !rule.trim() || [...rule].length > 240 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>`]/u.test(rule)) return;
    clean.push(rule.trim());
  }
  return clean;
}

export async function suggestInsights(ctx: ExtensionCommandContext, configPath: string, metrics: SuggestionMetrics, timeout = deadline): Promise<InsightsSuggestions> {
  if (!ctx.hasUI) return { status: 'Skipped: suggestions require confirmation UI.' };
  if (!ctx.isIdle()) return { status: 'Skipped: the session is busy.' };
  if (typeof ctx.modelRegistry?.streamSimple !== 'function') return { status: 'Skipped: the host does not support this model request.' };
  try {
    const selections = resolveRole(loadConfig(configPath), ctx, 'judgment and prose');
    const [selection] = selections;
    if (selections.length !== 1 || !selection.selector || selection.blocked) {
      return { status: 'Skipped: the judgment and prose role is blocked, ambiguous, or unavailable.' };
    }
    const selector = splitSelector(selection.selector);
    const model = selector.kind === 'exact' && ctx.modelRegistry.getAvailable().find(model => `${model.provider}/${model.id}` === selector.combinedId);
    if (!model || selector.kind !== 'exact') return { status: 'Skipped: the selected judgment model is unavailable.' };
    if (!await ctx.ui.confirm('Send aggregate insights for suggestions?',
      `Send only aggregate numeric metrics to ${selection.selector}. These counts will leave this machine. No transcript text, samples, paths, or labels will be sent.`)) {
      return { status: 'Skipped: aggregate sharing was declined.' };
    }
    if (!ctx.isIdle()) return { status: 'Skipped: the session became busy before the model request.' };
    const thinking = selector.thinking;
    const reasoning = thinking === 'minimal' || thinking === 'low' || thinking === 'medium' || thinking === 'high' || thinking === 'xhigh' || thinking === 'max' ? thinking : undefined;
    const signal = timeout();
    const response = await boundedResult(() => ctx.modelRegistry.streamSimple(model, {
      systemPrompt: 'Suggest up to five short, general AGENTS.md rules supported by the aggregate counts. They describe all projects, not a specific repository. Return only a JSON array of plain-text strings, or [] if the evidence is insufficient.',
      messages: [{ role: 'user', content: JSON.stringify(metrics), timestamp: Date.now() }],
    }, { signal, maxTokens: 1024, ...(reasoning !== undefined ? { reasoning } : {}) }).result(), signal);
    if (response.stopReason !== 'stop') return { status: 'Skipped: the model request did not complete.' };
    const rules = parseRules(response.content.filter(block => block.type === 'text').map(block => block.text).join(''));
    if (!rules) return { status: 'Skipped: the model response did not match the plain-text rule format.' };
    if (!rules.length) return { status: 'The model proposed no rules.' };
    if (!await ctx.ui.confirm('Include proposed rules in the local report?', rules.map(rule => `• ${rule}`).join('\n'))) {
      return { status: 'Skipped: the proposed rules were declined.' };
    }
    return { status: 'Approved for inclusion in this report only. AGENTS.md was not changed.', rules };
  } catch {
    return { status: 'Skipped: the suggestion request failed, was cancelled, or timed out.' };
  }
}
