import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { detectSleepPoll, monitorAvailability, registerSleepPoll } from '../extensions/pstack/sleep-poll.ts';

function setup({ flag = 'off', active = ['bash', 'MonitorCreate'], tools } = {}) {
  const registeredFlags = new Map();
  const handlers = new Map();
  const reports = [];
  let activeTools = [...active];
  let allTools = tools ?? [
    { name: 'bash', description: 'Run bash', parameters: {}, exposure: 'direct', sourceInfo: { path: 'builtin:bash', source: 'builtin', scope: 'builtin', origin: 'top-level' } },
    { name: 'MonitorCreate', description: 'Create monitor', parameters: {}, exposure: 'direct', sourceInfo: { path: '/custom/local/pi-loop/index.ts', source: 'extension', scope: 'user', origin: 'top-level' } },
  ];
  const pi = {
    registerFlag(name, options) { registeredFlags.set(name, options); },
    getFlag(name) { return flag === undefined ? registeredFlags.get(name)?.default : flag; },
    on(event, handler) { handlers.set(event, [...(handlers.get(event) ?? []), handler]); return () => {}; },
    getAllTools() { return typeof allTools === 'function' ? allTools() : allTools; },
    getActiveTools() { return activeTools; },
  };
  const report = (_ctx, text, error) => reports.push({ text, error });
  const guard = registerSleepPoll(pi, report);
  const ctx = { hasUI: false, ui: { notify() {} } };
  const emit = async (event, payload = {}) => {
    let last;
    for (const handler of handlers.get(event) ?? []) {
      const res = await handler(payload, ctx);
      if (res !== undefined) last = res;
    }
    return last;
  };
  return {
    registeredFlags,
    guard,
    ctx,
    reports,
    emit,
    setActive(next) { activeTools = [...next]; },
    setAllTools(next) { allTools = next; },
  };
}

