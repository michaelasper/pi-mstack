import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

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

const NON_TOOL_SCALARS = new Set(['true', 'false', 'null']);
const PRUNED_DISCOVERY_DIRS = new Set(['.git', 'node_modules', '.pi', 'sync-backups']);
const LIST_FIELDS = new Set(['tools', 'excludeTools', 'extensions', 'subagentOnlyExtensions']);

function parseFrontmatterFields(markdown: string): Record<string, string> {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  if (!/^---[ \t]*$/.test(lines[0] ?? '')) {
    throw new AgentParseError('frontmatter', 'Missing opening frontmatter delimiter');
  }
  const closeIndex = lines.findIndex((line, index) => index > 0 && /^---[ \t]*$/.test(line));
  if (closeIndex < 0) {
    throw new AgentParseError('frontmatter', 'Unclosed frontmatter');
  }
  const fields: Record<string, string> = {};
  let pendingKey: string | null = null;
  let pendingIndent = 0;
  let pendingScalarBlock = false;
  let pendingLines: string[] = [];
  let skippingUnindentedList = false;

  const flushPending = () => {
    if (pendingKey === null) return;
    fields[pendingKey] = pendingLines.join('\n');
    pendingKey = null;
    pendingIndent = 0;
    pendingScalarBlock = false;
    pendingLines = [];
  };

  for (const line of lines.slice(1, closeIndex)) {
    const indent = line.search(/\S|$/);
    const trimmed = line.trim();

    if (pendingKey !== null) {
      if (trimmed === '') {
        if (pendingScalarBlock) pendingLines.push('');
        continue;
      }
      if (!pendingScalarBlock && trimmed.startsWith('#')) {
        continue;
      }
      if (indent > pendingIndent) {
        pendingLines.push(line);
        continue;
      }
      const unindentedListItem = !pendingScalarBlock && indent === pendingIndent && /^-(?:\s|$)/.test(trimmed);
      flushPending();
      if (unindentedListItem) {
        skippingUnindentedList = true;
        continue;
      }
    }

    if (trimmed === '' || trimmed.startsWith('#')) continue;
    if (skippingUnindentedList) {
      if (/^-(?:\s|$)/.test(trimmed)) continue;
      skippingUnindentedList = false;
    }

    const match = line.match(/^([\w-]+):[ \t]*(.*)$/);
    if (!match) {
      throw new AgentParseError('frontmatter', 'Malformed frontmatter line');
    }
    const [, key, rawTail] = match;
    const rawValue = rawTail.trim();
    const quote = rawValue[0];
    const isListField = LIST_FIELDS.has(key);
    // `"read", "bash"` starts and ends with a quote, but it is a list; keep item quotes for splitting.
    const quotedList = isListField && (quote === '"' || quote === "'") && (rawValue.includes(`${quote},`) || rawValue.includes(`, ${quote}`));
    const isQuoted = isListField && !quotedList && (quote === '"' || quote === "'") && rawValue.length >= 2 && rawValue.endsWith(quote);
    const value = isQuoted ? rawValue.slice(1, -1) : rawValue;
    const isScalarBlock = !isQuoted && (rawValue === '|' || rawValue === '|-' || rawValue === '>' || rawValue === '>-');

    if (key === 'name') {
      if (!rawValue || isScalarBlock) {
        throw new AgentParseError('frontmatter', 'Agent name must be a single-line non-empty scalar string');
      }
      if (rawValue.startsWith('"') || rawValue.startsWith("'")) {
        if (rawValue.length < 2 || rawValue.at(-1) !== rawValue[0]) {
          throw new AgentParseError('frontmatter', 'Unmatched quote in agent name');
        }
        fields.name = rawValue.slice(1, -1);
      } else {
        fields.name = rawValue;
      }
      continue;
    }

    if (value === '' || isScalarBlock) {
      pendingKey = key;
      pendingIndent = indent;
      pendingScalarBlock = isScalarBlock;
      pendingLines = [];
    } else {
      fields[key] = value;
    }
  }
  flushPending();
  return fields;
}

