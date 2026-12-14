import { isToolCallEventType, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';

export type SleepPollMode = 'off' | 'warn' | 'block';
export type RequestedMode = SleepPollMode | 'invalid';
export type Tools = ReturnType<ExtensionAPI['getAllTools']>;

export type PollMatch =
  | { kind: 'pr-checks'; pr?: string }
  | { kind: 'pr-view'; pr?: string }
  | { kind: 'run-view'; run?: string }
  | { kind: 'probe' }
  | { kind: 'loop' };

export type Availability = 'present' | 'inactive' | 'absent';

export type SleepPollGuard = {
  start(ctx?: ExtensionContext): void;
  status(tools: Tools, active: ReadonlySet<string>): string;
};

const maxCommandBytes = 64 * 1024;
const nonLoopThresholdSeconds = 3;
const loopThresholdSeconds = 1;
const decimalIdPattern = /^\d{1,20}$/;
const durationPattern = /^(\d+(?:\.\d*)?|\.\d+)([smhd])?$/;
const assignmentPattern = /^[A-Za-z_][A-Za-z0-9_]*=/;
const shellPrefixes = new Set(['if', 'then', 'elif', 'else', 'fi', '!', 'time']);
const unitSeconds: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };

type WordToken = {
  kind: 'word';
  bare: string | undefined;
  literal: string | undefined;
  hasDynamic: boolean;
  isArithmetic?: boolean;
};

type Token =
  | WordToken
  | { kind: 'sep'; text: ';' | '&&' | '||' | '|' | '&' | '(' | ')' }
  | { kind: 'newline' }
  | { kind: 'comment'; text: string }
  | { kind: 'redirect' };

type HeredocSpec = { delimiter: string; stripTabs: boolean };

function isHorizontalSpace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r';
}

function isBoundaryChar(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === ';' || ch === '&' || ch === '|' || ch === '<' || ch === '>' || ch === '(' || ch === ')';
}

function skipBacktick(input: string, start: number): number {
  let i = start;
  while (i < input.length) {
    const ch = input[i];
    if (ch === '\\') {
      if (i + 1 >= input.length) return -1;
      i += 2;
      continue;
    }
    if (ch === '`') return i + 1;
    i++;
  }
  return -1;
}

function skipSingleQuoted(input: string, start: number): number {
  const end = input.indexOf("'", start);
  return end === -1 ? -1 : end + 1;
}

function skipDoubleQuoted(input: string, start: number): number {
  let i = start;
  while (i < input.length) {
    const ch = input[i];
    if (ch === '\\') {
      if (i + 1 >= input.length) return -1;
      i += 2;
      continue;
    }
    if (ch === '"') return i + 1;
    if (ch === '$' && input[i + 1] === '(') {
      i = skipParenGroup(input, i + 2);
      if (i === -1) return -1;
      continue;
    }
    if (ch === '$' && input[i + 1] === '{') {
      i = skipBraceGroup(input, i + 2);
      if (i === -1) return -1;
      continue;
    }
    if (ch === '`') {
      i = skipBacktick(input, i + 1);
      if (i === -1) return -1;
      continue;
    }
    i++;
  }
  return -1;
}

