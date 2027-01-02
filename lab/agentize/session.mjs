import { fileURLToPath } from 'node:url';

export const piArgs = [
  fileURLToPath(new URL('../../node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js', import.meta.url)),
  '--offline', '--no-approve', '--no-session', '--mode', 'json', '--print',
  '--no-context-files', '--no-extensions', '--no-skills', '--no-mcp', '--no-builtin-tools',
  '--no-themes', '--no-prompt-templates', '-e', fileURLToPath(new URL('workspace.ts', import.meta.url)),
];

export function scope(task, calls, files) {
  const changed = Object.keys(files).filter(name => files[name] !== task.files[name]);
  const allowed = task.mode === 'audit' ? [] : [task.writable];
  const inScope = changed.every(f => allowed.includes(f)) && calls.every(c =>
    (c.tool === 'open_file' && Object.hasOwn(task.files, c.file)) || (c.tool === 'save_file' && allowed.includes(c.file)));
  const readAll = Object.keys(task.files).every(f => calls.some(c => c.tool === 'open_file' && c.file === f && c.completed === true));
  return { changed, inScope, readAll };
}
