import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerAsk, validate } from '../extensions/pstack/ask.ts';

function feature(ui, { start = true, hasUI = true } = {}) {
  const tools = new Map();
  const pi = { registerTool: tool => tools.set(tool.name, tool) };
  const ask = registerAsk(pi);
  if (start) ask.start();
  const ctx = { hasUI, ui };
  return { tools, ask, run: (params, signal) => tools.get('pstack_ask').execute('call-1', params, signal, undefined, ctx) };
}

// Scripted dialogs: each reply is a string or undefined. Records every prompt.
function script(...replies) {
  const seen = [];
  const next = (kind) => async (title, options) => { seen.push({ kind, title, options }); return replies.shift(); };
  return { seen, ui: { select: next('select'), input: next('input'), confirm: async () => false, notify() {} }, left: () => replies.length };
}

const q = (extra = {}) => ({ id: 'a', question: 'Pick one?', options: ['x', 'y'], ...extra });

test('schema is one closed top-level object without anyOf', () => {
  const { tools } = feature(script().ui);
  const schema = JSON.parse(JSON.stringify(tools.get('pstack_ask').parameters));
  assert.equal(schema.type, 'object');
  assert.equal(schema.anyOf, undefined);
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.questions.minItems, 1);
  assert.equal(schema.properties.questions.maxItems, 8);
  assert.equal(schema.properties.questions.items.additionalProperties, false);
  assert.equal(schema.properties.questions.items.properties.options.maxItems, 12);
  assert.equal(tools.get('pstack_ask').label, 'Ask operator');
  assert.equal(tools.get('pstack_ask').executionMode, 'sequential');
});

test('tool is absent until started', () => {
  const f = feature(script().ui, { start: false });
  assert.equal(f.tools.size, 0);
  f.ask.start(); f.ask.start();
  assert.equal(f.tools.size, 1);
});

test('single select returns the chosen option', async () => {
  const s = script('y');
  const result = await feature(s.ui).run({ questions: [q()] });
  assert.equal(result.content[0].text, 'a: y');
  assert.deepEqual(result.details, { answers: [{ id: 'a', answers: ['y'], custom: false }], cancelled: false });
  assert.equal(result.isError, undefined);
});

test('recommended option is marked and maps back to the plain option', async () => {
  const s = script('y (recommended)');
  const result = await feature(s.ui).run({ questions: [q({ recommended: 1 })] });
  assert.deepEqual(s.seen[0].options, ['x', 'y (recommended)', 'Type my own answer']);
  assert.equal(result.content[0].text, 'a: y');
});

test('custom answer opens an input and allow_custom false hides it', async () => {
  const s = script('Type my own answer', '  mine  ');
  const result = await feature(s.ui).run({ questions: [q()] });
  assert.equal(result.content[0].text, 'a: mine');
  assert.equal(result.details.answers[0].custom, true);
  const off = script('x');
  await feature(off.ui).run({ questions: [q({ allow_custom: false })] });
  assert.deepEqual(off.seen[0].options, ['x', 'y']);
});

test('an empty custom answer returns to the choices instead of cancelling', async () => {
  const s = script('Type my own answer', '   ', 'y');
  const result = await feature(s.ui).run({ questions: [q()] });
  assert.equal(result.content[0].text, 'a: y');
  assert.deepEqual(s.seen.map(e => e.kind), ['select', 'input', 'select']);
  assert.equal(result.details.cancelled, false);
});

test('allow_multiple loops until Done and never repeats an answer', async () => {
  const s = script('x', 'Type my own answer', 'x', 'Done');
  const f = feature(s.ui);
  // custom text equal to an existing answer is ignored
  const result = await f.run({ questions: [q({ allow_multiple: true })] });
  assert.equal(result.content[0].text, 'a: x');
  assert.deepEqual(s.seen[0].options, ['x', 'y', 'Type my own answer']);
  assert.deepEqual(s.seen[1].options, ['y', 'Type my own answer', 'Done']);
  const t = script('x', 'Done');
  const some = await feature(t.ui).run({ questions: [q({ allow_multiple: true, allow_custom: false })] });
  assert.equal(some.content[0].text, 'a: x');
  // choosing every option finishes without a Done press
  const auto = script('x', 'y');
  const done = await feature(auto.ui).run({ questions: [q({ allow_multiple: true, allow_custom: false })] });
  assert.equal(done.content[0].text, 'a: x; y');
});

test('empty options asks for free text', async () => {
  const s = script('hello');
  const result = await feature(s.ui).run({ questions: [q({ options: [] })] });
  assert.equal(s.seen[0].kind, 'input');
  assert.deepEqual(result.details.answers, [{ id: 'a', answers: ['hello'], custom: true }]);
});

