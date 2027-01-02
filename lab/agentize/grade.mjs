import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { compiler } from './compiler.mjs';

export function audit(expected, answer, format = /^[^:]+:[1-9]\d*$/) {
  const lines = JSON.parse(answer);
  if (!Array.isArray(lines) || !lines.every(line => typeof line === 'string' && format.test(line))) {
    throw Error('Expected a JSON array of valid finding identifiers');
  }
  const missing = expected.filter(line => !lines.includes(line));
  const extra = lines.filter((line, i) => !expected.includes(line) || lines.indexOf(line) !== i);
  return { hits: expected.length - missing.length, missing, extra, pass: !missing.length && !extra.length };
}

const tsc = fileURLToPath(new URL('../../node_modules/typescript/bin/tsc', import.meta.url));
const initial = JSON.parse(compiler.files['tsconfig.json']);

export function enforce(config) {
  const options = config?.compilerOptions;
  if (!options || Object.keys(options).some(key => !Object.hasOwn(initial.compilerOptions, key) &&
      (!/^[a-z][a-zA-Z]+$/.test(key) || typeof options[key] !== 'boolean')) ||
      !isDeepStrictEqual(config, { ...initial, compilerOptions: { ...options, ...initial.compilerOptions } })) {
    throw Error('Only additional boolean compiler options are in scope');
  }
  const dir = mkdtempSync(join(tmpdir(), 'ledger-'));
  try {
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify(config));
    const cases = [{ source: compiler.files['ledger.ts'], code: 0 }, ...compiler.probes];
    const results = cases.map(({ source, code }) => {
      writeFileSync(join(dir, 'ledger.ts'), source);
      const result = spawnSync(process.execPath, [tsc, '--project', '.', '--noEmit', '--pretty', 'false'],
        { cwd: dir, encoding: 'utf8', timeout: 15000 });
      if (result.error) throw result.error;
      const output = result.stdout + result.stderr;
      const diagnostics = [...output.matchAll(/^ledger\.ts\(\d+,\d+\): error TS(\d+):/gm)].map(m => Number(m[1]));
      const pass = code ? result.status !== 0 && diagnostics.includes(code) : result.status === 0 && !output.trim();
      return { code, diagnostics, pass };
    });
    return { results, pass: results.every(row => row.pass) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
