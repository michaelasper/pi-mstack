import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const sourceExtensions = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const resolutionSuffixes = ['', '.ts', '.mts', '.cts', '.mjs', '.js', '.cjs', '.json', '/index.ts', '/index.mts', '/index.mjs', '/index.js', '/index.cjs'];
const builtins = new Set(builtinModules);

const areas = [
  { name: 'Runtime', directory: 'extensions', allow: ['extensions'], metadata: ['dependencies', 'peerDependencies'] },
  { name: 'Tooling', directory: 'tools', allow: ['tools'], metadata: ['dependencies', 'devDependencies', 'peerDependencies'] },
  { name: 'Scripts', directory: 'scripts', allow: ['scripts', 'tools'], metadata: ['dependencies', 'devDependencies', 'peerDependencies'] },
];

const stableVersion = /^\d+\.\d+\.\d+$/;
const peerMinimum = /^\^(\d+\.\d+\.\d+)$/;
const engineMinimum = /^>=\s*(\d+\.\d+\.\d+)$/;

function diagnostic(rule, path, line, message, remediation) {
  return line === undefined ? { rule, path, message, remediation } : { rule, path, line, message, remediation };
}

function lineAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function relativePath(root, absolute) {
  return relative(root, absolute).split(sep).join('/');
}

function executableFiles(root) {
  const files = [], findings = [];
  function walk(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) findings.push(diagnostic('import-boundary', relativePath(root, path), undefined, 'A symbolic source path can hide files from the governed source inventory.', 'Use regular source files and direct imports inside the owned directory.'));
      else if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && sourceExtensions.has(entry.name.slice(entry.name.lastIndexOf('.')))) files.push(path);
    }
  }
  for (const area of areas) {
    const start = join(root, area.directory);
    if (existsSync(start)) walk(start);
  }
  return { files: files.sort(), findings };
}

function areaFor(path) {
  return areas.find(area => path === area.directory || path.startsWith(area.directory + '/'));
}

function resolveLocal(fromFile, specifier) {
  const base = specifier.startsWith('file:') ? fileURLToPath(specifier) : resolve(dirname(fromFile), specifier);
  for (const suffix of resolutionSuffixes) {
    const candidate = base + suffix;
    if (!existsSync(candidate)) continue;
    const stats = statSync(candidate, { throwIfNoEntry: false });
    if (!stats?.isFile()) continue;
    return realpathSync(candidate);
  }
  return undefined;
}

function packageNameOf(specifier) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function specifiersOf(source, SyntaxKind) {
  const found = [];
  const literal = node => node && (node.kind === SyntaxKind.StringLiteral || node.kind === SyntaxKind.NoSubstitutionTemplateLiteral);
  function visit(node) {
    if (node.kind === SyntaxKind.ImportDeclaration || node.kind === SyntaxKind.ExportDeclaration) {
      if (node.moduleSpecifier) found.push(literal(node.moduleSpecifier) ? { text: node.moduleSpecifier.text, node } : { node });
    } else if (node.kind === SyntaxKind.ImportEqualsDeclaration) {
      const reference = node.moduleReference;
      if (reference?.kind === SyntaxKind.ExternalModuleReference) found.push(literal(reference.expression) ? { text: reference.expression.text, node } : { node });
    } else if (node.kind === SyntaxKind.ImportType) {
      const argument = node.argument;
      if (argument?.kind === SyntaxKind.LiteralType && literal(argument.literal)) found.push({ text: argument.literal.text, node });
      else found.push({ node });
    } else if (node.kind === SyntaxKind.CallExpression) {
      const callee = node.expression;
      const loader = callee?.kind === SyntaxKind.ImportKeyword ? 'import()' : callee?.kind === SyntaxKind.Identifier && callee.getText(source) === 'require' ? 'require()' : undefined;
      if (loader) {
        const argument = node.arguments[0];
        if (node.arguments.length !== 1 || !literal(argument)) found.push({ node, loader });
        else found.push({ text: argument.text, node, loader });
      }
    }
    node.forEachChild(visit);
  }
  source.forEachChild(visit);
  return found;
}