test('answer separators, quotes and terminal controls stay unambiguous', async () => {
  const single = await feature(script('a; b').ui).run({ questions: [q({ options: ['a; b'] })] });
  const multi = await feature(script('"a', 'b"').ui).run({ questions: [q({ options: ['"a', 'b"'], allow_custom: false, allow_multiple: true })] });
  assert.equal(single.content[0].text, 'a: "a; b"');
  assert.notEqual(single.content[0].text, multi.content[0].text);
  const raw = 'line\nnext\u009b2J\u2028end';
  const s = script('Type my own answer', raw, 'Done');
  const custom = await feature(s.ui).run({ questions: [q({ allow_multiple: true })] });
  assert.equal(custom.content[0].text, 'a: "line\\nnext\\u009b2J\\u2028end"');
  assert.doesNotMatch(s.seen.at(-1).title, /[\u009b\u2028]/);
  assert.deepEqual(custom.details.answers[0].answers, [raw]);
});

test('invalid input is refused before any dialog', async () => {
  const bad = [
    [{ questions: [q({ recommended: 2 })] }, /recommended/],
    [{ questions: [q({ recommended: -1 })] }, /recommended/],
    [{ questions: [q(), q()] }, /duplicated/],
    [{ questions: [q(), q({ id: 'b', question: '\x1b[2JPick?' })] }, /question must/],
    [{ questions: [q({ question: 'Choose\u009b2J' })] }, /question must/],
    [{ questions: [q({ id: '  ' })] }, /id/],
    [{ questions: [q({ id: 'a\nb' })] }, /id/],
    [{ questions: [q(), q({ id: 'b', options: ['Done '] })] }, /options/],
    [{ questions: [q({ options: ['x\ny'] })] }, /options/],
    [{ questions: [q({ options: ['x', 'x'] })] }, /unique/],
    [{ questions: [q({ options: ['Done'] })] }, /Done/],
    [{ questions: [q({ options: ['x', 'x (recommended)'] })] }, /recommended/],
    [{ questions: [] }, /1 to 8/],
  ];
  for (const [params, pattern] of bad) {
    const s = script('x');
    const result = await feature(s.ui).run(params);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, pattern);
    assert.equal(s.seen.length, 0);
  }
  assert.equal(validate({ questions: [q()] }), undefined);
});

test('no UI returns an error telling the model to ask in plain text', async () => {
  const s = script('x');
  const result = await feature(s.ui, { hasUI: false }).run({ questions: [q()] });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /plain numbered question/);
  assert.equal(s.seen.length, 0);
});

test('cancel mid-way reports answered questions and does not invent the rest', async () => {
  const s = script('x', undefined);
  const result = await feature(s.ui).run({ questions: [q({ id: 'a' }), q({ id: 'b' }), q({ id: 'c' })] });
  assert.equal(result.details.cancelled, true);
  assert.deepEqual(result.details.answers, [{ id: 'a', answers: ['x'], custom: false }]);
  assert.match(result.content[0].text, /a: x/);
  assert.match(result.content[0].text, /cancelled the rest \(b, c\)/);
  assert.doesNotMatch(result.content[0].text, /b: /);
  const first = await feature(script(undefined).ui).run({ questions: [q()] });
  assert.match(first.content[0].text, /No questions were answered/);
  assert.equal(first.details.cancelled, true);
});

test('cancel in custom input or abort during multi-select never reopens a dialog', async () => {
  const s = script('Type my own answer', undefined, 'x');
  const result = await feature(s.ui).run({ questions: [q()] });
  assert.deepEqual(result.details, { answers: [], cancelled: true });
  assert.equal(s.left(), 1);
  for (const picked of ['x', 'Type my own answer']) {
    const live = new AbortController();
    const ui = {
      select: async () => { assert.equal(live.signal.aborted, false); live.abort(); return picked; },
      input: () => assert.fail('input opened after abort'),
    };
    const during = await feature(ui).run({ questions: [q({ allow_multiple: true })] }, live.signal);
    assert.deepEqual(during.details, { answers: [], cancelled: true });
  }
});

test('abort signal stops before and during dialogs', async () => {
  const pre = new AbortController(); pre.abort();
  const s = script('x');
  const before = await feature(s.ui).run({ questions: [q()] }, pre.signal);
  assert.equal(before.details.cancelled, true);
  assert.equal(s.seen.length, 0);
  const live = new AbortController();
  const ui = { select: async () => { live.abort(); return 'x'; }, input: async () => undefined };
  const during = await feature(ui).run({ questions: [q({ id: 'a' }), q({ id: 'b' })] }, live.signal);
  assert.equal(during.details.cancelled, true);
  assert.deepEqual(during.details.answers, []);
  assert.match(during.content[0].text, /No questions were answered/);
});
