import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

export type AgentDeclaration = {
  file: string;
  name: string;
  tools: readonly string[];
  toolsDeclared: boolean;
  extensions: readonly string[];
};

export type ToolSnapshot = {
  name: string;
  exposure?: string;
};

export type AgentToolCheck =
  | {
      kind: 'checked';
      agent: AgentDeclaration;
      unresolved: readonly string[];
      inactive: readonly string[];
      unverified: readonly string[];
      missingExtensions: readonly string[];
    }
  | {
      kind: 'unavailable';
      file: string;
      reason: 'inventory' | 'read' | 'frontmatter' | 'tools';
    };

class AgentParseError extends Error {
  readonly reason: 'frontmatter' | 'tools';
  constructor(reason: 'frontmatter' | 'tools', message: string) {
    super(message);
    this.reason = reason;
  }
}

const NAME_LIST_KEYS = new Set(['tools', 'excludeTools', 'extensions', 'subagentOnlyExtensions']);
const NON_TOOL_SCALARS = new Set(['true', 'false', 'null']);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function foldBlock(block: string): string {
  let folded = '';
  let hasContent = false;
  let previousIndented = false;
  let blankLines = 0;
  for (const line of block.split('\n')) {
    const current = line.trimEnd();
    if (current.trim() === '') {
      if (hasContent) blankLines++;
      continue;
    }
    const indented = current.length > current.trimStart().length;
    if (hasContent) {
      if (blankLines > 0) folded += '\n'.repeat(blankLines + (previousIndented || indented ? 1 : 0));
      else folded += previousIndented || indented ? '\n' : ' ';
    }
    folded += current;
    hasContent = true;
    previousIndented = indented;
    blankLines = 0;
  }
  return folded.trim();
}

function flushBlockLines(blockLines: string[], folded: boolean, literal: boolean): string {
  let lines = blockLines;
  if (!folded && !literal) {
    let lastNonBlank = -1;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].trim() !== '') {
        lastNonBlank = i;
        break;
      }
    }
    const end = lines.indexOf('', lastNonBlank + 1);
    const firstNonEmpty = lines.findIndex(line => line !== '');
    lines = firstNonEmpty < 0 ? [] : lines.slice(firstNonEmpty, end < 0 ? lines.length : end);
  }
  const rawBlock = lines.join('\n');
  const leading = rawBlock.match(/^[ \t]+(?=\S)/m)?.[0] ?? '';
  const stripped = leading
    ? rawBlock.replace(new RegExp(`^${escapeRegex(leading)}`, 'gm'), '').replace(/^\n/, '')
    : rawBlock;
  return folded ? foldBlock(stripped) : stripped;
}

function parseFrontmatterBlock(markdown: string): Record<string, string> {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (!/^---[ \t]*$/.test(lines[0] ?? '')) {
    throw new AgentParseError('frontmatter', 'Missing opening frontmatter delimiter');
  }
  const closeIndex = lines.findIndex((line, index) => index > 0 && /^---[ \t]*$/.test(line));
  if (closeIndex < 0) {
    throw new AgentParseError('frontmatter', 'Unclosed frontmatter');
  }
  const frontmatter: Record<string, string> = {};
  let currentKey: string | null = null;
  let currentBlockLines: string[] | null = null;
  let currentIndent: number | null = null;
  let currentFolded = false;
  let currentLiteral = false;
  for (const line of lines.slice(1, closeIndex)) {
    const indent = line.search(/\S|$/);
    const trimmed = line.trim();
    if (trimmed.startsWith('#') && !currentFolded && !currentLiteral) continue;
    if (
      currentKey !== null &&
      currentBlockLines !== null &&
      (indent > (currentIndent ?? 0) || trimmed === '' || (indent === (currentIndent ?? 0) && /^-(?:\s|$)/.test(trimmed)))
    ) {
      currentBlockLines.push(line);
      continue;
    }
    if (currentKey !== null && currentBlockLines !== null) {
      frontmatter[currentKey] = flushBlockLines(currentBlockLines, currentFolded, currentLiteral);
      currentKey = null;
      currentBlockLines = null;
      currentIndent = null;
      currentFolded = false;
      currentLiteral = false;
    }
    if (trimmed === '') continue;
    const match = line.match(/^([\w-]+):\s*(.*)$/);
    if (!match) {
      throw new AgentParseError('frontmatter', 'Malformed frontmatter line');
    }
    const [, key, rawTail] = match;
    const rawValue = rawTail.trim();
    const quote = rawValue[0];
    const isNameList = NAME_LIST_KEYS.has(key);
    const quotedList =
      isNameList &&
      (quote === '"' || quote === "'") &&
      (rawValue.includes(`${quote},`) || rawValue.includes(`, ${quote}`));
    const isQuoted = !quotedList && (quote === '"' || quote === "'") && rawValue.length >= 2 && rawValue.endsWith(quote);
    const value = isQuoted ? rawValue.slice(1, -1) : rawValue;
    const isFolded = !isQuoted && (rawValue === '>' || rawValue === '>-');
    const isLiteral = !isQuoted && (rawValue === '|' || rawValue === '|-');
    if (key === 'name' && value === '' && !isFolded && !isLiteral) {
      throw new AgentParseError('frontmatter', 'Agent name must be a non-empty scalar string');
    }
    if (value === '' || isFolded || isLiteral) {
      currentKey = key;
      currentBlockLines = [];
      currentIndent = indent;
      currentFolded = isFolded;
      currentLiteral = isLiteral;
    } else {
      frontmatter[key] = value;
    }
  }
  if (currentKey !== null && currentBlockLines !== null) {
    frontmatter[currentKey] = flushBlockLines(currentBlockLines, currentFolded, currentLiteral);
  }
  return frontmatter;
}