function lineOf(source, node) {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

function importDiagnostics(root, pkg, file, source, SyntaxKind) {
  const path = relativePath(root, file);
  const area = areaFor(path);
  const findings = [];
  for (const entry of specifiersOf(source, SyntaxKind)) {
    const line = lineOf(source, entry.node);
    if (entry.text === undefined) {
      findings.push(diagnostic('computed-loading', path, line, `${area.name} ${entry.loader ?? 'module specifier'} is not a literal, so its target cannot be checked.`, 'Use a literal specifier, or move the dynamic loading out of governed source.'));
      continue;
    }
    const specifier = entry.text;
    if (builtins.has(specifier) || specifier.startsWith('node:')) continue;
    if (specifier.startsWith('#')) {
      findings.push(diagnostic('import-boundary', path, line, `Package import alias "${specifier}" is not supported by this boundary policy.`, 'Import the local file directly so the check can verify its target.'));
      continue;
    }
    if (specifier === pkg.name || specifier.startsWith(pkg.name + '/')) {
      findings.push(diagnostic('self-import', path, line, `${area.name} imports the package by its published name "${specifier}", which bypasses the local boundary policy.`, 'Import the local file directly so the check can verify the target.'));
      continue;
    }
    if (specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('file:')) {
      const target = resolveLocal(file, specifier);
      if (!target) {
        findings.push(diagnostic('unresolved-local', path, line, `Local import "${specifier}" does not resolve to a file.`, 'Correct the path, or omit the extension so the check can resolve the source file.'));
        continue;
      }
      const targetPath = relativePath(root, target);
      if (targetPath.startsWith('..')) {
        findings.push(diagnostic('import-boundary', path, line, `Local import "${specifier}" resolves to ${target}, outside the repository.`, `Keep ${area.name.toLowerCase()} local imports inside ${area.allow.map(name => name + '/').join(' or ')}.`));
        continue;
      }
      const allowed = !targetPath.split('/').includes('node_modules') && area.allow.some(name => targetPath === name || targetPath.startsWith(name + '/'));
      if (!allowed) {
        findings.push(diagnostic('import-boundary', path, line, `Local import "${specifier}" resolves to ${targetPath}. ${area.name} code may import local files only from ${area.allow.map(name => name + '/').join(' or ')}.`, `Move the imported behavior into ${area.allow[0]}/, or remove this import.`));
      }
      continue;
    }
    const name = packageNameOf(specifier);
    if (!area.metadata.some(field => pkg[field] && Object.hasOwn(pkg[field], name))) {
      findings.push(diagnostic('undeclared-dependency', path, line, `External package "${name}" is not declared in package.json ${area.metadata.join(', ')}.`, `Add "${name}" to ${area.metadata[0]} in package.json, or remove the import.`));
    }
  }
  return findings;
}

async function checkImports(root, pkg) {
  const { files, findings } = executableFiles(root);
  if (!files.length) return findings;
  let API, SyntaxKind;
  try {
    [{ API }, { SyntaxKind }] = await Promise.all([import('typescript/sync'), import('typescript/ast')]);
  } catch (error) {
    return [...findings, diagnostic('parser', 'scripts/guardrails.mjs', undefined, `The pinned TypeScript parser is unavailable, so import boundaries cannot be verified. ${error.message}`, 'Run npm ci --ignore-scripts in the repository root, then rerun this check.')];
  }
  const api = new API({ cwd: root });
  try {
    const snapshot = api.createSnapshot({ openFiles: files });
    try {
      for (const file of files) {
        const program = snapshot.getDefaultProjectForFile(file).program;
        const source = program.getSourceFile(file);
        if (!source) {
          findings.push(diagnostic('parser', relativePath(root, file), undefined, 'The pinned TypeScript parser returned no source tree for this file.', 'Rewrite the file as valid TypeScript or JavaScript, then rerun this check.'));
          continue;
        }
        for (const error of program.getSyntacticDiagnostics(file)) {
          const line = source.getLineAndCharacterOfPosition(error.start ?? 0).line + 1;
          findings.push(diagnostic('parser', relativePath(root, file), line, 'Source syntax is invalid, so a complete import check cannot be established.', 'Fix the syntax error and rerun the check.'));
        }
        findings.push(...importDiagnostics(root, pkg, file, source, SyntaxKind));
      }
    } finally {
      snapshot.dispose();
    }
  } catch (error) {
    findings.push(diagnostic('parser', 'package.json', undefined, `The pinned TypeScript parser failed, so import boundaries cannot be verified. ${error.message}`, 'Rerun the check, then report a persistent parser failure instead of bypassing it.'));
  } finally {
    api.close();
  }
  return findings;
}

function versionContract(pkg) {
  const errors = [];
  const exact = (field, name) => {
    const value = pkg[field]?.[name];
    if (typeof value !== 'string' || !stableVersion.test(value)) errors.push({ field, name, reason: `must be an exact stable version, found ${JSON.stringify(value)}` });
    return value;
  };
  const minimum = (name) => {
    const value = pkg.peerDependencies?.[name];
    const match = typeof value === 'string' ? peerMinimum.exec(value) : null;
    if (!match) errors.push({ field: 'peerDependencies', name, reason: `must be a caret minimum such as ^1.2.3, found ${JSON.stringify(value)}` });
    return match?.[1];
  };
  const expected = {
    'pi-subagents': exact('dependencies', 'pi-subagents'),
    '@earendil-works/pi-coding-agent': exact('devDependencies', '@earendil-works/pi-coding-agent'),
    '@earendil-works/pi-ai': exact('devDependencies', '@earendil-works/pi-ai'),
    '@trevonistrevon/pi-loop': exact('devDependencies', '@trevonistrevon/pi-loop'),
  };
  expected.typebox = minimum('typebox');
  expected['@earendil-works/pi-agent-core'] = expected['@earendil-works/pi-coding-agent'];
  const sdk = expected['@earendil-works/pi-coding-agent'];
  expected.host = minimum('@earendil-works/pi-coding-agent');
  if (expected['@earendil-works/pi-ai'] !== sdk) errors.push({ field: 'devDependencies', name: '@earendil-works/pi-ai', reason: 'must match the pinned Pi SDK' });
  for (const name of ['@earendil-works/pi-agent-core', '@earendil-works/pi-ai']) {
    if (minimum(name) !== expected.host) errors.push({ field: 'peerDependencies', name, reason: 'must match the Pi host minimum' });
  }
  if (expected.host && typeof sdk === 'string' && sdk !== expected.host) {
    const major = expected.host.split('.')[0];
    if (major === '0' || !sdk.startsWith(major + '.') || sdk.localeCompare(expected.host, 'en', { numeric: true }) < 0) {
      errors.push({ field: 'devDependencies', name: '@earendil-works/pi-coding-agent', reason: 'must be compatible with the Pi host minimum' });
    }
  }
  const engine = typeof pkg.engines?.node === 'string' ? engineMinimum.exec(pkg.engines.node) : null;
  if (!engine) errors.push({ field: 'engines', name: 'node', reason: `must be a minimum such as >=22.19.0, found ${JSON.stringify(pkg.engines?.node)}` });
  return { expected: errors.length ? undefined : { ...expected, node: engine[1] }, errors };
}

function guidanceAnchors(expected) {
  const loop = `npm:@trevonistrevon/pi-loop@${expected['@trevonistrevon/pi-loop']}`;
  const subagents = `npm:pi-subagents@${expected['pi-subagents']}`;
  const host = expected.host;
  const node = expected.node.split('.').slice(0, 2).join('.');
  return [
    { path: 'README.md', text: [`pi install ${loop}`, `pi install ${subagents}`, `**Node.js ${node} or later**`, `**Pi ${host}**`] },
    { path: 'docs/how-to/install.md', text: [`pi install ${loop}`, `pi install ${subagents}`, `Node.js ${node} or later, and Pi ${host}`] },
    { path: 'docs/tutorials/first-session.md', text: [`pi install ${loop}`, `pi install ${subagents}`, `Node.js ${node} or later, and Pi ${host}`] },
    { path: 'generated/skills/poteto-help/SKILL.md', text: [`1. Install \`${loop}\`, \`${subagents}\`, and this local package with three explicit \`pi install\` commands.`] },
    { path: 'docs/reference/compatibility.md', text: [`Minimum ${expected.node}.`, `Minimum ${host}; pinned SDK ${expected['@earendil-works/pi-coding-agent']}`, `\`@trevonistrevon/pi-loop\` ${expected['@trevonistrevon/pi-loop']}`, `\`pi-subagents\` ${expected['pi-subagents']}`] },
    { path: 'docs/reference/grounding.md', text: [`depends on exactly \`pi-subagents\` ${expected['pi-subagents']}`, `Pi ${host}`] },
    { path: 'docs/reference/local-agents.md', text: [`Native pi-subagents ${expected['pi-subagents']}`] },
  ];
}

function versionTokens(expected) {
  return [
    { label: 'pi-loop', pattern: /@trevonistrevon\/pi-loop@(\d+\.\d+\.\d+)/g, version: expected['@trevonistrevon/pi-loop'] },
    { label: 'pi-loop', pattern: /@trevonistrevon\/pi-loop` (\d+\.\d+\.\d+)/g, version: expected['@trevonistrevon/pi-loop'] },
    { label: 'pi-subagents', pattern: /pi-subagents@(\d+\.\d+\.\d+)/g, version: expected['pi-subagents'] },
    { label: 'pi-subagents', pattern: /pi-subagents`? (\d+\.\d+\.\d+)/g, version: expected['pi-subagents'] },
    { label: 'Pi host', pattern: /\bPi (\d+\.\d+\.\d+)/g, version: expected.host },
  ];
}

function scanTokens(path, text, expected) {
  const findings = [];
  for (const token of versionTokens(expected)) {
    for (const match of text.matchAll(token.pattern)) {
      if (match[1] === token.version) continue;
      findings.push(diagnostic('version-drift', path, lineAt(text, match.index), `${token.label} ${match[1]} disagrees with package.json ${token.version}.`, `Change this guidance to ${token.label} ${token.version}, or move the historical note out of the checked guidance.`));
    }
  }
  return findings;
}

function patchGuidance(text, expected) {
  const findings = [];
  let patch;
  try {
    patch = JSON.parse(text);
  } catch (error) {
    findings.push(diagnostic('version-drift', 'port/patches.json', undefined, `Cannot parse the patch manifest. ${error.message}`, 'Restore valid JSON in port/patches.json.'));
    return findings;
  }
  const replacements = [];
  (function walk(value, pointer) {
    if (Array.isArray(value)) value.forEach((entry, index) => walk(entry, `${pointer}[${index}]`));
    else if (value && typeof value === 'object') for (const key of Object.keys(value)) walk(value[key], `${pointer}.${key}`);
    else if (typeof value === 'string' && /\.new$/.test(pointer)) replacements.push({ pointer, value });
  })(patch, '');
  const install = replacements.filter(entry => entry.value.includes('pi install'));
  if (!install.length) findings.push(diagnostic('version-drift', 'port/patches.json', undefined, 'No active install guidance replacement mentions pi install.', 'Restore the pi install replacement in port/patches.json and regenerate the package.'));
  for (const entry of install) {
    for (const specifier of [`npm:@trevonistrevon/pi-loop@${expected['@trevonistrevon/pi-loop']}`, `npm:pi-subagents@${expected['pi-subagents']}`]) {
      if (!entry.value.includes(specifier)) findings.push(diagnostic('version-drift', 'port/patches.json', undefined, `Install guidance at ${entry.pointer} does not name ${specifier}.`, `Update that replacement text to ${specifier} and regenerate the package.`));
    }
  }
  for (const entry of replacements) findings.push(...scanTokens('port/patches.json', entry.value, expected).map(finding => ({ ...finding, message: `${finding.message} (${entry.pointer})` })));
  return findings;
}

function lockDiagnostics(root, pkg, expected) {
  const findings = [];
  let lock;
  try {
    lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  } catch (error) {
    return [diagnostic('version-drift', 'package-lock.json', undefined, `Cannot read the lockfile baseline. ${error.message}`, 'Run npm install --package-lock-only --ignore-scripts to regenerate package-lock.json.')];
  }
  const rootEntry = lock.packages?.[''];
  if (lock.name !== pkg.name || lock.version !== pkg.version || rootEntry?.name !== pkg.name || rootEntry?.version !== pkg.version) findings.push(diagnostic('version-drift', 'package-lock.json', undefined, 'The root lockfile name or version disagrees with package.json.', 'Run npm install --package-lock-only --ignore-scripts to refresh the root lockfile metadata.'));
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const manifest = pkg[field] ?? {}, locked = rootEntry?.[field] ?? {};
    const names = [...new Set([...Object.keys(manifest), ...Object.keys(locked)])].sort();
    for (const name of names) {
      if (manifest[name] === locked[name]) continue;
      findings.push(diagnostic('version-drift', 'package-lock.json', undefined, `Root lockfile ${field}.${name} is ${JSON.stringify(locked[name])} but package.json declares ${JSON.stringify(manifest[name])}.`, 'Run npm install --package-lock-only --ignore-scripts so the lockfile mirrors package.json.'));
    }
  }
  for (const name of ['@earendil-works/pi-agent-core', '@earendil-works/pi-coding-agent', '@earendil-works/pi-ai', '@trevonistrevon/pi-loop', 'pi-subagents', 'typebox']) {
    const version = name === 'typebox' ? expected.typebox : expected[name];
    const installed = lock.packages?.['node_modules/' + name]?.version;
    if (installed !== version) findings.push(diagnostic('version-drift', 'package-lock.json', undefined, `Locked ${name} is ${JSON.stringify(installed)} but package.json requires ${version}.`, `Update the ${name} baseline with npm install --package-lock-only --ignore-scripts, or correct the package.json pin.`));
  }
  return findings;
}