function skipParenGroup(input: string, start: number): number {
  let i = start;
  let depth = 1;
  while (i < input.length && depth > 0) {
    const ch = input[i];
    if (ch === '\\') {
      if (i + 1 >= input.length) return -1;
      i += 2;
      continue;
    }
    if (ch === "'") {
      i = skipSingleQuoted(input, i + 1);
      if (i === -1) return -1;
      continue;
    }
    if (ch === '"') {
      i = skipDoubleQuoted(input, i + 1);
      if (i === -1) return -1;
      continue;
    }
    if (ch === '`') {
      i = skipBacktick(input, i + 1);
      if (i === -1) return -1;
      continue;
    }
    if (ch === '#' && (i === start || isBoundaryChar(input[i - 1]))) {
      const nl = input.indexOf('\n', i);
      if (nl === -1) return -1;
      i = nl + 1;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    i++;
  }
  return depth === 0 ? i : -1;
}

function skipBraceGroup(input: string, start: number): number {
  let i = start;
  let depth = 1;
  while (i < input.length && depth > 0) {
    const ch = input[i];
    if (ch === '\\') {
      if (i + 1 >= input.length) return -1;
      i += 2;
      continue;
    }
    if (ch === "'") {
      i = skipSingleQuoted(input, i + 1);
      if (i === -1) return -1;
      continue;
    }
    if (ch === '"') {
      i = skipDoubleQuoted(input, i + 1);
      if (i === -1) return -1;
      continue;
    }
    if (ch === '`') {
      i = skipBacktick(input, i + 1);
      if (i === -1) return -1;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    i++;
  }
  return depth === 0 ? i : -1;
}

function readAnsiCQuoted(input: string, start: number): { text: string; next: number } | undefined {
  let i = start;
  const parts: string[] = [];
  while (i < input.length) {
    const ch = input[i];
    if (ch === '\\') {
      if (i + 1 >= input.length) return undefined;
      parts.push(input[i + 1]);
      i += 2;
      continue;
    }
    if (ch === "'") return { text: parts.join(''), next: i + 1 };
    parts.push(ch);
    i++;
  }
  return undefined;
}

function readWord(input: string, start: number): { token: WordToken; next: number } | undefined {
  let i = start;
  const raw: string[] = [];
  const literal: string[] = [];
  let isBare = true;
  let isLiteral = true;
  let hasDynamic = false;

  while (i < input.length && !isBoundaryChar(input[i])) {
    const ch = input[i];
    if (ch === "'") {
      isBare = false;
      const end = input.indexOf("'", i + 1);
      if (end === -1) return undefined;
      literal.push(input.slice(i + 1, end));
      i = end + 1;
      continue;
    }
    if (ch === '"') {
      isBare = false;
      i++;
      let closed = false;
      while (i < input.length) {
        const inner = input[i];
        if (inner === '\\') {
          if (i + 1 >= input.length) return undefined;
          const esc = input[i + 1];
          if (esc === '\n') {
            i += 2;
            continue;
          }
          if (esc === '"' || esc === '\\' || esc === '$' || esc === '`') {
            literal.push(esc);
          } else {
            literal.push('\\', esc);
          }
          i += 2;
          continue;
        }
        if (inner === '"') {
          i++;
          closed = true;
          break;
        }
        if (inner === '$') {
          isLiteral = false;
          hasDynamic = true;
          if (input[i + 1] === '(') {
            const next = skipParenGroup(input, i + 2);
            if (next === -1) return undefined;
            i = next;
          } else if (input[i + 1] === '{') {
            const next = skipBraceGroup(input, i + 2);
            if (next === -1) return undefined;
            i = next;
          } else {
            i++;
          }
          continue;
        }
        if (inner === '`') {
          isLiteral = false;
          hasDynamic = true;
          const next = skipBacktick(input, i + 1);
          if (next === -1) return undefined;
          i = next;
          continue;
        }
        literal.push(inner);
        i++;
      }
      if (!closed) return undefined;
      continue;
    }
    if (ch === '$' && input[i + 1] === "'") {
      isBare = false;
      const res = readAnsiCQuoted(input, i + 2);
      if (!res) return undefined;
      literal.push(res.text);
      i = res.next;
      continue;
    }
    if (ch === '\\') {
      isBare = false;
      if (i + 1 >= input.length) return undefined;
      const esc = input[i + 1];
      if (esc === '\n') {
        i += 2;
        continue;
      }
      literal.push(esc);
      i += 2;
      continue;
    }
    if (ch === '$') {
      isBare = false;
      isLiteral = false;
      hasDynamic = true;
      if (input[i + 1] === '(') {
        const next = skipParenGroup(input, i + 2);
        if (next === -1) return undefined;
        i = next;
      } else if (input[i + 1] === '{') {
        const next = skipBraceGroup(input, i + 2);
        if (next === -1) return undefined;
        i = next;
      } else {
        i++;
      }
      continue;
    }
    if (ch === '`') {
      isBare = false;
      isLiteral = false;
      hasDynamic = true;
      const next = skipBacktick(input, i + 1);
      if (next === -1) return undefined;
      i = next;
      continue;
    }
    raw.push(ch);
    literal.push(ch);
    i++;
  }

  const lit = isLiteral ? literal.join('') : undefined;
  return {
    token: {
      kind: 'word',
      bare: isBare ? raw.join('') : undefined,
      literal: lit,
      hasDynamic,
    },
    next: i,
  };
}

function skipArithmetic(input: string, start: number): number {
  let i = start + 2;
  let depth = 2;
  while (i < input.length && depth > 0) {
    const ch = input[i];
    if (ch === '\\') {
      if (i + 1 >= input.length) return -1;
      i += 2;
      continue;
    }
    if (ch === "'") {
      i = skipSingleQuoted(input, i + 1);
      if (i === -1) return -1;
      continue;
    }
    if (ch === '"') {
      i = skipDoubleQuoted(input, i + 1);
      if (i === -1) return -1;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    i++;
  }
  return depth === 0 ? i : -1;
}

function consumeHeredocs(input: string, start: number, heredocs: HeredocSpec[]): number {
  let i = start;
  for (const spec of heredocs) {
    let found = false;
    while (i < input.length) {
      const nl = input.indexOf('\n', i);
      const end = nl === -1 ? input.length : nl;
      let line = input.slice(i, end);
      if (spec.stripTabs) line = line.replace(/^\t+/, '');
      i = nl === -1 ? input.length : nl + 1;
      if (line === spec.delimiter) {
        found = true;
        break;
      }
    }
    if (!found) return -1;
  }
  heredocs.length = 0;
  return i;
}

function redirectPrefixLength(input: string, start: number): number {
  let j = start;
  while (j < input.length && input[j] >= '0' && input[j] <= '9') j++;
  if (j === start || j >= input.length) return 0;
  return input[j] === '<' || input[j] === '>' ? j - start : 0;
}

function tokenize(input: string): Token[] | undefined {
  const tokens: Token[] = [];
  const heredocs: HeredocSpec[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (isHorizontalSpace(ch)) {
      i++;
      continue;
    }
    if (ch === '\\' && input[i + 1] === '\n') {
      i += 2;
      continue;
    }
    if (ch === '\n') {
      tokens.push({ kind: 'newline' });
      i++;
      if (heredocs.length > 0) {
        i = consumeHeredocs(input, i, heredocs);
        if (i === -1) return undefined;
      }
      continue;
    }
    if (ch === '#') {
      const nl = input.indexOf('\n', i);
      const end = nl === -1 ? input.length : nl;
      tokens.push({ kind: 'comment', text: input.slice(i + 1, end) });
      i = end;
      continue;
    }
    if (ch === '(' && input[i + 1] === '(') {
      const next = skipArithmetic(input, i);
      if (next === -1) return undefined;
      tokens.push({ kind: 'word', bare: undefined, literal: undefined, hasDynamic: true, isArithmetic: true });
      i = next;
      continue;
    }
    if (ch === ';' && input[i + 1] === ';') {
      tokens.push({ kind: 'sep', text: ';' });
      i += 2;
      continue;
    }
    if (ch === ';') {
      tokens.push({ kind: 'sep', text: ';' });
      i++;
      continue;
    }
    if (ch === '|' && input[i + 1] === '|') {
      tokens.push({ kind: 'sep', text: '||' });
      i += 2;
      continue;
    }
    if (ch === '|') {
      tokens.push({ kind: 'sep', text: '|' });
      i++;
      continue;
    }
    if (ch === '&' && input[i + 1] === '&') {
      tokens.push({ kind: 'sep', text: '&&' });
      i += 2;
      continue;
    }
    if (ch === '&' && input[i + 1] === '>') {
      i += input[i + 2] === '>' ? 3 : 2;
      while (i < input.length && isHorizontalSpace(input[i])) i++;
      if (i >= input.length || isBoundaryChar(input[i])) return undefined;
      const target = readWord(input, i);
      if (!target) return undefined;
      tokens.push({ kind: 'redirect' });
      i = target.next;
      continue;
    }
    if (ch === '&') {
      tokens.push({ kind: 'sep', text: '&' });
      i++;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ kind: 'sep', text: ch });
      i++;
      continue;
    }

    const fdPrefix = redirectPrefixLength(input, i);
    const rStart = i + fdPrefix;
    const rCh = input[rStart];
    if ((rCh === '<' || rCh === '>') && input[rStart + 1] !== '(') {
      if (rCh === '<' && input[rStart + 1] === '<' && input[rStart + 2] === '<') {
        i = rStart + 3;
        while (i < input.length && isHorizontalSpace(input[i])) i++;
        if (i >= input.length || isBoundaryChar(input[i])) return undefined;
        const target = readWord(input, i);
        if (!target) return undefined;
        tokens.push({ kind: 'redirect' });
        i = target.next;
        continue;
      }
      if (rCh === '<' && input[rStart + 1] === '<') {
        const stripTabs = input[rStart + 2] === '-';
        i = rStart + (stripTabs ? 3 : 2);
        while (i < input.length && isHorizontalSpace(input[i])) i++;
        if (i >= input.length || isBoundaryChar(input[i])) return undefined;
        const delim = readWord(input, i);
        if (!delim || delim.token.literal === undefined || delim.token.hasDynamic) return undefined;
        heredocs.push({ delimiter: delim.token.literal, stripTabs });
        tokens.push({ kind: 'redirect' });
        i = delim.next;
        continue;
      }
      let opLen = 1;
      const nextCh = input[rStart + 1];
      if ((rCh === '>' && (nextCh === '>' || nextCh === '|' || nextCh === '&')) ||
          (rCh === '<' && (nextCh === '&' || nextCh === '>'))) {
        opLen = 2;
      }
      i = rStart + opLen;
      while (i < input.length && isHorizontalSpace(input[i])) i++;
      if (i >= input.length || isBoundaryChar(input[i])) return undefined;
      const target = readWord(input, i);
      if (!target) return undefined;
      tokens.push({ kind: 'redirect' });
      i = target.next;
      continue;
    }

    const word = readWord(input, i);
    if (!word) return undefined;
    tokens.push(word.token);
    i = word.next;
  }

  if (heredocs.length > 0) return undefined;
  return tokens;
}

function hasAllowSleepComment(tokens: readonly Token[]): boolean {
  for (let i = tokens.length - 1; i >= 0; i--) {
    const token = tokens[i];
    if (token.kind === 'newline') continue;
    return token.kind === 'comment' && token.text.trim() === 'pstack:allow-sleep';
  }
  return false;
}

function parseDurationSeconds(arg: string | undefined): number | undefined {
  if (arg === undefined) return undefined;
  const match = durationPattern.exec(arg);
  if (!match) return undefined;
  const num = Number(match[1]);
  const scale = match[2] ? unitSeconds[match[2]] : 1;
  const total = num * scale;
  return Number.isFinite(total) ? total : undefined;
}

function analyzeSleepArgs(args: readonly WordToken[]): { seconds?: number; dynamic: boolean } | undefined {
  let index = 0;
  if (args[0]?.literal === '--') index = 1;
  if (index >= args.length) return undefined;
  let total = 0;
  let dynamic = false;
  for (let i = index; i < args.length; i++) {
    const arg = args[i];
    if (arg.hasDynamic) {
      dynamic = true;
      continue;
    }
    const seconds = parseDurationSeconds(arg.literal);
    if (seconds === undefined) return undefined;
    total += seconds;
  }
  if (!Number.isFinite(total)) return undefined;
  return dynamic ? { dynamic: true } : { seconds: total, dynamic: false };
}

function extractShellWrapperScript(words: readonly WordToken[]): string | undefined {
  for (let i = 1; i < words.length; i++) {
    const w = words[i].literal;
    if (w === undefined || w === '--' || !w.startsWith('-')) return undefined;
    if (w === '-o' || w === '+o') {
      i++;
      continue;
    }
    if (/^-[a-zA-Z]*c$/.test(w)) {
      return words[i + 1]?.literal;
    }
  }
  return undefined;
}

const kubectlValueFlags = new Set(['-n', '--namespace', '--context', '--kubeconfig', '--cluster', '--user', '-s', '--server', '--token', '-l', '--selector', '--as', '--as-group', '-o', '--output']);

function classifyProbe(words: readonly WordToken[]): PollMatch | undefined {
  const head = words[0]?.literal;
  if (head === 'gh') {
    const sub1 = words[1]?.literal;
    const sub2 = words[2]?.literal;
    if (sub1 === 'pr' && sub2 === 'checks') {
      const pr = words[3]?.literal;
      return pr && decimalIdPattern.test(pr) ? { kind: 'pr-checks', pr } : { kind: 'pr-checks' };
    }
    if (sub1 === 'pr' && sub2 === 'view') {
      const pr = words[3]?.literal;
      return pr && decimalIdPattern.test(pr) ? { kind: 'pr-view', pr } : { kind: 'pr-view' };
    }
    if (sub1 === 'run' && sub2 === 'view') {
      const run = words[3]?.literal;
      return run && decimalIdPattern.test(run) ? { kind: 'run-view', run } : { kind: 'run-view' };
    }
    if ((sub1 === 'run' && sub2 === 'list') || (sub1 === 'pr' && sub2 === 'status')) {
      return { kind: 'probe' };
    }
    return undefined;
  }
  if (head === 'kubectl') {
    for (let i = 1; i < words.length; i++) {
      const arg = words[i].literal;
      if (arg === undefined || arg === '--') return undefined;
      if (arg.startsWith('-')) {
        if (!arg.includes('=') && kubectlValueFlags.has(arg)) i++;
        continue;
      }
      if (arg === 'get') return { kind: 'probe' };
      if (arg === 'rollout' && words[i + 1]?.literal === 'status') return { kind: 'probe' };
      return undefined;
    }
    return undefined;
  }
  if (head === 'curl' || head === 'ps' || head === 'pgrep') {
    return { kind: 'probe' };
  }
  return undefined;
}

type SepKind = 'newline' | ';' | '&&' | 'other';

function isValidContinuationSep(seps: readonly SepKind[]): boolean {
  if (seps.length === 0 || seps.includes('other')) return false;
  return seps.filter(sep => sep === ';' || sep === '&&').length <= 1;
}

function detectBounded(command: string, depth: number, inOuterLoop: boolean): PollMatch | undefined {
  if (typeof command !== 'string' || Buffer.byteLength(command, 'utf8') > maxCommandBytes) return undefined;
  const tokens = tokenize(command);
  if (!tokens) return undefined;
  if (hasAllowSleepComment(tokens)) return undefined;

  const loopStack: Array<{ phase: 'cond' | 'body'; firstSleepPos?: number }> = [];
  const candidates: Array<{ pos: number; match: PollMatch }> = [];
  let parenDepth = 0;
  let braceDepth = 0;
  let inForHeader = false;
  let atCommandStart = true;
  let currentWords: WordToken[] = [];
  let currentStartPos = 0;
  let lastSleep: { pos: number; seconds?: number } | undefined;
  let sepsSinceSleep: SepKind[] = [];
  let prevWasArithmetic = false;

  const finishSimpleCommand = () => {
    if (currentWords.length === 0) return;
    const words = currentWords;
    const pos = currentStartPos;
    currentWords = [];

    const head = words[0].literal;
    if (head === 'sleep' || head === '/bin/sleep' || head === '/usr/bin/sleep') {
      const parsed = analyzeSleepArgs(words.slice(1));
      if (parsed) {
        if (loopStack.length > 0) {
          if (parsed.dynamic || (parsed.seconds !== undefined && parsed.seconds >= loopThresholdSeconds)) {
            const top = loopStack.at(-1)!;
            if (top.firstSleepPos === undefined) top.firstSleepPos = pos;
          }
        } else if (inOuterLoop) {
          if (parsed.dynamic || (parsed.seconds !== undefined && parsed.seconds >= loopThresholdSeconds)) {
            candidates.push({ pos, match: { kind: 'loop' } });
          }
        } else if (!parsed.dynamic && parsed.seconds !== undefined && parsed.seconds >= nonLoopThresholdSeconds) {
          lastSleep = { pos, seconds: parsed.seconds };
          sepsSinceSleep = [];
          return;
        }
      }
      lastSleep = undefined;
      sepsSinceSleep = [];
      return;
    }

    if (lastSleep && isValidContinuationSep(sepsSinceSleep)) {
      const probe = classifyProbe(words);
      if (probe) {
        candidates.push({ pos: lastSleep.pos, match: probe });
      }
    }

    lastSleep = undefined;
    sepsSinceSleep = [];

    if (depth === 0 && (head === 'bash' || head === '/bin/bash' || head === 'sh' || head === '/bin/sh')) {
      const script = extractShellWrapperScript(words);
      if (script !== undefined) {
        const innerMatch = detectBounded(script, 1, loopStack.length > 0 || inOuterLoop);
        if (innerMatch) {
          if (loopStack.length > 0 && innerMatch.kind === 'loop') {
            const top = loopStack.at(-1)!;
            if (top.firstSleepPos === undefined) top.firstSleepPos = pos;
          } else {
            candidates.push({ pos, match: innerMatch });
          }
        }
      }
    }
  };

  for (let idx = 0; idx < tokens.length; idx++) {
    const token = tokens[idx];
    if (token.kind === 'comment' || token.kind === 'redirect') continue;

    if (token.kind === 'newline' || token.kind === 'sep') {
      finishSimpleCommand();
      if (inForHeader && (token.kind === 'newline' || token.text === ';')) {
        inForHeader = false;
      }
      if (token.kind === 'sep' && token.text === '(') {
        parenDepth++;
        lastSleep = undefined;
      } else if (token.kind === 'sep' && token.text === ')') {
        if (parenDepth === 0) return undefined;
        parenDepth--;
        lastSleep = undefined;
      }
      if (lastSleep) {
        const sepKind: SepKind = token.kind === 'newline'
          ? 'newline'
          : token.text === ';' || token.text === '&&'
            ? token.text
            : 'other';
        sepsSinceSleep.push(sepKind);
      }
      atCommandStart = true;
      prevWasArithmetic = false;
      continue;
    }

    if (inForHeader) {
      if (token.bare === 'do' && prevWasArithmetic) {
        inForHeader = false;
      } else {
        prevWasArithmetic = Boolean(token.isArithmetic);
        continue;
      }
    }
    prevWasArithmetic = false;

    if (atCommandStart) {
      const bare = token.bare;
      if (bare && assignmentPattern.test(bare)) {
        continue;
      }
      if (bare === 'for') {
        loopStack.push({ phase: 'cond' });
        inForHeader = true;
        lastSleep = undefined;
        sepsSinceSleep = [];
        continue;
      }
      if (bare === 'while' || bare === 'until') {
        loopStack.push({ phase: 'cond' });
        lastSleep = undefined;
        sepsSinceSleep = [];
        continue;
      }
      if (bare === 'do') {
        const top = loopStack.at(-1);
        if (!top || top.phase !== 'cond') return undefined;
        top.phase = 'body';
        lastSleep = undefined;
        sepsSinceSleep = [];
        continue;
      }
      if (bare === 'done') {
        const popped = loopStack.pop();
        if (!popped || popped.phase !== 'body') return undefined;
        if (popped.firstSleepPos !== undefined) {
          candidates.push({ pos: popped.firstSleepPos, match: { kind: 'loop' } });
        }
        lastSleep = undefined;
        sepsSinceSleep = [];
        continue;
      }
      if (bare === '{') {
        braceDepth++;
        lastSleep = undefined;
        sepsSinceSleep = [];
        continue;
      }
      if (bare === '}') {
        if (braceDepth === 0) return undefined;
        braceDepth--;
        lastSleep = undefined;
        sepsSinceSleep = [];
        continue;
      }
      if (bare && shellPrefixes.has(bare)) {
        lastSleep = undefined;
        sepsSinceSleep = [];
        continue;
      }
      atCommandStart = false;
      currentStartPos = idx;
      currentWords.push(token);
    } else {
      currentWords.push(token);
    }
  }

  finishSimpleCommand();
  if (loopStack.length !== 0 || parenDepth !== 0 || braceDepth !== 0 || inForHeader) return undefined;
  if (candidates.length === 0) return undefined;
  candidates.sort((a, b) => a.pos - b.pos);
  return candidates[0].match;
}

export function detectSleepPoll(command: string): PollMatch | undefined {
  return detectBounded(command, 0, false);
}

export function monitorAvailability(tools: Tools, active: ReadonlySet<string>): Availability {
  const monitor = tools.find(tool => tool.name === 'MonitorCreate');
  if (!monitor) return 'absent';
  if (monitor.exposure === 'hidden' || !active.has('MonitorCreate')) return 'inactive';
  return 'present';
}

function formatGuidance(match: PollMatch): string {
  const onDone = 'Inspect the completed checks and continue.';
  if (match.kind === 'pr-checks') {
    const command = match.pr ? `gh pr checks ${match.pr} --watch --interval 10` : 'gh pr checks --watch --interval 10';
    const payload = JSON.stringify({ command, onDone, timeout: 0 });
    return `Shell sleep polling detected. Use MonitorCreate(${payload}) and end the turn. For a real fixed delay, append \`# pstack:allow-sleep\`.`;
  }
  if (match.kind === 'pr-view') {
    const command = match.pr ? `gh pr checks ${match.pr} --watch --interval 10` : 'gh pr checks --watch --interval 10';
    const payload = JSON.stringify({ command, onDone, timeout: 0 });
    return `Shell sleep polling detected. For a CI wait example, use MonitorCreate(${payload}) and end the turn (replace the command if waiting for other PR metadata). For a real fixed delay, append \`# pstack:allow-sleep\`.`;
  }
  if (match.kind === 'run-view' && match.run) {
    const payload = JSON.stringify({ command: `gh run watch ${match.run} --exit-status --interval 10`, onDone, timeout: 0 });
    return `Shell sleep polling detected. Use MonitorCreate(${payload}) and end the turn. For a real fixed delay, append \`# pstack:allow-sleep\`.`;
  }
  const payload = JSON.stringify({ command: 'gh pr checks --watch --interval 10', onDone, timeout: 0 });
  return `Shell sleep polling detected. Example: MonitorCreate(${payload}) and end the turn (substitute the appropriate completion command). For a real fixed delay, append \`# pstack:allow-sleep\`.`;
}

export function registerSleepPoll(
  pi: ExtensionAPI,
  report?: (ctx: ExtensionContext, text: string, error?: boolean) => void,
): SleepPollGuard {
  pi.registerFlag('pstack-no-sleep-poll', {
    type: 'string',
    default: 'off',
    description: 'Guard Bash sleep polling: off, warn or block; requires active pi-loop monitors',
  });

  const state = {
    requested: 'off' as RequestedMode,
    intercepted: 0,
    pending: new Map<string, PollMatch>(),
    closed: false,
    loggedFailure: false,
  };

  const logFailureOnce = () => {
    if (state.loggedFailure) return;
    state.loggedFailure = true;
    process.stderr.write('pi-mstack: sleep-poll guard failed open.\n');
  };

  const clearPending = () => {
    state.pending.clear();
  };

  pi.on('turn_end', clearPending);
  pi.on('agent_settled', clearPending);
  pi.on('session_tree', clearPending);
  pi.on('session_shutdown', () => {
    state.pending.clear();
    state.intercepted = 0;
    state.closed = true;
  });

  pi.on('tool_call', event => {
    try {
      if (state.closed) return undefined;
      if (state.requested !== 'warn' && state.requested !== 'block') return undefined;
      if (!isToolCallEventType('bash', event)) return undefined;
      const command = event.input?.command;
      if (typeof command !== 'string') return undefined;
      if (monitorAvailability(pi.getAllTools(), new Set(pi.getActiveTools())) !== 'present') return undefined;
      const match = detectSleepPoll(command);
      if (!match) return undefined;
      if (state.requested === 'block') {
        state.intercepted += 1;
        return { block: true, reason: formatGuidance(match) };
      }
      state.pending.set(event.toolCallId, match);
      return undefined;
    } catch {
      logFailureOnce();
      return undefined;
    }
  });

  pi.on('tool_result', event => {
    try {
      if (state.closed) return undefined;
      if (state.requested !== 'warn') return undefined;
      if (event.toolName !== 'bash') return undefined;
      const match = state.pending.get(event.toolCallId);
      if (!match) return undefined;
      state.pending.delete(event.toolCallId);
      state.intercepted += 1;
      const existingContent = Array.isArray(event.content) ? event.content : [];
      return {
        content: [
          ...existingContent,
          { type: 'text', text: `\n\n[pi-mstack] ${formatGuidance(match)}` },
        ],
        ...(event.structuredContent === undefined
          ? {}
          : { structuredContent: event.structuredContent }),
      };
    } catch {
      logFailureOnce();
      return undefined;
    }
  });

  return {
    start(ctx?: ExtensionContext) {
      state.closed = false;
      state.intercepted = 0;
      state.pending.clear();
      const raw = pi.getFlag('pstack-no-sleep-poll');
      if (raw === undefined || raw === 'off') {
        state.requested = 'off';
      } else if (raw === 'warn' || raw === 'block') {
        state.requested = raw;
      } else {
        state.requested = 'invalid';
        if (ctx) {
          report?.(ctx, 'Invalid --pstack-no-sleep-poll value; expected off, warn, or block. Sleep-poll guard disabled.', true);
        }
      }
    },
    status(tools: Tools, active: ReadonlySet<string>): string {
      const availability = monitorAvailability(tools, active);
      const effective = (state.requested === 'warn' || state.requested === 'block') && availability === 'present'
        ? state.requested
        : 'off';
      return `Sleep-poll guard: requested ${state.requested}; effective ${effective}; monitors ${availability}; intercepted ${state.intercepted} this session.`;
    },
  };
}