function unquoteEntry(entry: string, reason: 'frontmatter' | 'tools'): string {
  const quote = entry[0];
  if (quote === '"' || quote === "'") {
    if (entry.length < 2 || !entry.endsWith(quote)) {
      throw new AgentParseError(reason, 'Unmatched quote in list');
    }
    return entry.slice(1, -1).trim();
  }
  if (entry.endsWith('"') || entry.endsWith("'")) {
    throw new AgentParseError(reason, 'Unmatched quote in list');
  }
  if (NON_TOOL_SCALARS.has(entry) || /^\d+$/.test(entry)) {
    throw new AgentParseError(reason, 'Invalid scalar in list');
  }
  return entry;
}

function parseNameList(raw: string | undefined, reason: 'frontmatter' | 'tools'): string[] | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('{')) {
    throw new AgentParseError(reason, 'Expected list, got object');
  }
  if (trimmed.startsWith('[')) {
    if (!trimmed.endsWith(']')) {
      throw new AgentParseError(reason, 'Unclosed array in list');
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!Array.isArray(parsed)) throw new AgentParseError(reason, 'Expected array in list');
      const items: string[] = [];
      for (const item of parsed) {
        if (typeof item !== 'string' || !item.trim()) {
          throw new AgentParseError(reason, 'Invalid list item');
        }
        items.push(item.trim());
      }
      return items;
    } catch (error) {
      if (error instanceof AgentParseError) throw error;
      const inner = trimmed.slice(1, -1).trim();
      if (!inner) return [];
      if (inner.includes('[') || inner.includes('{')) {
        throw new AgentParseError(reason, 'Malformed array in list');
      }
      return inner
        .split(',')
        .map(part => part.trim())
        .filter(Boolean)
        .map(part => unquoteEntry(part, reason));
    }
  }
  const items: string[] = [];
  for (const rawLine of raw.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const listMatch = line.match(/^-\s+(.+)$/);
    let segment: string;
    if (listMatch) {
      const content = listMatch[1];
      segment = /^["']/.test(content) ? content : content.replace(/(?:^|\s)#.*$/, '');
    } else if (/^-$/.test(line)) {
      throw new AgentParseError(reason, 'Empty list item');
    } else if (/^[\w-]+:\s/.test(line) || /^[\w-]+:$/.test(line)) {
      throw new AgentParseError(reason, 'Unexpected mapping inside list');
    } else {
      segment = line;
    }
    for (const part of segment.split(',')) {
      const candidate = part.trim();
      if (!candidate) continue;
      const value = unquoteEntry(candidate, reason);
      if (value) items.push(value);
    }
  }
  return items;
}

function dedupePreserveOrder(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    if (seen.has(item)) continue;
    seen.add(item);
    result.push(item);
  }
  return result;
}