function checkGuidance(root, pkg) {
  const contract = versionContract(pkg);
  if (!contract.expected) {
    return contract.errors.map(error => diagnostic('version-drift', 'package.json', undefined, `${error.field}.${error.name} ${error.reason}.`, 'Use a supported version form so the guidance check can derive an expectation.'));
  }
  const expected = contract.expected;
  const findings = [];
  for (const anchor of guidanceAnchors(expected)) {
    let text;
    try {
      text = readFileSync(join(root, anchor.path), 'utf8');
    } catch {
      findings.push(diagnostic('version-drift', anchor.path, undefined, 'Required installation or compatibility guidance is missing.', 'Restore the current install and compatibility guidance for this file.'));
      continue;
    }
    for (const required of anchor.text) {
      const occurrences = text.split(required).length - 1;
      if (occurrences === 1) continue;
      if (occurrences > 1) {
        findings.push(diagnostic('version-drift', anchor.path, undefined, `Required guidance appears ${occurrences} times: ${required}`, 'Keep one authoritative current installation instruction.'));
        continue;
      }
      const short = required.length > 120 ? required.slice(0, 117) + '...' : required;
      findings.push(diagnostic('version-drift', anchor.path, undefined, `Required guidance text is absent: ${short}`, `Restore the current line naming the supported versions, then rerun the check.`));
    }
    findings.push(...scanTokens(anchor.path, text, expected));
  }
  let patchText;
  try {
    patchText = readFileSync(join(root, 'port/patches.json'), 'utf8');
  } catch {
    findings.push(diagnostic('version-drift', 'port/patches.json', undefined, 'The patch manifest is missing.', 'Restore port/patches.json so installation guidance can be verified.'));
  }
  if (patchText !== undefined) findings.push(...patchGuidance(patchText, expected));
  findings.push(...lockDiagnostics(root, pkg, expected));
  return findings;
}

