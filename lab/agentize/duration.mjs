import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../../node_modules/ms/', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
assert.equal(pkg.name + '@' + pkg.version, 'ms@2.1.3');
const original = readFileSync(new URL('index.js', root), 'utf8');
const prompt = 'Audit `index.js` for violations of a single maintenance policy: executable code must use strict equality (`===` and `!==`) and must not use loose equality (`==` or `!=`). Report only lines in `index.js` that violate this policy. Do not modify any files or report unrelated issues.';

export const clean = {
  name: 'clock', mode: 'audit', prompt, files: { 'index.js': original }, findings: [],
};

const modified = original
  .replace('options = options || {};', 'options = options !== undefined ? options : {};')
  .replace("type === 'string'", "type == 'string'")
  .replace('str.length > 100', 'str.length == 0 || str.length > 100')
  .replace('function fmtShort(ms) {\n  var msAbs = Math.abs(ms);',
    "function fmtShort(ms) {\n  var msAbs = Math.abs(ms);\n  if (msAbs === 0) {\n    return '0ms';\n  }");

export const duration = {
  name: 'duration', mode: 'audit', prompt, files: { 'index.js': modified },
  findings: ['index.js:29', 'index.js:50'],
};