export function parseAgentDeclaration(file: string, markdown: string): AgentDeclaration {
  const frontmatter = parseFrontmatterBlock(markdown);
  const name = typeof frontmatter.name === 'string' ? frontmatter.name.trim() : '';
  if (!name || name.includes('\n')) {
    throw new AgentParseError('frontmatter', 'Agent frontmatter requires a single-line non-empty name');
  }
  const parsedTools = parseNameList(frontmatter.tools, 'tools');
  const parsedExcludes = parseNameList(frontmatter.excludeTools, 'tools');
  const excludeSet = new Set(parsedExcludes ?? []);
  const tools = parsedTools === undefined ? [] : dedupePreserveOrder(parsedTools).filter(tool => !excludeSet.has(tool));
  const declaredExtensions = [
    ...(parseNameList(frontmatter.extensions, 'frontmatter') ?? []),
    ...(parseNameList(frontmatter.subagentOnlyExtensions, 'frontmatter') ?? []),
  ];
  return {
    file,
    name,
    tools,
    toolsDeclared: parsedTools !== undefined,
    extensions: dedupePreserveOrder(declaredExtensions),
  };
}

function isNonLiteralTool(entry: string): boolean {
  return (
    entry.startsWith('mcp:') ||
    /^[+-]/.test(entry) ||
    entry.includes('/') ||
    /\.(?:[cm]?[jt]s)$/i.test(entry) ||
    /[*?]/.test(entry)
  );
}

function isPathExtension(entry: string): boolean {
  return (
    entry === '.' ||
    entry === '..' ||
    entry.startsWith('./') ||
    entry.startsWith('../') ||
    entry.startsWith('/') ||
    /\.(?:[cm]?[jt]s)$/i.test(entry)
  );
}

function visibleRegisteredSet(registered: ReadonlySet<string> | readonly ToolSnapshot[]): ReadonlySet<string> {
  if (registered instanceof Set) return registered as ReadonlySet<string>;
  const names = new Set<string>();
  for (const tool of registered as readonly ToolSnapshot[]) {
    if (tool.exposure === 'hidden') continue;
    names.add(tool.name);
  }
  return names;
}

export function checkAgentTools(
  agent: AgentDeclaration,
  registered: ReadonlySet<string> | readonly ToolSnapshot[],
  active: ReadonlySet<string>,
  options?: { checkExtensionExists?: (agentFile: string, entry: string) => boolean },
): AgentToolCheck {
  const visible = visibleRegisteredSet(registered);
  const unresolved: string[] = [];
  const inactive: string[] = [];
  const unverified: string[] = [];
  const missingExtensions: string[] = [];
  const supervisorExempt = visible.has('subagent') || visible.has('subagents_enable');
  for (const tool of agent.tools) {
    if (isNonLiteralTool(tool)) {
      unverified.push(tool);
      continue;
    }
    if (visible.has(tool)) {
      if (!active.has(tool)) inactive.push(tool);
      continue;
    }
    if (tool === 'contact_supervisor' && supervisorExempt) continue;
    unresolved.push(tool);
  }
  const exists =
    options?.checkExtensionExists ??
    ((agentFile: string, entry: string) =>
      statSync(resolve(dirname(agentFile), entry), { throwIfNoEntry: false })?.isFile() === true);
  for (const ext of agent.extensions) {
    if (isPathExtension(ext)) {
      if (!exists(agent.file, ext)) missingExtensions.push(ext);
    } else {
      unverified.push(ext);
    }
  }
  return { kind: 'checked', agent, unresolved, inactive, unverified, missingExtensions };
}

export function packagedAgentDirectories(root: string): { directories: string[]; unavailable: AgentToolCheck[] } {
  let realRoot: string;
  try {
    realRoot = realpathSync(root);
  } catch {
    return { directories: [], unavailable: [{ kind: 'unavailable', file: root, reason: 'inventory' }] };
  }
  let manifestEntries: unknown;
  try {
    const pkg = JSON.parse(readFileSync(join(realRoot, 'package.json'), 'utf8')) as {
      pi?: { subagents?: { agents?: unknown } };
    };
    manifestEntries = pkg?.pi?.subagents?.agents;
  } catch {
    return {
      directories: [],
      unavailable: [{ kind: 'unavailable', file: join(realRoot, 'package.json'), reason: 'inventory' }],
    };
  }
  if (!Array.isArray(manifestEntries) || manifestEntries.length === 0) {
    return {
      directories: [],
      unavailable: [{ kind: 'unavailable', file: join(realRoot, 'package.json'), reason: 'inventory' }],
    };
  }
  const directories: string[] = [];
  const unavailable: AgentToolCheck[] = [];
  const seen = new Set<string>();
  for (const entry of manifestEntries) {
    if (typeof entry !== 'string' || !entry.trim()) {
      unavailable.push({ kind: 'unavailable', file: String(entry), reason: 'inventory' });
      continue;
    }
    const candidate = resolve(realRoot, entry);
    const stats = statSync(candidate, { throwIfNoEntry: false });
    if (!stats?.isDirectory()) {
      unavailable.push({ kind: 'unavailable', file: entry, reason: 'inventory' });
      continue;
    }
    let realDir: string;
    try {
      realDir = realpathSync(candidate);
    } catch {
      unavailable.push({ kind: 'unavailable', file: entry, reason: 'inventory' });
      continue;
    }
    const rel = relative(realRoot, realDir);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
      unavailable.push({ kind: 'unavailable', file: entry, reason: 'inventory' });
      continue;
    }
    if (!seen.has(realDir)) {
      seen.add(realDir);
      directories.push(realDir);
    }
  }
  return { directories, unavailable };
}