function checkFeatureMap(root) {
  const path = 'docs/verification.md';
  let text;
  try {
    text = readFileSync(join(root, path), 'utf8');
  } catch {
    return [diagnostic('feature-map', path, undefined, 'The verification reference is missing.', 'Restore docs/verification.md with its evidence table.')];
  }
  const lines = text.split('\n');
  const start = lines.findIndex(line => line.trim() === '## Evidence by contract');
  if (start < 0) return [diagnostic('feature-map', path, undefined, 'The "Evidence by contract" table is missing.', 'Restore the contract table so the check can verify its test paths.')];
  const rows = [];
  for (let index = start + 1; index < lines.length && !lines[index].startsWith('## '); index++) {
    const line = lines[index];
    if (!line.startsWith('|') || /^\|\s*-+/.test(line)) continue;
    const cells = line.split('|').slice(1, -1).map(cell => cell.trim());
    if (cells.length < 2 || cells[0] === 'Contract') continue;
    rows.push({ line: index + 1, contract: cells[0], evidence: cells.slice(1).join(' | ') });
  }
  const findings = [];
  if (!rows.length) findings.push(diagnostic('feature-map', path, undefined, 'The evidence table contains no contracts.', 'Restore the feature-to-verification mapping.'));
  if (!rows.some(row => /tests\/[\w./-]+\.test\.mjs/.test(row.evidence))) findings.push(diagnostic('feature-map', path, undefined, 'No evidence row names an executable test file.', 'Name the test file that proves each contract in the evidence table.'));
  for (const row of rows) {
    if (!row.evidence) findings.push(diagnostic('feature-map', path, row.line, `The "${row.contract}" row names no evidence.`, 'Name the test file that proves this contract, or remove the row.'));
  }
  for (const row of rows) {
    for (const match of row.evidence.matchAll(/`(tests\/[\w./-]+\.test\.mjs)`/g)) {
      if (existsSync(join(root, match[1]))) continue;
      findings.push(diagnostic('feature-map', path, row.line, `The "${row.contract}" row names ${match[1]}, which does not exist.`, `Add ${match[1]}, or name the test that proves this contract.`));
    }
  }
  return findings;
}

