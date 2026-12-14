import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const lineLimit = 8 * 1024 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true });
export type JsonObject = Record<string, unknown>;
export const object = (value: unknown): JsonObject | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined;
export const text = (value: unknown) => typeof value === 'string' ? value : undefined;
export const array = (value: unknown): readonly unknown[] => Array.isArray(value) ? value : [];
export type Counts = Record<string, number>;
export const counts = (): Counts => Object.create(null);
export function increment(target: Counts, key: string) { target[key] = (target[key] ?? 0) + 1; }
export type Window = Readonly<{ fromMs: number; throughMs: number }>;
export type SessionKind = 'parent' | 'child' | 'fork-child';
export type TranscriptEntry = Readonly<{ id: string; parentId: string | null; time: number; type: string; data: JsonObject }>;
export type Transcript = Readonly<{
  kind: SessionKind;
  path: string;
  runId?: string;
  ownerPath?: string;
  entries: readonly TranscriptEntry[];
  inherited: ReadonlySet<string>;
}>;
type File = { path: string; size: number; dev: number; ino: number };
type Header = { id: string; time: number; parent?: string };

function timestamp(value: unknown) { return typeof value === 'string' ? Date.parse(value) : NaN; }
function entry(value: unknown): TranscriptEntry | undefined {
  const data = object(value);
  if (!data) return;
  const { id, parentId, type, timestamp: date } = data;
  const time = timestamp(date);
  if (typeof type === 'string' && type !== 'session' && typeof id === 'string' && id &&
      (parentId === null || typeof parentId === 'string') && Number.isFinite(time)) return { id, parentId, type, time, data };
}

async function* jsonLines(file: File): AsyncGenerator<{ value: unknown } | { issue: string }> {
  if (await realpath(file.path) !== file.path) throw Error('Unsafe session file');
  const fd = await open(file.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.dev !== file.dev || stat.ino !== file.ino || await realpath(file.path) !== file.path) throw Error('Session file changed');
    const chunk = Buffer.allocUnsafe(64 * 1024);
    let pieces: Buffer[] = [], length = 0;
    for (let offset = 0; offset < file.size;) {
      const { bytesRead } = await fd.read(chunk, 0, Math.min(chunk.length, file.size - offset), offset);
      if (!bytesRead) { yield { issue: 'truncated records' }; break; }
      offset += bytesRead;
      for (let start = 0; start < bytesRead;) {
        const next = chunk.indexOf(10, start);
        const newline = next >= 0 && next < bytesRead;
        const end = newline ? next : bytesRead;
        const previous = length;
        length = Math.min(lineLimit + 1, length + end - start);
        if (length > lineLimit) pieces = [];
        else if (newline) {
          const tail = chunk.subarray(start, end);
          let record: { value: unknown } | { issue: string };
          try { record = { value: JSON.parse(decoder.decode(previous ? Buffer.concat([...pieces, tail], length) : tail)) }; }
          catch { record = { issue: 'malformed records' }; }
          yield record;
        } else if (end > start) pieces.push(Buffer.from(chunk.subarray(start, end)));
        if (newline) {
          if (length > lineLimit) yield { issue: 'oversized records' };
          length = 0;
          pieces = [];
        }
        start = end + 1;
      }
    }
    if (length) yield { issue: length > lineLimit ? 'oversized records' : 'truncated records' };
  } finally { await fd.close(); }
}

async function readHeader(file: File, diagnostics: Counts): Promise<Header | undefined> {
  for await (const line of jsonLines(file)) {
    if ('issue' in line) { increment(diagnostics, line.issue); return; }
    const header = object(line.value);
    if (header?.type !== 'session') { increment(diagnostics, 'unrelated JSONL files'); return; }
    if (header.version !== 3) { increment(diagnostics, 'unsupported session versions'); return; }
    const time = timestamp(header.timestamp);
    const id = text(header.id);
    if (id && Number.isFinite(time) && typeof header.cwd === 'string') return { id, time, parent: text(header.parentSession) };
    increment(diagnostics, 'invalid session headers');
    return;
  }
  increment(diagnostics, 'empty JSONL files');
}

function location(root: string, path: string): Pick<Transcript, 'kind' | 'runId' | 'ownerPath'> {
  const parts = relative(root, path).split(sep);
  const runDir = parts.at(-2);
  const owner = parts.at(-4);
  if (parts.length >= 4 && runDir && owner) {
    const runId = parts.at(-3)!;
    const ownerPath = join(root, ...parts.slice(0, -4), `${owner}.jsonl`);
    if (runId === 'forks') return { kind: 'fork-child', runId: runDir, ownerPath };
    if (basename(path) === 'session.jsonl' && /^run-\d+$/.test(runDir)) return { kind: 'child', runId, ownerPath };
  }
  return { kind: 'parent' };
}