export function inspectPackagedAgents(
  directory: string | readonly string[],
  registered: ReadonlySet<string> | readonly ToolSnapshot[],
  active: ReadonlySet<string>,
): AgentToolCheck[] {
  const directories = typeof directory === 'string' ? [directory] : directory;
  const results: AgentToolCheck[] = [];
  for (const dir of directories) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      results.push({ kind: 'unavailable', file: dir, reason: 'inventory' });
      continue;
    }
    const agentFiles = entries
      .filter(entry => entry.name.endsWith('.md') && !entry.name.endsWith('.chain.md'))
      .sort((a, b) => a.name.localeCompare(b.name, 'en'));
    if (agentFiles.length === 0) {
      results.push({ kind: 'unavailable', file: dir, reason: 'inventory' });
      continue;
    }
    for (const entry of agentFiles) {
      const filePath = join(dir, entry.name);
      if (entry.isSymbolicLink() || !entry.isFile()) {
        results.push({ kind: 'unavailable', file: filePath, reason: 'read' });
        continue;
      }
      let markdown: string;
      try {
        markdown = readFileSync(filePath, 'utf8');
      } catch {
        results.push({ kind: 'unavailable', file: filePath, reason: 'read' });
        continue;
      }
      let declaration: AgentDeclaration;
      try {
        declaration = parseAgentDeclaration(filePath, markdown);
      } catch (error) {
        const reason = error instanceof AgentParseError ? error.reason : 'frontmatter';
        results.push({ kind: 'unavailable', file: filePath, reason });
        continue;
      }
      results.push(checkAgentTools(declaration, registered, active));
    }
  }
  return results;
}

export function inspectPackageAgents(
  root: string,
  registered: ReadonlySet<string> | readonly ToolSnapshot[],
  active: ReadonlySet<string>,
): AgentToolCheck[] {
  const { directories, unavailable } = packagedAgentDirectories(root);
  const checked = directories.length ? inspectPackagedAgents(directories, registered, active) : [];
  return [...unavailable, ...checked];
}

export function formatAgentChecks(checks: readonly AgentToolCheck[]): string[] {
  const checked = checks.filter((check): check is Extract<AgentToolCheck, { kind: 'checked' }> => check.kind === 'checked');
  const unavailable = checks.filter((check): check is Extract<AgentToolCheck, { kind: 'unavailable' }> => check.kind === 'unavailable');
  const summary = `Packaged agent tools: ${checked.length} checked${unavailable.length ? `, ${unavailable.length} unavailable` : ''}; current parent registry only.`;
  const lines = [summary];
  for (const check of checked) {
    const parts: string[] = [];
    if (!check.agent.toolsDeclared) parts.push('no explicit tools declared');
    if (check.unresolved.length) parts.push(`unresolved [${check.unresolved.join(', ')}]`);
    if (check.inactive.length) parts.push(`inactive [${check.inactive.join(', ')}]`);
    if (check.unverified.length) parts.push(`unverified [${check.unverified.join(', ')}]`);
    if (check.missingExtensions.length) parts.push(`missing extensions [${check.missingExtensions.join(', ')}]`);
    if (parts.length) lines.push(`${check.agent.name}: ${parts.join('; ')}.`);
  }
  for (const entry of unavailable) {
    lines.push(`${basename(entry.file)}: unavailable (${entry.reason}).`);
  }
  lines.push('Child tools, overrides and launch eligibility are unverified.');
  lines.push('Inspect native list/get and ensure required child extensions are loaded.');
  return lines;
}