function unquoteListItem(entry: string, reason: 'frontmatter' | 'tools'): string {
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
  if (entry.startsWith('[') || entry.endsWith(']') || entry.startsWith('{') || entry.endsWith('}')) {
    throw new AgentParseError(reason, 'Unsupported bracketed or braced syntax in list');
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
    throw new AgentParseError(reason, 'Bracketed array syntax is unsupported in pi-subagents frontmatter');
  }
  const items: string[] = [];
  for (const rawLine of raw.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    let segment: string;
    const listMatch = line.match(/^-\s+(.+)$/);
    if (listMatch) {
      const content = listMatch[1].trim();
      if (content.startsWith('[') || content.startsWith('{')) {
        throw new AgentParseError(reason, 'Nested collection inside list is unsupported');
      }
      segment = /^["']/.test(content) ? content : content.replace(/(?:^|\s)#.*$/, '').trim();
    } else if (/^-$/.test(line)) {
      throw new AgentParseError(reason, 'Empty list item');
    } else if (/^[\w-]+:(?:\s|$)/.test(line)) {
      throw new AgentParseError(reason, 'Unexpected mapping inside list');
    } else {
      segment = line;
    }
    for (const part of segment.split(',')) {
      const candidate = part.trim();
      if (!candidate) continue;
      const value = unquoteListItem(candidate, reason);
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
  const frontmatter = parseFrontmatterFields(markdown);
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
  return entry.startsWith('./') || entry.startsWith('../') || isAbsolute(entry);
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
    if (tool === 'contact_supervisor' && supervisorExempt) continue;
    if (visible.has(tool)) {
      if (!active.has(tool)) inactive.push(tool);
      continue;
    }
    unresolved.push(tool);
  }
  const defaultExists = (agentFile: string, entry: string) => {
    if (!entry || entry.includes('\0') || !isPathExtension(entry)) return false;
    try {
      const target = isAbsolute(entry) ? entry : resolve(dirname(agentFile), entry);
      return statSync(target, { throwIfNoEntry: false })?.isFile() === true;
    } catch {
      return false;
    }
  };
  const exists = options?.checkExtensionExists ?? defaultExists;
  for (const ext of agent.extensions) {
    if (isPathExtension(ext)) {
      let present = false;
      try {
        present = exists(agent.file, ext);
      } catch {
        present = false;
      }
      if (!present) missingExtensions.push(ext);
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
  const manifestPath = join(realRoot, 'package.json');
  let manifestEntries: unknown;
  try {
    const pkg = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      pi?: { subagents?: { agents?: unknown } };
    };
    manifestEntries = pkg?.pi?.subagents?.agents;
  } catch {
    return {
      directories: [],
      unavailable: [{ kind: 'unavailable', file: manifestPath, reason: 'inventory' }],
    };
  }
  if (!Array.isArray(manifestEntries) || manifestEntries.length === 0) {
    return {
      directories: [],
      unavailable: [{ kind: 'unavailable', file: manifestPath, reason: 'inventory' }],
    };
  }
  const directories: string[] = [];
  const unavailable: AgentToolCheck[] = [];
  const seen = new Set<string>();
  for (const [index, entry] of manifestEntries.entries()) {
    if (typeof entry !== 'string' || !entry.trim() || entry.includes('\0')) {
      unavailable.push({
        kind: 'unavailable',
        file: typeof entry === 'string' && entry.trim() ? entry : `${manifestPath}#${index}`,
        reason: 'inventory',
      });
      continue;
    }
    let realDir: string;
    try {
      const candidate = resolve(realRoot, entry);
      const stats = statSync(candidate, { throwIfNoEntry: false });
      if (!stats?.isDirectory()) {
        unavailable.push({ kind: 'unavailable', file: entry, reason: 'inventory' });
        continue;
      }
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

function isDirectorySafe(targetPath: string): boolean {
  try {
    return statSync(targetPath, { throwIfNoEntry: false })?.isDirectory() === true;
  } catch {
    return false;
  }
}

function existsSafe(targetPath: string): boolean {
  try {
    return statSync(targetPath, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return false;
  }
}

function shouldPruneDiscoverySubdir(dirPath: string, name: string): boolean {
  if (PRUNED_DISCOVERY_DIRS.has(name)) return true;
  if (existsSafe(join(dirPath, '.git'))) return true;
  return isDirectorySafe(join(dirPath, '.pi')) || isDirectorySafe(join(dirPath, '.agents'));
}

function isLegacyAgentSkillPath(rootDir: string, filePath: string): boolean {
  const parts = relative(rootDir, filePath)
    .split(sep)
    .map(part => part.toLowerCase());
  if (basename(rootDir).toLowerCase() === '.agents') {
    parts.unshift('.agents');
  }
  return parts.some((part, index) => part === '.agents' && parts[index + 1] === 'skills');
}

export function inspectPackagedAgents(
  directory: string | readonly string[],
  registered: ReadonlySet<string> | readonly ToolSnapshot[],
  active: ReadonlySet<string>,
): AgentToolCheck[] {
  const directories = typeof directory === 'string' ? [directory] : directory;
  const results: AgentToolCheck[] = [];
  for (const dir of directories) {
    if (typeof dir !== 'string' || !dir || dir.includes('\0')) {
      results.push({
        kind: 'unavailable',
        file: typeof dir === 'string' && dir ? dir : '<invalid-directory>',
        reason: 'inventory',
      });
      continue;
    }
    let realRoot: string;
    try {
      const stats = statSync(dir, { throwIfNoEntry: false });
      if (!stats?.isDirectory()) {
        results.push({ kind: 'unavailable', file: dir, reason: 'inventory' });
        continue;
      }
      realRoot = realpathSync(dir);
    } catch {
      results.push({ kind: 'unavailable', file: dir, reason: 'inventory' });
      continue;
    }

    const visitedDirs = new Set<string>([realRoot]);
    let foundCandidate = false;

    const visit = (currentDir: string) => {
      let entries;
      try {
        entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'));
      } catch {
        foundCandidate = true;
        results.push({ kind: 'unavailable', file: currentDir, reason: 'inventory' });
        return;
      }
      for (const entry of entries) {
        const filePath = join(currentDir, entry.name);
        if (entry.isSymbolicLink()) {
          if (entry.name.endsWith('.md') && !entry.name.endsWith('.chain.md') && !isLegacyAgentSkillPath(dir, filePath)) {
            foundCandidate = true;
            results.push({ kind: 'unavailable', file: filePath, reason: 'read' });
          }
          continue;
        }
        if (entry.isDirectory()) {
          if (shouldPruneDiscoverySubdir(filePath, entry.name)) continue;
          let realSub: string;
          try {
            realSub = realpathSync(filePath);
          } catch {
            foundCandidate = true;
            results.push({ kind: 'unavailable', file: filePath, reason: 'inventory' });
            continue;
          }
          const rel = relative(realRoot, realSub);
          if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
            foundCandidate = true;
            results.push({ kind: 'unavailable', file: filePath, reason: 'inventory' });
            continue;
          }
          if (visitedDirs.has(realSub)) continue;
          visitedDirs.add(realSub);
          visit(filePath);
          continue;
        }
        if (!entry.name.endsWith('.md') || entry.name.endsWith('.chain.md')) continue;
        if (isLegacyAgentSkillPath(dir, filePath)) continue;
        foundCandidate = true;
        if (!entry.isFile()) {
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
        try {
          results.push(checkAgentTools(declaration, registered, active));
        } catch {
          results.push({ kind: 'unavailable', file: filePath, reason: 'tools' });
        }
      }
    };

    visit(dir);
    if (!foundCandidate) {
      results.push({ kind: 'unavailable', file: dir, reason: 'inventory' });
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
