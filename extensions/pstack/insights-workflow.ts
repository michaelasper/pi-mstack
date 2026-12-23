import { createRequire } from 'node:module';
import type { Expression, Program, SpreadElement } from 'acorn';
import { array, object, text, type JsonObject } from './insights-store.ts';
import { isRoleLaunchRecord, roleUsageKey, type RoleLaunchRecord } from './role-usage.ts';

export type ChildRequest = { agent: string; model?: string; task?: string; role?: string; observation?: RoleLaunchRecord };

export function childRequest(value: unknown): ChildRequest[] {
  const item = object(value);
  const agent = text(item?.agent);
  if (!item || !agent || item.resume !== undefined) return [];
  return [{ agent, model: text(item.model), task: text(item.task), role: text(item.role) }];
}

function replyScript(reply: string) {
  const blocks = [...reply.matchAll(/^```(?:js|javascript)( workflow)?[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/gm)];
  const tagged = blocks.filter(block => block[1]);
  const candidates = tagged.length ? tagged : blocks;
  return candidates.length === 1 ? candidates[0][2] : undefined;
}

function literalRequest(node: Expression | SpreadElement | null): ChildRequest[] {
  if (node?.type !== 'ObjectExpression') return [];
  const input: JsonObject = {};
  for (const prop of node.properties) {
    if (prop.type !== 'Property' || prop.computed || prop.kind !== 'init') return [];
    const key = prop.key.type === 'Identifier' ? prop.key.name : prop.key.type === 'Literal' ? text(prop.key.value) : undefined;
    if (key === 'resume') return [];
    if (key !== 'agent' && key !== 'model' && key !== 'role' && key !== 'task') continue;
    const value = prop.value.type === 'Literal' ? text(prop.value.value)
      : prop.value.type === 'TemplateLiteral' && !prop.value.expressions.length ? prop.value.quasis[0].value.cooked ?? undefined : undefined;
    if (value === undefined && key !== 'task') return [];
    input[key] = value;
  }
  return childRequest(input);
}

function scriptRequests(script: string): ChildRequest[] {
  if (script.length > 64 * 1024) return [];
  let program: Program;
  try {
    const require = createRequire(import.meta.url);
    const { parse } = require('acorn') as typeof import('acorn');
    program = parse(script, { ecmaVersion: 'latest', allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true });
  } catch { return []; }
  const children: ChildRequest[] = [];
  for (const statement of program.body) {
    const expressions = statement.type === 'VariableDeclaration' ? statement.declarations.map(d => d.init)
      : statement.type === 'ExpressionStatement' ? [statement.expression]
      : statement.type === 'ReturnStatement' ? [statement.argument] : [];
    for (const expression of expressions) {
      const call = expression?.type === 'AwaitExpression' ? expression.argument : expression;
      if (call?.type !== 'CallExpression') continue;
      const target = call.callee;
      if (target.type !== 'MemberExpression' || target.computed || target.object.type !== 'Identifier' ||
          target.object.name !== 'runs' || target.property.type !== 'Identifier') continue;
      if (target.property.name === 'run') children.push(...literalRequest(call.arguments[1]));
      if (target.property.name === 'all' && call.arguments[0]?.type === 'ArrayExpression') {
        for (const item of call.arguments[0].elements) children.push(...literalRequest(item));
      }
    }
    if (statement.type === 'ReturnStatement' || statement.type === 'ThrowStatement') break;
  }
  return children;
}

export function workflowChildren(name: string, args: JsonObject, reply: () => string, result?: JsonObject) {
  const split = name === 'subagent_workflow';
  const options = object(args.options);
  const defaultModel = text(split ? options?.model : args.model);
  const recorded = new Map<string, ChildRequest>();
  for (const observation of array(object(result?.details)?.[roleUsageKey])) {
    if (!isRoleLaunchRecord(observation) || observation.toolName !== 'subagent_launch' || !observation.agent) continue;
    recorded.set(observation.toolCallId, { agent: observation.agent, model: observation.requestedModel ?? undefined, observation });
  }
  let hasLaunch = false;
  for (const value of array(object(result?.nestedCalls)?.calls)) {
    const call = object(value);
    if (call?.name !== 'subagent_launch') continue;
    hasLaunch = true;
    const id = text(call.id);
    if (!id || recorded.has(id) || call.status !== 'ok') continue;
    const [child] = childRequest(call.arguments);
    if (child) recorded.set(id, { ...child, model: child.model ?? defaultModel });
  }
  if (recorded.size || hasLaunch) return { children: [...recorded.values()], literal: false };
  const parallel = (split ? args.name : args.workflow) === 'parallel';
  const inline = split ? args.file === undefined && args.name === undefined && args.script === undefined
    : args.workflow === true || args.workflow === 'true';
  const option = text(split ? args.script : options?.script);
  const script = option && option !== 'null' ? option : inline ? replyScript(reply()) : undefined;
  const children = parallel ? array(object(args.args)?.tasks).flatMap(childRequest) : script ? scriptRequests(script) : [];
  for (const child of children) child.model ??= defaultModel;
  return { children, literal: !parallel };
}