test('detectSleepPoll matches positive sleep-plus-probe and loop patterns', () => {
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks 123'), { kind: 'pr-checks', pr: '123' });
  assert.deepEqual(detectSleepPoll('sleep 10 && gh pr view'), { kind: 'pr-view' });
  assert.deepEqual(detectSleepPoll('sleep 10\ngh pr view 45'), { kind: 'pr-view', pr: '45' });
  assert.deepEqual(detectSleepPoll('sleep 5\ngh run view 9876543210'), { kind: 'run-view', run: '9876543210' });
  assert.deepEqual(detectSleepPoll('sleep 0.05m; gh pr checks'), { kind: 'pr-checks' });
  assert.deepEqual(detectSleepPoll('sleep 3; gh pr checks'), { kind: 'pr-checks' });
  assert.deepEqual(detectSleepPoll('sleep 3s; gh pr checks'), { kind: 'pr-checks' });
  assert.deepEqual(detectSleepPoll('sleep 1m 30s; gh pr checks'), { kind: 'pr-checks' });
  assert.deepEqual(detectSleepPoll('/bin/sleep -- 5; gh pr checks 9'), { kind: 'pr-checks', pr: '9' });
  assert.deepEqual(detectSleepPoll('/usr/bin/sleep 5; gh pr checks'), { kind: 'pr-checks' });
  assert.deepEqual(detectSleepPoll('FOO=1 sleep 5 >/dev/null 2>&1; gh pr checks'), { kind: 'pr-checks' });
  assert.deepEqual(detectSleepPoll('sleep 5; gh run list'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll('sleep 5; gh pr status'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll('sleep 5; kubectl get pods'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll('sleep 5; kubectl -n prod rollout status deploy/web'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll('sleep 5; curl -s http://localhost:3000/health'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll('sleep 5; curl -X GET https://example.test/health'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll('sleep 5; curl --request=GET https://example.test/health'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll('sleep 5; curl -XGET https://example.test/health'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll('sleep 5; curl -I https://example.test/health'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll('sleep 5; curl -sI https://example.test/health'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll('sleep 5; curl --head https://example.test/health'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll('sleep 5; curl -X HEAD https://example.test/health'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll('sleep 5; curl -s -o /dev/null -w "%{http_code}" https://example.test/health'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll('sleep 5; ps aux'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll('sleep 5; pgrep node'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll("bash -c 'sleep 30; gh pr checks 123'"), { kind: 'pr-checks', pr: '123' });
  assert.deepEqual(detectSleepPoll('sh -lc "sleep 10 && curl http://localhost"'), { kind: 'probe' });
  assert.deepEqual(detectSleepPoll('sleep 30; GH_TOKEN="$TOKEN" gh pr checks 42'), { kind: 'pr-checks', pr: '42' });
  assert.deepEqual(detectSleepPoll("sleep 30; GH_TOKEN='secret-val' gh pr checks 42"), { kind: 'pr-checks', pr: '42' });
  assert.deepEqual(detectSleepPoll('GH_TOKEN="$TOKEN" sleep 5; gh pr checks 42'), { kind: 'pr-checks', pr: '42' });
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks 42 --json bucket'), { kind: 'pr-checks', pr: '42' });
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks 42 --required'), { kind: 'pr-checks', pr: '42', required: true });
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks --required'), { kind: 'pr-checks', required: true });
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks 42 --required --fail-fast'), { kind: 'pr-checks', pr: '42', required: true, failFast: true });
  assert.deepEqual(detectSleepPoll("bash -c $'sleep 30\\ngh pr checks 42'"), { kind: 'pr-checks', pr: '42' });
  assert.deepEqual(detectSleepPoll("bash -c $'sleep 30\\t&&\\tgh pr checks 42'"), { kind: 'pr-checks', pr: '42' });
  assert.deepEqual(detectSleepPoll("sleep 30; gh pr checks $'\\61\\62'"), { kind: 'pr-checks', pr: '12' });
  assert.deepEqual(detectSleepPoll("sleep 30; gh pr checks $'\\x34\\x32'"), { kind: 'pr-checks', pr: '42' });
  assert.deepEqual(detectSleepPoll("echo $'\\z'; sleep 30; gh pr checks 42"), { kind: 'pr-checks', pr: '42' });
  assert.deepEqual(detectSleepPoll("export 'GH_TOKEN=secret'; sleep 30; gh pr checks 42"), { kind: 'pr-checks', pr: '42' });
  assert.deepEqual(detectSleepPoll('export "GH_TOKEN=$TOKEN"; sleep 30; gh pr checks 42'), { kind: 'pr-checks', pr: '42' });
  assert.deepEqual(detectSleepPoll("'GH_REPO=org/other'; sleep 30; gh pr checks 42"), { kind: 'pr-checks', pr: '42' });

  assert.deepEqual(detectSleepPoll('until gh pr checks; do sleep 5; done'), { kind: 'loop' });
  assert.deepEqual(detectSleepPoll('while true; do sleep 10; done'), { kind: 'loop' });
  assert.deepEqual(detectSleepPoll('while true; do sleep 1; done'), { kind: 'loop' });
  assert.deepEqual(detectSleepPoll('while true; do sleep "$WAIT"; done'), { kind: 'loop' });
  assert.deepEqual(detectSleepPoll('while true; do sleep $WAIT; done'), { kind: 'loop' });
  assert.deepEqual(detectSleepPoll('for i in 1 2 3; do gh pr checks && break; sleep 5; done'), { kind: 'loop' });
  assert.deepEqual(detectSleepPoll('for ((i=0; i<3; i++)); do sleep 5; done'), { kind: 'loop' });
  assert.deepEqual(detectSleepPoll('while true; do\n  until gh pr checks; do\n    sleep 5\n  done\ndone'), { kind: 'loop' });
  assert.deepEqual(detectSleepPoll("bash -c 'while true; do sleep 5; done'"), { kind: 'loop' });
});

test('detectSleepPoll returns first match, enforces 20-digit ID limit, and flags unpreservable targets', () => {
  assert.deepEqual(detectSleepPoll('until gh pr checks; do sleep 5; done; sleep 30; gh pr checks 123'), { kind: 'loop' });
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks 123; while true; do sleep 5; done'), { kind: 'pr-checks', pr: '123' });
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks 123456789012345678901'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks --repo secret/repo 123'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks 42 --repo private/secret'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks -R private/secret 42'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr view 42 --repo private/secret'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('sleep 30; gh run view 99 --repo private/secret'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks feature/branch'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('sleep 30; GH_REPO=org/other gh pr checks 42'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('sleep 30; GH_HOST=ghe.example.test gh pr checks 42'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('GH_REPO=org/other; sleep 30; gh pr checks 42'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('export GH_REPO=org/other && sleep 30; gh pr checks 42'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll("export 'GH_REPO=org/other'; sleep 30; gh pr checks 42"), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('export "GH_REPO=org/other"; sleep 30; gh pr checks 42'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('export "GH_REPO=$OTHER"; sleep 30; gh pr checks 42'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll("declare -x 'GH_REPO=org/other'; sleep 30; gh pr checks 42"), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('export "$VAR"; sleep 30; gh pr checks 42'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('sleep 30; gh run view 99 --attempt 1'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('sleep 30; gh run view 99 -a 1'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('sleep 30; gh run view 99 --job 456'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll("sleep 30; gh pr checks $'\\u0034\\u0032'"), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll("sleep 30; gh pr checks $'\\z42'"), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll("sleep 30; gh pr checks $'\\200'"), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll("sleep 30; gh pr checks $'\\0'"), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('cd ../other && sleep 30; gh pr checks 42'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('pushd ../other && sleep 30; gh run view 99'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('cd ../other && sleep 30; gh pr checks'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('cd ../other && bash -c "sleep 30; gh pr checks 42"'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('(cd ../other && sleep 30; gh pr checks 42)'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('(cd ../other) && sleep 30; gh pr checks 42'), { kind: 'pr-checks', pr: '42' });
});

test('detectSleepPoll rejects non-polling delays, unrelated commands, heredocs, and malformed inputs', () => {
  assert.equal(detectSleepPoll('sleep 0.1'), undefined);
  assert.equal(detectSleepPoll('sleep 0.1; gh pr checks'), undefined);
  assert.equal(detectSleepPoll('while true; do sleep 0.1; done'), undefined);
  assert.equal(detectSleepPoll('sleep 2.99; gh pr checks'), undefined);
  assert.equal(detectSleepPoll('sleep 30'), undefined);
  assert.equal(detectSleepPoll('sleep 5; echo ready'), undefined);
  assert.equal(detectSleepPoll('sleep 5; npm run build'), undefined);
  assert.equal(detectSleepPoll('sleep 3 && kill $PID'), undefined);
  assert.equal(detectSleepPoll('sleep 5; touch file'), undefined);
  assert.equal(detectSleepPoll('sleep 30; gh pr merge 123'), undefined);
  assert.equal(detectSleepPoll('sleep 5; kubectl apply -f get.yaml'), undefined);
  assert.equal(detectSleepPoll('sleep 5; curl -X POST -d payload https://example.test/jobs'), undefined);
  assert.equal(detectSleepPoll('sleep 5; curl -XPOST https://example.test/jobs'), undefined);
  assert.equal(detectSleepPoll('sleep 5; curl --request=POST https://example.test/jobs'), undefined);
  assert.equal(detectSleepPoll('sleep 5; curl -X DELETE https://example.test/jobs/1'), undefined);
  assert.equal(detectSleepPoll('sleep 5; curl --request DELETE https://example.test/jobs/1'), undefined);
  assert.equal(detectSleepPoll('sleep 5; curl -d payload https://example.test/jobs'), undefined);
  assert.equal(detectSleepPoll('sleep 5; curl --data-raw "{}" https://example.test/jobs'), undefined);
  assert.equal(detectSleepPoll('sleep 5; curl --json "{}" https://example.test/jobs'), undefined);
  assert.equal(detectSleepPoll('sleep 5; curl -T artifact.tgz https://example.test/upload'), undefined);
  assert.equal(detectSleepPoll('sleep 5; curl --upload-file artifact.tgz https://example.test/upload'), undefined);
  assert.equal(detectSleepPoll('sleep 5; curl -F file=@artifact.tgz https://example.test/upload'), undefined);
  assert.equal(detectSleepPoll('sleep 5; curl --form file=@artifact.tgz https://example.test/upload'), undefined);
  assert.equal(detectSleepPoll('sleep 5; curl "$CURL_OPTS" https://example.test/health'), undefined);
  assert.equal(detectSleepPoll('sleep 5; curl --unknown-flag https://example.test/health'), undefined);
  assert.equal(detectSleepPoll('sleep 5; curl -s'), undefined);
  assert.equal(detectSleepPoll('sleep 30; "GH_TOKEN=secret" gh pr checks 42'), undefined);
  assert.equal(detectSleepPoll("sleep 30; 'GH_REPO=org/other' gh pr checks 42"), undefined);
  assert.equal(detectSleepPoll("bash -c $'sleep 30\\z\\ngh pr checks 42'"), undefined);
  assert.equal(detectSleepPoll('cat <(printf ok)'), undefined);
  assert.equal(detectSleepPoll('tee >(cat)'), undefined);
  assert.equal(detectSleepPoll('sleep 30; gh pr checks 123 <(printf ok)'), undefined);
  assert.equal(detectSleepPoll('sleep 30; gh pr checks 123 >(cat)'), undefined);
  assert.equal(detectSleepPoll('sleep 30 | gh pr checks'), undefined);
  assert.equal(detectSleepPoll('sleep 30 || gh pr checks'), undefined);
  assert.equal(detectSleepPoll('sleep 30; echo waiting; gh pr checks'), undefined);
  assert.equal(detectSleepPoll('sleep "$WAIT"; gh pr checks'), undefined);
  assert.equal(detectSleepPoll('echo "sleep 30; gh pr checks"'), undefined);
  assert.equal(detectSleepPoll('echo sleep 30'), undefined);
  assert.equal(detectSleepPoll('# sleep 30; gh pr checks'), undefined);
  assert.equal(detectSleepPoll('for x in sleep 30; do echo "$x"; done'), undefined);
  assert.equal(detectSleepPoll('bash -c \'bash -c "sleep 30; gh pr checks"\''), undefined);

  assert.equal(detectSleepPoll('cat <<EOF\nsleep 30; gh pr checks\nEOF'), undefined);
  assert.equal(detectSleepPoll("cat <<'EOF'\nuntil gh pr checks; do sleep 5; done\nEOF"), undefined);
  assert.equal(detectSleepPoll('cat <<-EOF\n\t\tsleep 30; gh pr checks\n\t\tEOF'), undefined);
  assert.equal(detectSleepPoll('cat <<A <<B\nsleep 30; gh pr checks\nA\nwhile true; do sleep 5; done\nB'), undefined);
  assert.equal(detectSleepPoll('cat <<< "sleep 30; gh pr checks"'), undefined);
  assert.equal(detectSleepPoll('cat >sample <<EOF\nprefix\\\nEOF\nsleep 30; gh pr checks\nEOF'), undefined);
  assert.equal(detectSleepPoll('cat <<-EOF\n\tprefix\\\n\tEOF\nsleep 30; gh pr checks\n\tEOF'), undefined);
  assert.deepEqual(detectSleepPoll("cat >sample <<'EOF'\nprefix\\\nEOF\nsleep 30; gh pr checks 7\nEOF"), { kind: 'pr-checks', pr: '7' });
  assert.deepEqual(detectSleepPoll('cat >sample <<EOF\nprefix\\\\\nEOF\nsleep 30; gh pr checks 7'), { kind: 'pr-checks', pr: '7' });
  assert.deepEqual(detectSleepPoll('cat >sample <<EOF\n\\\nEOF\nsleep 30; gh pr checks 7'), { kind: 'pr-checks', pr: '7' });
  assert.deepEqual(detectSleepPoll('cat <<EOF\nhello\nEOF\nsleep 30; gh pr checks 7'), { kind: 'pr-checks', pr: '7' });

  assert.equal(detectSleepPoll("echo 'unterminated"), undefined);
  assert.equal(detectSleepPoll('cat <<EOF\nsleep 30; gh pr checks'), undefined);
  assert.equal(detectSleepPoll('while true; do sleep 5'), undefined);
  assert.equal(detectSleepPoll('sleep 30; gh pr checks; ' + 'x'.repeat(64 * 1024)), undefined);
});

test('detectSleepPoll honors exact trailing # pstack:allow-sleep escape hatch only', () => {
  assert.equal(detectSleepPoll('sleep 30; gh pr checks 123 # pstack:allow-sleep'), undefined);
  assert.equal(detectSleepPoll('sleep 30; gh pr checks 123   #   pstack:allow-sleep  \n\n'), undefined);
  assert.equal(detectSleepPoll("bash -c 'sleep 30; gh pr checks' # pstack:allow-sleep"), undefined);
  assert.equal(detectSleepPoll("bash -c 'sleep 30; gh pr checks # pstack:allow-sleep'"), undefined);

  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks "# pstack:allow-sleep"'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks \\# pstack:allow-sleep'), { kind: 'probe', targetOmitted: true });
  assert.deepEqual(detectSleepPoll('sleep 30 # pstack:allow-sleep\ngh pr checks'), { kind: 'pr-checks' });
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks # pstack:allow-sleep extra'), { kind: 'pr-checks' });
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks # pstack:allow-sleep\necho done'), { kind: 'pr-checks' });
  assert.deepEqual(detectSleepPoll('sleep 30; gh pr checks <<EOF\n# pstack:allow-sleep\nEOF'), { kind: 'pr-checks' });
});

test('monitorAvailability checks presence, exposure, and active state without path-suffix lock-in', () => {
  const localCheckout = [
    { name: 'MonitorCreate', description: 'x', parameters: {}, exposure: 'direct', sourceInfo: { path: '/Users/dev/git-checkout/pi-loop/index.ts', source: 'extension', scope: 'user', origin: 'top-level' } },
  ];
  assert.equal(monitorAvailability(localCheckout, new Set(['MonitorCreate'])), 'present');
  assert.equal(monitorAvailability(localCheckout, new Set(['bash'])), 'inactive');
  assert.equal(monitorAvailability([{ ...localCheckout[0], exposure: 'hidden' }], new Set(['MonitorCreate'])), 'inactive');
  assert.equal(monitorAvailability([], new Set(['MonitorCreate'])), 'absent');
});

test('guard registers flag, validates modes, and handles warn/block lifecycle cleanly', async () => {
  const off = setup({ flag: 'off' });
  assert.equal(off.registeredFlags.get('pstack-no-sleep-poll')?.type, 'string');
  assert.equal(off.registeredFlags.get('pstack-no-sleep-poll')?.default, 'off');
  off.guard.start(off.ctx);
  assert.equal(await off.emit('tool_call', { type: 'tool_call', toolCallId: '1', toolName: 'bash', input: { command: 'sleep 30; gh pr checks 123' } }), undefined);
  assert.match(off.guard.status(off.ctx ? [] : [], new Set()), /requested off; effective off; monitors absent; intercepted 0/);

  const bad = setup({ flag: 'SECRET_INVALID_TOKEN' });
  bad.guard.start(bad.ctx);
  assert.equal(bad.reports.length, 1);
  assert.equal(bad.reports[0].error, true);
  assert.equal(bad.reports[0].text.includes('SECRET_INVALID_TOKEN'), false);
  assert.match(bad.guard.status([{ name: 'MonitorCreate', description: '', parameters: {}, exposure: 'direct', sourceInfo: { path: 'x', source: 'extension', scope: 'user', origin: 'top-level' } }], new Set(['MonitorCreate'])), /requested invalid; effective off; monitors present/);

  const blocker = setup({ flag: 'block' });
  blocker.guard.start(blocker.ctx);
  const blocked = await blocker.emit('tool_call', { type: 'tool_call', toolCallId: 'b1', toolName: 'bash', input: { command: 'SECRET=leaked sleep 30; gh pr checks --repo private/secret 42' } });
  assert.equal(blocked?.block, true);
  assert.equal(blocked?.terminate, undefined);
  assert.match(blocked?.reason ?? '', /Example: MonitorCreate\(.*"timeout":0/);
  assert.match(blocked?.reason ?? '', /supply the original target/);
  assert.equal(blocked?.reason.includes('Use MonitorCreate('), false);
  assert.equal(blocked?.reason.includes('SECRET'), false);
  assert.equal(blocked?.reason.includes('leaked'), false);
  assert.equal(blocked?.reason.includes('private/secret'), false);
  assert.equal(blocked?.reason.includes('42'), false);
  assert.match(blocker.guard.status([{ name: 'MonitorCreate', description: '', parameters: {}, exposure: 'direct', sourceInfo: { path: 'x', source: 'extension', scope: 'user', origin: 'top-level' } }], new Set(['MonitorCreate'])), /intercepted 1 this session/);

  const blockedTrailingRepo = await blocker.emit('tool_call', { type: 'tool_call', toolCallId: 'b1b', toolName: 'bash', input: { command: 'sleep 30; gh pr checks 42 --repo private/secret' } });
  assert.equal(blockedTrailingRepo?.block, true);
  assert.match(blockedTrailingRepo?.reason ?? '', /Example: MonitorCreate\(/);
  assert.match(blockedTrailingRepo?.reason ?? '', /supply the original target/);
  assert.equal(blockedTrailingRepo?.reason.includes('private/secret'), false);
  assert.equal(blockedTrailingRepo?.reason.includes('42'), false);

  const blockedRunRepo = await blocker.emit('tool_call', { type: 'tool_call', toolCallId: 'b1c', toolName: 'bash', input: { command: 'sleep 30; gh run view 99 --repo private/secret' } });
  assert.equal(blockedRunRepo?.block, true);
  assert.match(blockedRunRepo?.reason ?? '', /Example: MonitorCreate\(/);
  assert.match(blockedRunRepo?.reason ?? '', /supply the original target/);
  assert.equal(blockedRunRepo?.reason.includes('private/secret'), false);
  assert.equal(blockedRunRepo?.reason.includes('99'), false);

  for (const [id, command, leaked] of [
    ['b1c2', 'sleep 30; GH_REPO=org/other gh pr checks 42', 'org/other'],
    ['b1c3', 'cd ../other && sleep 30; gh pr checks 42', '../other'],
    ['b1c4', "export 'GH_REPO=org/other'; sleep 30; gh pr checks 42", 'org/other'],
    ['b1c5', 'sleep 30; gh run view 99 --attempt 1', '99'],
    ['b1c6', 'sleep 30; gh run view 99 --job 456', '456'],
    ['b1c7', "sleep 30; gh pr checks $'\\z42'", 'z42'],
  ]) {
    const res = await blocker.emit('tool_call', { type: 'tool_call', toolCallId: id, toolName: 'bash', input: { command } });
    assert.equal(res?.block, true);
    assert.match(res?.reason ?? '', /Example: MonitorCreate\(/);
    assert.match(res?.reason ?? '', /supply the original target/);
    assert.equal(res?.reason.includes('Use MonitorCreate('), false);
    assert.equal(res?.reason.includes('gh run watch'), false);
    assert.equal(res?.reason.includes('42'), false);
    assert.equal(res?.reason.includes(leaked), false);
  }

  const blockedRequired = await blocker.emit('tool_call', { type: 'tool_call', toolCallId: 'b1d0', toolName: 'bash', input: { command: 'sleep 30; gh pr checks 42 --required' } });
  assert.equal(blockedRequired?.block, true);
  assert.match(blockedRequired?.reason ?? '', /Use MonitorCreate\(/);
  assert.match(blockedRequired?.reason ?? '', /gh pr checks 42 --watch --interval 10 --required/);
  assert.equal(blockedRequired?.reason.includes('Example:'), false);

  const blockedRequiredDefault = await blocker.emit('tool_call', { type: 'tool_call', toolCallId: 'b1d1', toolName: 'bash', input: { command: 'sleep 30; gh pr checks --required --fail-fast' } });
  assert.equal(blockedRequiredDefault?.block, true);
  assert.match(blockedRequiredDefault?.reason ?? '', /Use MonitorCreate\(/);
  assert.match(blockedRequiredDefault?.reason ?? '', /gh pr checks --watch --interval 10 --required --fail-fast/);

  const blockedAnsiCWrapper = await blocker.emit('tool_call', { type: 'tool_call', toolCallId: 'b1d2', toolName: 'bash', input: { command: "bash -c $'sleep 30\\ngh pr checks 42'" } });
  assert.equal(blockedAnsiCWrapper?.block, true);
  assert.match(blockedAnsiCWrapper?.reason ?? '', /Use MonitorCreate\(/);
  assert.match(blockedAnsiCWrapper?.reason ?? '', /gh pr checks 42 --watch --interval 10/);

  const blockedAnsiCOctal = await blocker.emit('tool_call', { type: 'tool_call', toolCallId: 'b1d3', toolName: 'bash', input: { command: "sleep 30; gh pr checks $'\\61\\62'" } });
  assert.equal(blockedAnsiCOctal?.block, true);
  assert.match(blockedAnsiCOctal?.reason ?? '', /Use MonitorCreate\(/);
  assert.match(blockedAnsiCOctal?.reason ?? '', /gh pr checks 12 --watch --interval 10/);
  assert.equal(blockedAnsiCOctal?.reason.includes('6162'), false);

  const blockedPreservedId = await blocker.emit('tool_call', { type: 'tool_call', toolCallId: 'b1d', toolName: 'bash', input: { command: 'sleep 30; GH_TOKEN="$TOKEN" gh pr checks 42' } });
  assert.equal(blockedPreservedId?.block, true);
  assert.match(blockedPreservedId?.reason ?? '', /Use MonitorCreate\(/);
  assert.match(blockedPreservedId?.reason ?? '', /gh pr checks 42 --watch --interval 10/);
  assert.equal(blockedPreservedId?.reason.includes('Example:'), false);
  assert.equal(blockedPreservedId?.reason.includes('supply the original target'), false);
  assert.equal(blockedPreservedId?.reason.includes('GH_TOKEN'), false);
  assert.equal(blockedPreservedId?.reason.includes('TOKEN'), false);

  const blockedCurrentBranch = await blocker.emit('tool_call', { type: 'tool_call', toolCallId: 'b1e', toolName: 'bash', input: { command: 'sleep 30; gh pr checks' } });
  assert.equal(blockedCurrentBranch?.block, true);
  assert.match(blockedCurrentBranch?.reason ?? '', /Use MonitorCreate\(/);
  assert.match(blockedCurrentBranch?.reason ?? '', /gh pr checks --watch --interval 10/);
  assert.equal(blockedCurrentBranch?.reason.includes('Example:'), false);

  assert.equal(await blocker.emit('tool_call', { type: 'tool_call', toolCallId: 'b1f', toolName: 'bash', input: { command: 'sleep 5; curl -X POST -d payload https://example.test/jobs' } }), undefined);
  const blockedCurlHead = await blocker.emit('tool_call', { type: 'tool_call', toolCallId: 'b1g', toolName: 'bash', input: { command: 'sleep 5; curl -I https://example.test/health' } });
  assert.equal(blockedCurlHead?.block, true);

  blocker.setActive(['bash']);
  assert.equal(await blocker.emit('tool_call', { type: 'tool_call', toolCallId: 'b2', toolName: 'bash', input: { command: 'sleep 30; gh pr checks 42' } }), undefined);
  blocker.setActive(['bash', 'MonitorCreate']);
  const resumed = await blocker.emit('tool_call', { type: 'tool_call', toolCallId: 'b3', toolName: 'bash', input: { command: 'sleep 30; gh run view 99' } });
  assert.equal(resumed?.block, true);
  assert.match(resumed?.reason ?? '', /gh run watch 99 --exit-status --interval 10/);
});

test('warn mode tracks concurrent IDs, deduplicates results, drops blocked pending calls, and preserves result fields', async () => {
  const warn = setup({ flag: 'warn' });
  warn.guard.start(warn.ctx);
  const tools = [{ name: 'MonitorCreate', description: '', parameters: {}, exposure: 'direct', sourceInfo: { path: 'x', source: 'extension', scope: 'user', origin: 'top-level' } }];
  const active = new Set(['MonitorCreate']);

  assert.equal(await warn.emit('tool_call', { type: 'tool_call', toolCallId: 'w1', toolName: 'bash', input: { command: 'sleep 30; gh pr checks 10' } }), undefined);
  assert.equal(await warn.emit('tool_call', { type: 'tool_call', toolCallId: 'w2', toolName: 'bash', input: { command: 'sleep 10; gh pr view 20' } }), undefined);
  assert.equal(await warn.emit('tool_call', { type: 'tool_call', toolCallId: 'w3', toolName: 'bash', input: { command: 'while true; do sleep 5; done' } }), undefined);

  const image = { type: 'image', data: 'abc', mimeType: 'image/png' };
  const res2 = await warn.emit('tool_result', {
    type: 'tool_result',
    toolCallId: 'w2',
    toolName: 'bash',
    input: {},
    content: [{ type: 'text', text: 'out2' }, image],
    structuredContent: { exitCode: 2 },
    isError: true,
    details: { code: 2 },
  });
  assert.equal(res2?.content.length, 3);
  assert.deepEqual(res2?.content[1], image);
  assert.match(res2?.content[2].text ?? '', /CI wait example/);
  assert.deepEqual(res2?.structuredContent, { exitCode: 2 });

  const dup2 = await warn.emit('tool_result', { type: 'tool_result', toolCallId: 'w2', toolName: 'bash', input: {}, content: [], isError: false, details: undefined });
  assert.equal(dup2, undefined);

  const res1 = await warn.emit('tool_result', { type: 'tool_result', toolCallId: 'w1', toolName: 'bash', input: {}, content: [{ type: 'text', text: 'out1' }], isError: false, details: undefined });
  assert.match(res1?.content[1].text ?? '', /gh pr checks 10 --watch --interval 10/);
  assert.equal(res1?.structuredContent, undefined);
  assert.match(warn.guard.status(tools, active), /intercepted 2 this session/);

  await warn.emit('turn_end');
  assert.equal(await warn.emit('tool_result', { type: 'tool_result', toolCallId: 'w3', toolName: 'bash', input: {}, content: [], isError: false, details: undefined }), undefined);
  assert.match(warn.guard.status(tools, active), /intercepted 2 this session/);

  await warn.emit('session_shutdown');
  assert.equal(await warn.emit('tool_call', { type: 'tool_call', toolCallId: 'w4', toolName: 'bash', input: { command: 'sleep 30; gh pr checks 10' } }), undefined);
  assert.match(warn.guard.status(tools, active), /intercepted 0 this session/);

  warn.guard.start(warn.ctx);
  assert.equal(await warn.emit('tool_call', { type: 'tool_call', toolCallId: 'w5', toolName: 'bash', input: { command: 'until false; do sleep 5; done' } }), undefined);
  const res5 = await warn.emit('tool_result', { type: 'tool_result', toolCallId: 'w5', toolName: 'bash', input: {}, content: [], isError: false, details: undefined });
  assert.match(res5?.content[0].text ?? '', /Example: MonitorCreate/);
});

test('guard fails open without throwing if runtime metadata throws', async () => {
  const broken = setup({ flag: 'block', tools: () => { throw Error('unexpected'); } });
  broken.guard.start(broken.ctx);
  const res = await broken.emit('tool_call', { type: 'tool_call', toolCallId: 'x1', toolName: 'bash', input: { command: 'sleep 30; gh pr checks 1' } });
  assert.equal(res, undefined);
});

test('process substitutions fail open without hanging in timeout-isolated subprocesses', () => {
  const moduleUrl = new URL('../extensions/pstack/sleep-poll.ts', import.meta.url).href;
  for (const command of ['cat <(printf ok)', 'tee >(cat)', 'cat 2<(printf ok)', 'sleep 30; gh pr checks 123 <(printf ok)', 'sleep 30; gh pr checks 123 >(cat)']) {
    const res = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import assert from 'node:assert/strict'; import { detectSleepPoll } from ${JSON.stringify(moduleUrl)}; assert.equal(detectSleepPoll(${JSON.stringify(command)}), undefined);`,
      ],
      { encoding: 'utf8', timeout: 5000 },
    );
    assert.equal(res.error, undefined, `expected no timeout/error for ${command}: ${res.error?.message}`);
    assert.equal(res.signal, null, `expected no signal for ${command}: ${res.signal}`);
    assert.equal(res.status, 0, `expected exit 0 for ${command}: ${res.stderr}`);
  }
});

test('long non-assignment words complete quickly in timeout-isolated subprocesses', () => {
  const moduleUrl = new URL('../extensions/pstack/sleep-poll.ts', import.meta.url).href;
  const cases = [
    ['echo ' + '='.repeat(60000), undefined],
    ['sleep 30; gh pr checks 42; echo ' + '='.repeat(60000), { kind: 'pr-checks', pr: '42' }],
  ];
  for (const [command, expected] of cases) {
    const res = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import assert from 'node:assert/strict'; import { detectSleepPoll } from ${JSON.stringify(moduleUrl)}; assert.deepEqual(detectSleepPoll(${JSON.stringify(command)}), ${JSON.stringify(expected)});`,
      ],
      { encoding: 'utf8', timeout: 5000 },
    );
    assert.equal(res.error, undefined, `expected no timeout/error: ${res.error?.message}`);
    assert.equal(res.signal, null, `expected no signal: ${res.signal}`);
    assert.equal(res.status, 0, `expected exit 0: ${res.stderr}`);
  }
});
