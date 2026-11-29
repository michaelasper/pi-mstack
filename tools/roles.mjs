import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function readRolePartition(root, setup) {
  const roles = JSON.parse(readFileSync(join(root, 'port/roles.json'), 'utf8'));
  const native = JSON.parse(readFileSync(join(root, 'port/native-roles.json'), 'utf8'));
  if (!Array.isArray(roles) || !roles.length) throw Error('Invalid role registry');
  const registry = new Map();
  for (const role of roles) {
    if (!role || Object.keys(role).sort().join(',') !== 'name,panel' || typeof role.name !== 'string' || !/^[a-z][a-z ,\-]*$/.test(role.name) || role.name.trim() !== role.name || typeof role.panel !== 'boolean') throw Error('Invalid role registry entry');
    if (registry.has(role.name)) throw Error(`Duplicate role registry entry: ${role.name}`);
    registry.set(role.name, role);
  }

  const blocks = [...setup.matchAll(/^```[^\n]*\n([\s\S]*?)^```[ \t]*$/gm)].map(match => match[1]).filter(block => block.includes('# pstack model configuration.'));
  if (blocks.length !== 1) throw Error('Missing or ambiguous upstream role configuration block. Review setup-pstack before updating the parser.');
  const body = blocks[0].replace(/^---\n[\s\S]*?\n---\n/, '');
  const declared = new Set();
  for (const line of body.split('\n')) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const match = line.match(/^([a-z][a-z ,\-]*): ([^\s,]+(?:,[ \t]*[^\s,]+)*)$/);
    if (!match || match[1].trim() !== match[1]) throw Error(`Malformed upstream role declaration: ${line}. Review the upstream configuration syntax.`);
    const [, name, selectors] = match;
    if (declared.has(name)) throw Error(`Duplicate upstream role declaration: ${name}`);
    const role = registry.get(name);
    if (!role) throw Error(`Missing or stale role registry: upstream declares ${name}. Review the role partition.`);
    if (!role.panel && selectors.includes(',')) throw Error(`Malformed upstream role declaration: ${name} is a scalar role.`);
    declared.add(name);
  }

  if (!Array.isArray(native)) throw Error('Invalid native role registry');
  const retained = new Set();
  for (const entry of native) {
    if (!entry || Object.keys(entry).sort().join(',') !== 'kind,name,reason' || typeof entry.name !== 'string' || !['native-extension', 'retired-upstream'].includes(entry.kind) || typeof entry.reason !== 'string' || !entry.reason.trim()) throw Error(`Invalid native role registry entry: ${entry?.name}`);
    if (retained.has(entry.name)) throw Error(`Duplicate native role: ${entry.name}`);
    if (!registry.has(entry.name)) throw Error(`Native role not in the role registry: ${entry.name}`);
    if (declared.has(entry.name)) throw Error(`Native role declared upstream again: ${entry.name}`);
    retained.add(entry.name);
  }
  const missing = roles.filter(role => !declared.has(role.name) && !retained.has(role.name));
  if (missing.length) throw Error(`Missing or stale role registry: ${missing.map(role => role.name).join('; ')}. Review upstream declarations and native retention together.`);
  return { roles, declared, retained };
}
