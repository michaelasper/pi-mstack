import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const before = '2026-01-01T00:00:00.000Z';
export const from = '2026-01-02T00:00:00.000Z';
export const through = '2026-01-03T00:00:00.000Z';
export const window = { fromMs: Date.parse(from), throughMs: Date.parse(through) };
export const header = (id, options = {}) => ({ type: 'session', version: 3, id, timestamp: before, cwd: '/projects/private', ...options });
export function writeSession(path, header, entries) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, [header, ...entries].map(item => JSON.stringify(item)).join('\n') + '\n');
}
export function transcript(start = null, date = from) {
  const entries = [];
  let parentId = start;
  return {
    entries,
    branch(id) { parentId = id; },
    add(id, type, body = {}, timestamp = date) {
      entries.push({ id, parentId, timestamp, type, ...body });
      parentId = id;
      return id;
    },
    message(id, role, body = {}, timestamp = date) { return this.add(id, 'message', { message: { role, timestamp: Date.parse(timestamp), ...body } }, timestamp); },
    call(id, name, args, timestamp) {
      return this.message(`${id}-call`, 'assistant', { stopReason: 'toolUse', content: [{ type: 'toolCall', id, name, arguments: args }] }, timestamp);
    },
    result(id, name, body = {}, timestamp) {
      return this.message(`${id}-result`, 'toolResult', { toolName: name, toolCallId: id, isError: false, content: [], ...body }, timestamp);
    },
  };
}
export const textContent = text => [{ type: 'text', text }];
