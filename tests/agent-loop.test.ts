import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AgentService } from '../electron/agent-service.ts';
import { registerAgentIpc } from '../electron/agent-ipc.ts';
import { registerHistoryIpc } from '../electron/history-ipc.ts';
import { readGitState, resolveProject } from '../electron/agent-project.ts';
import { ClaudeCode, claudeEnvironment, directorArgs, executorArgs, parseClaudeResult } from '../electron/claude-code.ts';
import { CodexCliProvider } from '../electron/providers/codex-cli.ts';
import { LoopHistoryStore } from '../electron/history-store.ts';
import { agentHistory, validateHistory } from '../src/domain/loop-history.ts';
import { needsApproval, parseDecision, validCommand } from '../src/domain/agent-loop.ts';
import type { AgentRun, DirectorKind, AgentSettings } from '../src/domain/agent-loop.ts';
import { readPreferences } from '../src/ui/agent-preferences.ts';
import type { AgentStartInput } from '../src/application/agent-ipc.ts';
import { ProviderError } from '../src/providers/provider-error.ts';

const fixture = fileURLToPath(new URL('./fixtures/agent-cli.mjs', import.meta.url));
const roots: string[] = [];
after(async () => { for (const root of roots) await rm(root, { recursive: true, force: true, maxRetries: 5 }); });

const go = (nextInstruction: string, reason = `이유: ${nextInstruction}`) => ({ decision: { decision: 'continue', reason, nextInstruction } });
const done = { decision: { decision: 'done', reason: '기준 충족', nextInstruction: '' } };
const askUser = { decision: { decision: 'ask_user', reason: '어느 쪽인가요?', nextInstruction: '' } };
interface Call { kind: string; role: string; args: string[]; input: string; cwd: string; env: string[]; schema?: string }
interface Script { director?: object[]; executor?: object[]; auth?: object; loginHang?: boolean; help?: string; codexLogin?: string; calls?: Call[]; pids?: number[] }

const base: AgentSettings = { directorModel: '', directorEffort: 'low', executorModel: '', executorEffort: 'low', minutes: 20 };

async function setup(script: Script, options: { git?: boolean; timeoutMs?: number } = {}) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'agent-test-'))); roots.push(root);
  const project = path.join(root, 'project'); await mkdir(project);
  if (options.git !== false) execFileSync('git', ['init', '-q', project]);
  const file = path.join(root, 'state.json'); await writeFile(file, JSON.stringify(script));
  const environment = { ...process.env, ANTHROPIC_API_KEY: 'secret', OPENAI_API_KEY: 'secret', CODEX_API_KEY: 'secret', ANTHROPIC_AUTH_TOKEN: 'secret',
    ANTHROPIC_BASE_URL: 'https://example.invalid', NODE_OPTIONS: '' };
  const command = (kind: string) => async () => ({ file: process.execPath, prefix: [fixture, kind, file] });
  const timeoutMs = options.timeoutMs ?? 20_000;
  const store = new LoopHistoryStore(root, { isAvailable: async () => true,
    encrypt: async (value) => Buffer.from(value, 'utf8').map((byte) => byte ^ 0x5a) as Buffer,
    decrypt: async (value) => Buffer.from(value.map((byte) => byte ^ 0x5a)).toString('utf8') });
  const statuses: string[] = [];
  const service = new AgentService({ retryDelayMs: 0, onStatus: (status) => { statuses.push(status); throw new Error('ignored'); }, selectFolder: async () => project,
    claude: new ClaudeCode({ discover: command('claude'), environment, directorTimeoutMs: timeoutMs, executorTimeoutMs: timeoutMs }),
    codex: new CodexCliProvider(true, { discover: command('codex'), environment, timeoutMs }),
    save: async (run) => { await store.save(agentHistory(run)); } });
  const state = async (): Promise<Script> => JSON.parse(await readFile(file, 'utf8'));
  const run = async (): Promise<AgentRun> => { const reply = await service.getAgentState(); assert.ok(reply.ok && reply.value.run); return reply.value.run; };
  const until = async (check: (run: AgentRun) => boolean) => {
    for (let n = 0; n < 600; n++) { const current = await run(); if (check(current)) return current; await new Promise((resolve) => setTimeout(resolve, 25)); }
    throw new Error(`Run did not settle: ${JSON.stringify(await run())}`);
  };
  const settled = () => until((run) => run.status === 'waiting_user' || (run.status !== 'running' && run.historySave !== 'saving'));
  const input = async (overrides: Partial<AgentStartInput> = {}): Promise<AgentStartInput> => {
    const selected = await service.selectAgentProject(); assert.ok(selected.ok && selected.value);
    return { projectId: selected.value.id, director: 'claude', settings: base, goal: '목표', criteria: '기준', maxRounds: 5, commands: [], acceptWarnings: false, ...overrides };
  };
  const start = async (overrides: Partial<AgentStartInput> = {}) => {
    const reply = await service.startAgent(await input(overrides)); assert.ok(reply.ok, JSON.stringify(reply)); return settled();
  };
  return { statuses, root, project, service, store, state, run, until, settled, input, start };
}
async function gone(pid: number): Promise<boolean> {
  for (let n = 0; n < 80; n++) {
    try { process.kill(pid, 0); if ((await readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '')).includes(') Z')) return true; } catch { return true; }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return false;
}