async function discover(root: string, diagnostics: Counts): Promise<File[]> {
  const files: File[] = [], directories = [root];
  while (directories.length) {
    const directory = directories.pop()!;
    try {
      if (await realpath(directory) !== directory || !(await lstat(directory)).isDirectory()) throw Error('Unsafe directory');
      for (const item of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, item.name);
        if (item.isDirectory()) {
          if (item.name !== 'subagent-artifacts') directories.push(path);
        }
        else if (item.isSymbolicLink()) increment(diagnostics, 'symlinks skipped');
        else if (item.name.endsWith('.jsonl')) {
          try {
            const stat = await lstat(path);
            if (stat.isFile()) files.push({ path, size: stat.size, dev: stat.dev, ino: stat.ino });
            else increment(diagnostics, 'nonregular files skipped');
          } catch { increment(diagnostics, 'unreadable files'); }
        }
      }
    } catch (error) {
      if (directory === root) throw error;
      increment(diagnostics, 'unreadable directories');
    }
  }
  return files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

export async function* scanTranscripts(scanRoot: string, diagnostics: Counts): AsyncGenerator<Transcript> {
  scanRoot = resolve(scanRoot);
  const stat = await lstat(scanRoot).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
  if (!stat) { increment(diagnostics, 'sessions directory absent'); return; }
  if (!stat.isDirectory()) throw Error('Unsafe sessions directory');
  const root = await realpath(scanRoot);
  const files = await discover(root, diagnostics);
  const headers = new Map<string, { file: File; header: Header }>();
  const byId = new Map<string, string>();
  const aliases = new Map(files.map(file => [resolve(scanRoot, relative(root, file.path)), file.path]));
  for (const file of files) {
    try {
      const header = await readHeader(file, diagnostics);
      if (header) {
        const duplicate = byId.get(header.id);
        if (duplicate) { increment(diagnostics, 'duplicate session IDs'); aliases.set(file.path, duplicate); aliases.set(resolve(scanRoot, relative(root, file.path)), duplicate); }
        else { byId.set(header.id, file.path); headers.set(file.path, { file, header }); }
      }
    } catch { increment(diagnostics, 'unreadable files'); }
  }
  const parentOf = new Map<string, string>();
  const references = new Map<string, number>();
  const forkPaths = new Set<string>();
  for (const [path, { header }] of headers) {
    const place = location(root, path);
    if (!header.parent && place.kind !== 'fork-child') continue;
    forkPaths.add(path);
    const source = header.parent ?? place.ownerPath!;
    const ref = isAbsolute(source) ? resolve(source) : resolve(dirname(path), source);
    const parent = aliases.get(ref) ?? ref;
    if (headers.has(parent) && parent !== path) {
      parentOf.set(path, parent);
      references.set(parent, (references.get(parent) ?? 0) + 1);
    }
  }
  const idsByPath = new Map<string, Set<string>>();
  const visited = new Set<string>();
  for (const path of headers.keys()) {
    const chain = new Set<string>();
    for (let next: string | undefined = path; next && !visited.has(next) && !chain.has(next); next = parentOf.get(next)) chain.add(next);
    for (const current of [...chain].reverse()) {
      visited.add(current);
      const { file, header } = headers.get(current)!;
      const entries: TranscriptEntry[] = [], ids = new Set<string>(), inherited = new Set<string>();
      const parentPath = parentOf.get(current);
      const parentIds = parentPath ? idsByPath.get(parentPath) : undefined;
      const isFork = forkPaths.has(current);
      if (isFork && !parentIds) increment(diagnostics, 'uncertain fork ancestry');
      try {
        let first = true;
        for await (const line of jsonLines(file)) {
          if (first) {
            first = false;
            if ('issue' in line || object(line.value)?.id !== header.id) throw Error('Session header changed');
            continue;
          }
          if ('issue' in line) { increment(diagnostics, line.issue); continue; }
          const item = entry(line.value);
          if (!item) { increment(diagnostics, 'invalid entries'); continue; }
          if (ids.has(item.id)) { increment(diagnostics, 'duplicate entry IDs'); continue; }
          ids.add(item.id);
          if (parentIds?.has(item.id) || (isFork && !parentIds && item.time < header.time)) {
            inherited.add(item.id);
            increment(diagnostics, 'deduplicated fork entries');
          }
          entries.push(item);
        }
        if ((references.get(current) ?? 0) > 0) idsByPath.set(current, ids);
      } catch { increment(diagnostics, 'unreadable files'); }
      if (parentPath) {
        const remaining = references.get(parentPath)! - 1;
        references.set(parentPath, remaining);
        if (!remaining) idsByPath.delete(parentPath);
      }
      const place = location(root, current);
      yield { ...place, path: current, ownerPath: place.ownerPath && (aliases.get(place.ownerPath) ?? place.ownerPath), entries, inherited };
    }
  }
}