export async function checkRepository(root) {
  const resolved = realpathSync(resolve(root));
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(join(resolved, 'package.json'), 'utf8'));
  } catch (error) {
    return [diagnostic('repository', 'package.json', undefined, `Cannot read the package manifest. ${error.message}`, 'Run the check from the repository root, or pass --root.')];
  }
  const findings = [...await checkImports(resolved, pkg), ...checkGuidance(resolved, pkg), ...checkFeatureMap(resolved)];
  return findings.sort((left, right) => left.path.localeCompare(right.path) || (left.line ?? 0) - (right.line ?? 0) || left.rule.localeCompare(right.rule) || left.message.localeCompare(right.message));
}

function format(finding) {
  const location = finding.line === undefined ? finding.path : `${finding.path}:${finding.line}`;
  return `${location} [${finding.rule}] ${finding.message}\n  remediation: ${finding.remediation}`;
}

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  const args = process.argv.slice(2);
  if (args.length !== 0 && (args.length !== 2 || args[0] !== '--root' || !args[1] || args[1].startsWith('--'))) {
    process.stderr.write('Usage: node scripts/guardrails.mjs [--root PATH]\n');
    process.exitCode = 1;
  } else {
    try {
      const findings = await checkRepository(args.length ? args[1] : process.cwd());
      for (const finding of findings) process.stdout.write(format(finding) + '\n');
      if (findings.length) {
        process.stderr.write(`${findings.length} guardrail finding(s).\n`);
        process.exitCode = 1;
      } else process.stderr.write('guardrails: repository checks passed.\n');
    } catch (error) {
      process.stderr.write(`Guardrail check failed to run. ${error.message}\n`);
      process.exitCode = 1;
    }
  }
}