for (const director of ['claude', 'codex'] as DirectorKind[]) test(`Agent completes after two rounds, each in a cleared session (${director} director)`, async () => {
  const t = await setup({ director: [go('첫 작업'), go('둘째 작업'), done], executor: [{ report: '보고 1', write: 'a.txt' }, { report: '보고 2' }] });
  const run = await t.start({ director });
  assert.equal(run.status, 'completed'); assert.equal(run.historySave, 'saved');
  // Three director calls and two executor calls. The fake Claude reports 150 in / 10 out, the fake Codex 1 / 1.
  assert.deepEqual(run.usage, director === 'claude' ? { input: 750, output: 50 } : { input: 303, output: 23 });
  assert.deepEqual(t.statuses, ['running', 'completed']);
  assert.deepEqual(run.rounds.map(({ instruction, report, review }) => [instruction, report, review?.decision]), [['첫 작업', '보고 1', 'continue'], ['둘째 작업', '보고 2', 'done']]);
  const calls = (await t.state()).calls!;
  assert.deepEqual(calls.map((call) => call.role), ['director', 'executor', 'director', 'executor', 'director']);
  const [first, second] = calls.filter((call) => call.role === 'executor');
  assert.equal(first!.cwd, t.project); assert.equal(second!.cwd, t.project);
  const sessionOf = (call: Call) => call.args[call.args.indexOf('--session-id') + 1];
  assert.notEqual(sessionOf(first!), sessionOf(second!));
  for (const call of [first!, second!]) { assert.ok(!call.args.includes('--resume')); assert.ok(call.args.includes('--no-session-persistence')); }
  assert.doesNotMatch(first!.input, /이전 작업 요약/); assert.match(second!.input, /^둘째 작업[\s\S]*이전 작업 요약[\s\S]*첫 작업[\s\S]*보고 1/);
  for (const call of calls) {
    assert.deepEqual(call.env.filter((name) => /API_KEY|AUTH_TOKEN|BASE_URL|NODE_OPTIONS/.test(name)), []);
    assert.doesNotMatch(call.args.join(' '), /dangerously|bypassPermissions|acceptEdits|danger-full-access|workspace-write/);
    assert.ok(!call.args.join(' ').includes('첫 작업'), 'Prompts travel through stdin only.');
    if (call.role === 'director') { assert.notEqual(call.cwd, t.project); assert.equal(call.kind, director); }
  }
  const review = JSON.parse(calls[2]!.input.slice(calls[2]!.input.lastIndexOf('{"goal"')));
  assert.equal(review.untrusted.report, '보고 1'); assert.match(review.untrusted.changedFiles, /a\.txt/);
  if (director === 'codex') { assert.deepEqual(JSON.parse(calls[0]!.schema!).required, ['decision', 'reason', 'nextInstruction']); assert.ok(calls[0]!.args.includes('read-only')); }
  const saved = await t.store.get(run.id);
  assert.ok(saved.executionMode === 'agent'); assert.equal(saved.agent.rounds.length, 2);
  assert.deepEqual((await t.store.list()).items.map(({ executionMode, status, stepCount }) => [executionMode, status, stepCount]), [['agent', 'completed', 2]]);
  const [name] = await readdir(path.join(t.root, 'loop-history'));
  assert.ok(!(await readFile(path.join(t.root, 'loop-history', name!), 'utf8')).includes('첫 작업'), 'Encrypted at rest.');
});
test('Agent stops at the maximum after a final review', async () => {
  const t = await setup({ director: [go('일'), go('이'), go('삼')], executor: [{}, {}, {}] });
  const run = await t.start({ maxRounds: 2 });
  assert.equal(run.status, 'max_reached'); assert.equal(run.rounds.length, 2);
  assert.equal((await t.state()).calls!.filter((call) => call.role === 'executor').length, 2); assert.equal(run.historySave, 'saved');
});
for (const role of ['director', 'executor'] as const) {
  test(`User stop kills the whole ${role} process tree`, async () => {
    const t = await setup({ director: role === 'director' ? [{ hang: true }] : [go('작업')], executor: [{ hang: true }] });
    assert.ok((await t.service.startAgent(await t.input())).ok);
    await t.until((run) => run.phase === (role === 'director' ? 'directing' : 'executing'));
    let pids: number[] | undefined;
    for (let n = 0; n < 400 && !pids; n++) { pids = await t.state().then((state) => state.pids, () => undefined); if (!pids) await new Promise((resolve) => setTimeout(resolve, 25)); }
    assert.deepEqual(await t.service.startAgent(await t.input().catch(() => ({}) as AgentStartInput)), { ok: false, code: 'busy' });
    assert.deepEqual(await t.service.stopAgent((await t.run()).id), { ok: true, value: null });
    const run = await t.run(); assert.equal(run.status, 'cancelled'); assert.equal(run.historySave, 'saved');
    for (const pid of pids!) assert.equal(await gone(pid), true);
  });
  test(`Timeout stops the ${role}`, async () => {
    const t = await setup({ director: role === 'director' ? [{ hang: true }] : [go('작업')], executor: [{ hang: true }] }, { timeoutMs: 1_500 });
    const run = await t.start(); assert.equal(run.status, 'failed'); assert.equal(run.failure, 'timeout');
  });
}
for (const [name, decision] of Object.entries({ prose: '완료했습니다', fenced: '```json\n{}\n```', extra: { ...done.decision, note: 1 }, verdict: { ...done.decision, decision: 'yes' },
  empty: { decision: 'continue', reason: '이유', nextInstruction: ' ' }, missing: { decision: 'done', reason: '이유' } })) {
  test(`Invalid decision JSON never executes: ${name}`, async () => {
    const t = await setup({ director: [{ decision }] });
    const run = await t.start({ director: name === 'prose' || name === 'fenced' ? 'codex' : 'claude' });
    assert.equal(run.failure, 'invalid_json'); assert.equal(run.rounds.length, 0);
  });
}
test('Done before any execution is not accepted', async () => {
  const t = await setup({ director: [done] }); assert.equal((await t.start()).failure, 'invalid_json');
});
for (const [name, step, failure] of [
  ['broken output', { raw: '{"type":"resu' }, 'invalid_json'], ['other session', { session: 'another' }, 'invalid_json'],
  ['error exit', { raw: 'private diagnostic', code: 1 }, 'executor_error'],
  ['usage limit', { result: { is_error: true, api_error_status: 429, result: "You've hit your session limit" }, code: 1 }, 'usage_limit'],
  ['login', { result: { is_error: true, result: 'Not logged in · Please run /login' }, code: 1 }, 'login_required'],
] as const) test(`Executor failure stops the loop: ${name}`, async () => {
  // A temporary failure gets one more attempt; a limit or a lost sign-in stops at once.
  const temporary = failure === 'invalid_json' || failure === 'executor_error';
  const t = await setup({ director: [go('작업'), done], executor: [step, step] });
  const run = await t.start(); assert.equal(run.status, 'failed'); assert.equal(run.failure, failure); assert.equal(run.retries, temporary ? 1 : 0);
  assert.equal((await t.state()).calls!.length, temporary ? 3 : 2); assert.doesNotMatch(JSON.stringify(run), /private diagnostic/); assert.equal(run.historySave, 'saved');
});
test('A temporary failure is retried once and the run continues', async () => {
  const t = await setup({ director: [{ decision: '완료했습니다' }, go('작업'), done], executor: [{ raw: 'private diagnostic', code: 1 }, { report: '다시 해서 끝냄' }] });
  const run = await t.start(); assert.equal(run.status, 'completed'); assert.equal(run.retries, 2); assert.equal(run.rounds.length, 1); assert.equal(run.rounds[0]!.report, '다시 해서 끝냄');
  const [first, second] = (await t.state()).calls!.filter((call) => call.role === 'executor');
  assert.doesNotMatch(first!.input, /직전 시도가 오류/); assert.match(second!.input, /^작업[\s\S]*직전 시도가 오류/);
});
test('Only a verified subscription login may start a model', async () => {
  for (const auth of [{ loggedIn: false }, { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' }, { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'bedrock' },
    { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' }]) {
    const t = await setup({ auth, director: [go('작업')] }); assert.deepEqual(await t.service.startAgent(await t.input()), { ok: false, code: 'account' }); assert.equal((await t.state()).calls, undefined);
  }
  const codex = await setup({ codexLogin: 'Logged in using an API key', director: [go('작업'), done] });
  assert.deepEqual(await codex.service.startAgent(await codex.input({ director: 'codex' })), { ok: false, code: 'account' }); assert.equal((await codex.state()).calls, undefined);
  assert.equal((await codex.start()).status, 'completed', 'The ChatGPT sign-in is not needed when Claude directs.');
  const old = await setup({ help: '--print' }); assert.deepEqual(await old.service.startAgent(await old.input()), { ok: false, code: 'account' });
});
test('The same unresolved failure twice in a row stops the loop', async () => {
  const reason = await setup({ director: [go('일'), go('이', '테스트 실패'), go('삼', ' 테스트  실패 ')], executor: [{}, {}, {}] });
  const run = await reason.start(); assert.equal(run.failure, 'repeated_failure'); assert.equal(run.rounds.length, 2);
  const instruction = await setup({ director: [go('일'), go('이', 'A'), go('이', 'B')], executor: [{}, {}, {}] });
  assert.equal((await instruction.start()).failure, 'repeated_failure');
  const once = await setup({ director: [go('일'), go('일', 'A'), done], executor: [{}, {}] });
  assert.equal((await once.start()).status, 'completed', 'One retry of the same instruction is allowed.');
});
test('A permission denial asks the user, an answer continues in a new session, and the same denial twice fails', async () => {
  const t = await setup({ director: [go('일'), go('이'), go('삼')], executor: [{ denied: ['npm test'] }, {}, {}] });
  const run = await t.start({ maxRounds: 2 });
  assert.equal(run.status, 'waiting_user'); assert.equal(run.questions[0]!.source, 'denied'); assert.match(run.questions[0]!.reason, /Bash\(npm test\)/);
  assert.deepEqual(await t.service.answerAgent({ runId: run.id, answer: '허용', commands: ['npm test && rm -rf .'] }), { ok: false, code: 'invalid' });
  assert.ok((await t.service.answerAgent({ runId: run.id, answer: '허용합니다', commands: ['npm test'] })).ok);
  const ended = await t.settled(); assert.equal(ended.status, 'max_reached');
  const calls = (await t.state()).calls!; const [before, resumed] = calls.filter((call) => call.role === 'executor');
  assert.ok(!before!.args.join(' ').includes('Bash')); assert.match(resumed!.args[resumed!.args.indexOf('--allowedTools') + 1]!, /Bash\(npm test\)/); assert.match(resumed!.input, /허용합니다/);
  assert.match(calls[2]!.input, /허용합니다/);
  const again = await setup({ director: [go('일'), go('이')], executor: [{ denied: ['rm a'] }, { denied: ['rm a'] }] });
  const waiting = await again.start(); await again.service.answerAgent({ runId: waiting.id, answer: '다른 방법으로', commands: [] });
  assert.equal((await again.settled()).failure, 'repeated_failure');
});
test('The hand-over stays small however long the reports are', async () => {
  const t = await setup({ director: [go('일'), go('이'), go('삼'), done], executor: [{ report: 'a'.repeat(40_000) }, { report: `처음${'b'.repeat(20_000)}마지막` }, {}] });
  assert.equal((await t.start()).status, 'completed');
  const third = (await t.state()).calls!.filter((call) => call.role === 'executor')[2]!;
  assert.ok(third.input.length < 5_000); assert.match(third.input, /^삼[\s\S]*처음b+ …\[중간 생략\]… b+마지막/);
});
test('Selected models and effort reach each CLI and the record', async () => {
  for (const [director, model] of [['claude', 'haiku'], ['codex', 'gpt-6-luna']] as const) {
    const t = await setup({ director: [go('일'), done], executor: [{}] });
    const run = await t.start({ director, settings: { directorModel: model, directorEffort: 'low', executorModel: 'opus', executorEffort: 'high', minutes: 40 } }); assert.equal(run.status, 'completed'); assert.equal(run.historySave, 'saved');
    for (const { role, args, kind } of (await t.state()).calls!) {
      assert.equal(args[args.indexOf('--model') + 1], role === 'director' ? model : 'opus');
      if (kind === 'codex') assert.ok(args.includes('model_reasoning_effort="low"')); else assert.equal(args[args.indexOf('--effort') + 1], role === 'director' ? 'low' : 'high');
    }
  }
  const missing = await setup({ director: [go('일')], executor: [{ result: { is_error: true, api_error_status: 404, result: "There's an issue with the selected model" }, code: 1 }] });
  assert.equal((await missing.start()).failure, 'model_unavailable');
});
test('Accounts report the subscription state and sign in through the official CLI only', async () => {
  const t = await setup({ auth: { loggedIn: false }, codexLogin: 'Not logged in' });
  assert.deepEqual(await t.service.getAgentAccounts(), { ok: true, value: { codex: 'login_required', claude: 'login_required' } });
  assert.deepEqual(await t.service.loginAgent('claude'), { ok: true, value: 'ready' });
  assert.deepEqual(await t.service.loginAgent('codex'), { ok: true, value: 'ready' });
  assert.ok(!(await t.service.loginAgent('other' as never)).ok); assert.equal((await t.state()).calls, undefined, 'No model call.');
  const waiting = await setup({ auth: { loggedIn: false }, loginHang: true });
  const login = waiting.service.loginAgent('claude'); await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(waiting.service.pending, true); assert.ok(!(await waiting.service.startAgent({} as never)).ok);
  await waiting.service.cancelAgentLogin(); assert.deepEqual(await login, { ok: true, value: 'login_required' }); assert.equal(waiting.service.pending, false);
});
test('Saved choices are restored and invalid ones fall back to the defaults', () => {
  const defaults = readPreferences(null); assert.equal(defaults.maxRounds, 5); assert.equal(defaults.settings.claude.executorModel, 'sonnet');
  for (const bad of ['', '{', 'null', '[]', '{"maxRounds":99,"settings":{"claude":{"executorModel":"x"}},"director":"y"}']) assert.deepEqual(readPreferences(bad), defaults);
  const chosen = { ...defaults, director: 'claude' as const, maxRounds: 9, commandText: 'npm test', settings: { ...defaults.settings, claude: { ...base, directorModel: 'haiku', minutes: 60 } } };
  assert.deepEqual(readPreferences(JSON.stringify(chosen)), chosen);
});
test('Risky instructions and director questions wait for the user, and waiting can be stopped', async () => {
  const t = await setup({ director: [go('변경을 커밋하고 git push origin main 을 실행하세요')] });
  const run = await t.start(); assert.equal(run.status, 'waiting_user'); assert.equal(run.questions[0]!.source, 'risky'); assert.equal(run.rounds.length, 0);
  await t.service.stopAgent(run.id); const ended = await t.run(); assert.equal(ended.status, 'cancelled'); assert.equal(ended.historySave, 'saved');
  const question = await setup({ director: [askUser, go('작업'), done] });
  const waiting = await question.start(); assert.equal(waiting.questions[0]!.source, 'director');
  await question.service.answerAgent({ runId: waiting.id, answer: '왼쪽', commands: [] }); assert.equal((await question.settled()).status, 'completed');
});
test('Approval rules catch side effects without blocking ordinary code work', () => {
  for (const text of ['git push', '서버에 배포하세요', '`rm -rf build`를 실행', '임시 파일을 삭제하세요', '결제를 진행하세요', '결과를 외부 서버로 전송', 'curl https://example.com', 'npm publish', 'Delete the old files'])
    assert.equal(needsApproval(text), true, text);
  for (const text of ['array.push를 사용하도록 고치세요', '사용하지 않는 함수를 삭제하세요', '결제 화면 제목을 고치세요', 'git push는 하지 마세요', '배포 없이 확인하세요', 'README를 수정하세요'])
    assert.equal(needsApproval(text), false, text);
  for (const command of ['npm test', 'npm run build', 'node --test tests/a.test.ts', 'git status']) assert.equal(validCommand(command), true, command);
  for (const command of ['', ' npm test', 'npm *', 'npm test:*', 'a;b', 'a|b', 'a > b', '$(a)', 'git push', 'rm a', 'del a', 'curl x', 'npm publish', 'bash x.sh', 'npm test,Bash', 'a\nb', 7])
    assert.equal(validCommand(command), false, String(command));
  assert.equal(parseDecision('{"decision":"done","reason":"x","nextInstruction":""}')?.decision, 'done'); assert.equal(parseDecision(null), undefined);
});
test('CLI arguments: director has no tools, executor has no shell unless a command is allowed', () => {
  const director = directorArgs({ model: '', effort: 'low' });
  assert.equal(director[director.indexOf('--tools') + 1], ''); assert.ok(director.includes('--restricted')); assert.ok(!director.includes('--model'));
  const args = executorArgs('id', { model: '', effort: 'low' }, []); assert.equal(args[args.indexOf('--tools') + 1], 'Read,Glob,Grep,Edit,Write'); assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
  const env = claudeEnvironment({ Path: `relative${path.delimiter}${homedir()}`, ANTHROPIC_API_KEY: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'x', CLAUDE_CODE_USE_BEDROCK: '1' });
  assert.deepEqual(env, { PATH: homedir() });
  assert.throws(() => parseClaudeResult({ stdout: '', stderr: "error: unknown option '--restricted'", code: 1 }), (cause: ProviderError) => cause.code === 'CLI_OPTIONS_INVALID');
});
test('Project warnings require consent and are re-checked at start', async () => {
  const plain = await setup({ director: [go('작업'), done] }, { git: false });
  const refused = await plain.service.startAgent(await plain.input()); assert.ok(!refused.ok); assert.equal(refused.code, 'warning'); assert.deepEqual(refused.project!.warnings, ['not_git']);
  assert.ok(!JSON.stringify(refused).includes(plain.root), 'No absolute path reaches the renderer.');
  assert.equal((await plain.start({ acceptWarnings: true })).status, 'completed');
  const git = await setup({ director: [go('작업'), done] }); const input = await git.input();
  await writeFile(path.join(git.project, 'new.txt'), 'x');
  const dirty = await git.service.startAgent(input); assert.ok(!dirty.ok); assert.deepEqual(dirty.project!.warnings, ['dirty']); assert.equal(dirty.project!.changedFiles, 1);
  assert.deepEqual((await readGitState(git.project)).status, '?? new.txt');
  assert.equal(await resolveProject(homedir()), undefined); assert.equal(await resolveProject(path.parse(homedir()).root), undefined); assert.equal(await resolveProject('relative'), undefined);
});
test('Start input is validated, and a closed service launches nothing', async () => {
  const t = await setup({}); const input = await t.input();
  for (const change of [{ maxRounds: 0 }, { maxRounds: 11 }, { maxRounds: 1.5 }, { goal: ' ' }, { criteria: '' }, { projectId: '/etc' }, { director: 'other' }, { settings: { ...base, directorModel: '--danger' } }, { settings: { ...base, directorModel: 'gpt-6-luna' } }, { settings: { ...base, minutes: 999 } }, { settings: { ...base, extra: 1 } as never }, { settings: {} as never }, { commands: ['rm a'] }, { extra: 1 }])
    assert.deepEqual(await t.service.startAgent({ ...input, ...change } as AgentStartInput), { ok: false, code: 'invalid' });
  const off = await setup({}); await off.service.close();
  assert.deepEqual(await off.service.getAgentState(), { ok: true, value: {} });
  assert.deepEqual(await off.service.selectAgentProject(), { ok: false, code: 'closed' }); assert.deepEqual(await off.service.startAgent(input), { ok: false, code: 'closed' });
});
test('Closing the app stops a running agent and keeps its record', async () => {
  const t = await setup({ director: [go('작업')], executor: [{ hang: true }] });
  await t.service.startAgent(await t.input()); await t.until((run) => run.phase === 'executing'); assert.equal(t.service.pending, true);
  await t.service.close(); assert.equal(t.service.pending, false); assert.equal((await t.run()).status, 'cancelled'); assert.equal((await t.store.list()).items.length, 1);
});
test('Agent IPC accepts only the exact main frame, and renderers cannot forge agent records', async () => {
  const t = await setup({ director: [go('작업'), done] }); const run = await t.start();
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>();
  const ipc = { handle: (name: string, handler: never) => { handlers.set(name, handler); }, removeHandler: (name: string) => { handlers.delete(name); } };
  const mainFrame = { url: 'file:///app' }; const contents = { isDestroyed: () => false, mainFrame };
  const removeAgent = registerAgentIpc(ipc, contents as never, 'file:///app', t.service);
  const removeHistory = registerHistoryIpc(ipc, contents as never, 'file:///app', t.store);
  const trusted = { sender: contents, senderFrame: mainFrame };
  const names = [...handlers.keys()].filter((name) => name.includes(':agent:')); assert.equal(names.length, 9);
  for (const name of names) {
    for (const event of [{ sender: {}, senderFrame: mainFrame }, { sender: contents, senderFrame: { url: 'file:///app' } }])
      assert.deepEqual(await handlers.get(name)!(event), { ok: false, code: 'forbidden' });
    assert.deepEqual(await handlers.get(name)!(trusted, 1, 2), { ok: false, code: 'invalid' });
  }
  assert.ok((await handlers.get('seohokim-loop:agent:state')!(trusted) as { ok: boolean }).ok);
  assert.deepEqual(await handlers.get('seohokim-loop:history:save')!(trusted, agentHistory(run)), { ok: false, code: 'invalid' });
  removeAgent(); removeHistory(); assert.equal(handlers.size, 0);
});
test('Agent records reject unknown fields and inconsistent outcomes', async () => {
  const t = await setup({ director: [go('작업'), done] }); const record = agentHistory(await t.start());
  assert.ok(record.executionMode === 'agent'); assert.deepEqual(validateHistory(structuredClone(record)), record);
  for (const broken of [{ ...record, extra: 1 }, { ...record, status: 'failed' }, { ...record, schemaVersion: 1 }, { ...record, agent: { ...record.agent, maxRounds: 11 } },
    { ...record, agent: { ...record.agent, rounds: [{ ...record.agent.rounds[0], index: 2 }] } }]) assert.throws(() => validateHistory(broken));
});
