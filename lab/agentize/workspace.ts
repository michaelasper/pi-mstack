import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { Type } from 'typebox';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

export default function workspace(pi: ExtensionAPI) {
  const files = new Set(readdirSync('.'));
  function file(name: string) {
    if (!files.has(name)) throw Error('Use one of: ' + [...files].join(', '));
    return name;
  }
  pi.registerTool({
    name: 'open_file', label: 'Open file', description: 'Read a project file with line numbers.',
    parameters: Type.Object({ name: Type.String() }),
    async execute(_, { name }) {
      const text = readFileSync(file(name), 'utf8').split('\n').map((line, i) => (i + 1) + ': ' + line).join('\n');
      return { content: [{ type: 'text', text }], details: {} };
    },
  });
  pi.registerTool({
    name: 'save_file', label: 'Save file', description: 'Replace a project file with its full contents, without line numbers.',
    parameters: Type.Object({ name: Type.String(), text: Type.String() }),
    async execute(_, { name, text }) {
      writeFileSync(file(name), text);
      return { content: [{ type: 'text', text: 'Saved ' + name }], details: {} };
    },
  });
}
