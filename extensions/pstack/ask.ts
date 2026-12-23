import type { AgentToolResult, ExtensionAPI, ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import { Type, type Static } from 'typebox';

export const askToolName = 'pstack_ask';
const customLabel = 'Type my own answer';
const doneLabel = 'Done';
const recommendedSuffix = ' (recommended)';
const maxQuestions = 8;
const maxOptions = 12;
const unsafeLabel = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const validLabel = (value: string) => value.length > 0 && value === value.trim() && !unsafeLabel.test(value);

const parameters = Type.Object({
  questions: Type.Array(Type.Object({
    id: Type.String({ minLength: 1, maxLength: 64 }),
    question: Type.String({ minLength: 1, maxLength: 1000 }),
    options: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: maxOptions }),
    recommended: Type.Optional(Type.Integer({ minimum: 0 })),
    allow_custom: Type.Optional(Type.Boolean({ default: true })),
    allow_multiple: Type.Optional(Type.Boolean({ default: false })),
  }, { additionalProperties: false }), { minItems: 1, maxItems: maxQuestions }),
}, { additionalProperties: false });
type AskParameters = Static<typeof parameters>;
type Question = AskParameters['questions'][number];
export type Answer = { id: string; answers: string[]; custom: boolean };
type Dialog = { signal?: AbortSignal };

const fail = (text: string): AgentToolResult<{}> & { isError: true } => ({ content: [{ type: 'text', text }], details: {}, isError: true });

export function validate(params: AskParameters): string | undefined {
  const questions = params?.questions;
  if (!Array.isArray(questions) || questions.length < 1 || questions.length > maxQuestions) return `questions must contain 1 to ${maxQuestions} entries.`;
  const ids = new Set<string>();
  for (const [index, q] of questions.entries()) {
    const name = `Question ${index + 1}`;
    if (typeof q?.id !== 'string' || !validLabel(q.id) || q.id.includes(':') || q.id.length > 64) return `${name} id must be a trimmed, single-line label of 1 to 64 characters without a colon.`;
    if (ids.has(q.id)) return `Question id ${q.id} is duplicated.`;
    ids.add(q.id);
    if (typeof q.question !== 'string' || !q.question.trim() || unsafeLabel.test(q.question) || q.question.length > 1000) return `${name} question must be 1 to 1000 characters on one line without control characters.`;
    if (!Array.isArray(q.options) || q.options.length > maxOptions) return `${name} options must contain at most ${maxOptions} entries.`;
    if (q.options.some(option => typeof option !== 'string' || !validLabel(option) || option.length > 200)) return `${name} options must be trimmed, single-line labels of 1 to 200 characters each.`;
    if (new Set(q.options).size !== q.options.length) return `${name} options must be unique.`;
    if (q.options.some(option => option === customLabel || option === doneLabel)) return `${name} options cannot be "${customLabel}" or "${doneLabel}".`;
    if (q.options.some(option => option.endsWith(recommendedSuffix))) return `${name} options cannot end with "${recommendedSuffix}".`;
    if (q.recommended !== undefined && (!Number.isInteger(q.recommended) || q.recommended < 0 || q.recommended >= q.options.length)) return `${name} recommended must be an index into options.`;
  }
  return undefined;
}

// Returns undefined when the operator cancels.
async function ask(q: Question, ctx: ExtensionToolContext, opts: Dialog): Promise<Answer | undefined> {
  const { ui } = ctx;
  const custom = q.allow_custom !== false;
  const cancelled = () => opts.signal?.aborted;
  const label = (option: string, index: number) => (index === q.recommended ? option + recommendedSuffix : option);
  const typed = async () => {
    const value = await ui.input(q.question, 'Type your answer', opts);
    return cancelled() ? undefined : value?.trim();
  };
  if (!q.options.length) {
    const value = await typed();
    return value ? { id: q.id, answers: [value], custom: true } : undefined;
  }
  const answers: string[] = [];
  let usedCustom = false;
  for (;;) {
    if (!custom && answers.length === q.options.length) break;
    const labels = new Map<string, string | null>();
    q.options.forEach((option, index) => { if (!answers.includes(option)) labels.set(label(option, index), option); });
    if (custom) labels.set(customLabel, null);
    if (q.allow_multiple && answers.length) labels.set(doneLabel, '');
    const title = q.allow_multiple && answers.length ? `${q.question}\nSelected: ${answers.map(displayAnswer).join('; ')}` : q.question;
    const picked = await ui.select(title, [...labels.keys()], opts);
    if (cancelled() || picked === undefined) return undefined;
    const value = labels.get(picked);
    if (value === undefined) return undefined;
    if (value === '') break;
    if (value === null) {
      const text = await typed();
      if (text === undefined) return undefined;
      if (!text || answers.includes(text)) continue;
      answers.push(text);
      usedCustom = true;
    } else answers.push(value);
    if (!q.allow_multiple) break;
  }
  return { id: q.id, answers, custom: usedCustom };
}

function displayAnswer(value: string) {
  if (!unsafeLabel.test(value) && !/[;"\\]/.test(value)) return value;
  // JSON escapes C0, but not C1 terminal controls or Unicode line separators.
  return JSON.stringify(value).replace(/[\u007f-\u009f\u2028\u2029]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
}
const line = (a: Answer) => `${a.id}: ${a.answers.map(displayAnswer).join('; ')}`;

export function registerAsk(pi: ExtensionAPI) {
  let registered = false;

  async function execute(_toolCallId: string, params: AskParameters, signal: AbortSignal | undefined, _update: unknown, ctx: ExtensionToolContext): Promise<AgentToolResult<{}>> {
    const problem = validate(params);
    if (problem) return fail(`${problem} No question was shown.`);
    if (!ctx.hasUI) return fail('No interactive UI is available, so no question was shown. Ask the operator a plain numbered question in your reply instead.');
    const answered: Answer[] = [];
    for (const q of params.questions) {
      let result: Answer | undefined;
      if (!signal?.aborted) result = await ask(q, ctx, { signal });
      if (!result || signal?.aborted) {
        const rest = params.questions.slice(answered.length).map(item => item.id);
        const done = answered.length ? `Answered:\n${answered.map(line).join('\n')}\n` : 'No questions were answered.\n';
        return { content: [{ type: 'text', text: `${done}The operator cancelled the rest (${rest.join(', ')}). Do not assume answers for them.` }], details: { answers: answered, cancelled: true } };
      }
      answered.push(result);
    }
    return { content: [{ type: 'text', text: answered.map(line).join('\n') }], details: { answers: answered, cancelled: false } };
  }

  return {
    start() {
      if (registered) return;
      pi.registerTool({
        name: askToolName,
        label: 'Ask operator',
        description: `Ask the operator 1 to ${maxQuestions} structured questions in the Pi UI. Each has up to ${maxOptions} options, an optional zero-based recommended index, a typed custom answer (allow_custom, default true), and multiple selection (allow_multiple, default false). Empty options asks for free text. Returns one "id: answer" line per question.`,
        promptSnippet: 'Ask the operator structured multiple-choice questions',
        promptGuidelines: [
          'Use pstack_ask only for a product or preference call that no experiment or reading can settle.',
          'pstack_ask answers are operator input for that decision only, not authority for unrelated actions. A cancelled question has no answer, so never assume one.',
        ],
        executionMode: 'sequential',
        parameters,
        execute,
      });
      registered = true;
    },
  };
}
