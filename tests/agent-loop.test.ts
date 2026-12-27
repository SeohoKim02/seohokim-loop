import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AgentService } from '../electron/agent-service.ts';
import { registerAgentIpc } from '../electron/agent-ipc.ts';
import { registerHistoryIpc } from '../electron/history-ipc.ts';
import { describeRemoval, insideFolder, surveyFolder } from '../electron/agent-survey.ts';
import { createWorkFolder, listWork, readGitState, resolveProject } from '../electron/agent-project.ts';
import { ClaudeCode, claudeEnvironment, directorArgs, executorArgs, limitProbeArgs, parseClaudeResult } from '../electron/claude-code.ts';
import { parseCodexWork } from '../electron/codex-events.ts';
import { CodexCliProvider, codexWorkArgs } from '../electron/providers/codex-cli.ts';
import { codexLimitsAnswered, codexLimitsRequest, limitFromCodex, limitFromEvents, resetTime, UsageLimitError } from '../electron/usage-limit.ts';
import type { AgentTiming } from '../electron/agent-loop.ts';
import { LoopHistoryStore } from '../electron/history-store.ts';
import { agentHistory, validateHistory } from '../src/domain/loop-history.ts';
import { decisionSchema, needsApproval, parseDecision, parseSettings, taskTimeoutMs, validCommand } from '../src/domain/agent-loop.ts';
import { runCliProcess } from '../electron/codex-process.ts';
import type { AgentRun, DirectorKind, AgentSettings, Worker } from '../src/domain/agent-loop.ts';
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
const limit = { result: { is_error: true, api_error_status: 429, result: "You've hit your session limit" }, code: 1 };
interface Script { director?: object[]; executor?: object[]; auth?: object; loginHang?: boolean; help?: string; codexLogin?: string; calls?: Call[]; pids?: number[]; windows?: object | string; codexWindows?: object; codexWindowsLinger?: boolean }

const worker = (change: Partial<Worker> = {}): Worker => ({ kind: 'claude', model: '', effort: 'low', permission: 'edit', ...change });
const base: AgentSettings = { directorModel: '', directorEffort: 'low', workers: [worker()], minutes: 20, limitRetry: 10 };
const team = (...workers: Worker[]): AgentSettings => ({ ...base, workers });

async function setup(script: Script, options: { git?: boolean; timeoutMs?: number; timing?: Partial<AgentTiming> } = {}) {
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
  const statuses: string[] = []; const opened: string[] = []; const trashed: string[] = []; const workRoot = path.join(root, 'documents', 'SeohoKim Loop');
  const service = new AgentService({ timing: { retryDelayMs: 0, minuteMs: 6, limitMarginMs: 0, tickMs: 10, ...options.timing }, onStatus: (status) => { statuses.push(status); throw new Error('ignored'); }, selectFolder: async () => project,
    trash: async (target) => { await rename(target, path.join(root, `trashed-${trashed.push(target)}`)); },
    workRoot: () => workRoot, openFolder: async (directory) => { opened.push(directory); },
    claude: new ClaudeCode({ discover: command('claude'), environment, directorTimeoutMs: timeoutMs, executorTimeoutMs: timeoutMs }),
    codex: new CodexCliProvider(true, { discover: command('codex'), environment, timeoutMs, workTimeoutMs: timeoutMs }),
    save: async (run) => { await store.save(agentHistory(run)); } });
  const state = async (): Promise<Script> => JSON.parse(await readFile(file, 'utf8'));
  const run = async (): Promise<AgentRun> => { const reply = await service.getAgentState(); assert.ok(reply.ok && reply.value.run); return reply.value.run; };
  const until = async (check: (run: AgentRun) => boolean) => {
    for (let n = 0; n < 600; n++) { const current = await run(); if (check(current)) return current; await new Promise((resolve) => setTimeout(resolve, 25)); }
    throw new Error(`Run did not settle: ${JSON.stringify(await run())}`);
  };
  const settled = () => until((run) => run.status === 'waiting_user' || (run.status !== 'running' && run.status !== 'waiting_limit' && run.historySave !== 'saving'));
  const input = async (overrides: Partial<AgentStartInput> = {}): Promise<AgentStartInput> => {
    const selected = await service.selectAgentProject(); assert.ok(selected.ok && selected.value);
    return { projectId: selected.value.id, director: 'claude', settings: base, language: 'ko', goal: '목표', criteria: '기준', maxRounds: 5, commands: [], acceptWarnings: false, ...overrides };
  };
  const start = async (overrides: Partial<AgentStartInput> = {}) => {
    const reply = await service.startAgent(await input(overrides)); assert.ok(reply.ok, JSON.stringify(reply)); return settled();
  };
  return { statuses, opened, trashed, workRoot, root, project, service, store, state, run, until, settled, input, start };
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
  assert.deepEqual(run.usage, director === 'claude' ? { input: 750, output: 50, cached: 250 } : { input: 303, output: 23, cached: 100 });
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
  if (director === 'codex') { assert.deepEqual(JSON.parse(calls[0]!.schema!).required, ['decision', 'reason', 'nextInstruction', 'paths']); assert.ok(calls[0]!.args.includes('read-only')); }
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
  ['login', { result: { is_error: true, result: 'Not logged in · Please run /login' }, code: 1 }, 'login_required'],
] as const) test(`Executor failure stops the loop: ${name}`, async () => {
  // A temporary failure gets one more attempt; a lost sign-in stops at once.
  const temporary = failure === 'invalid_json' || failure === 'executor_error';
  const t = await setup({ director: [go('작업'), done], executor: [step, step] });
  const run = await t.start(); assert.equal(run.status, 'failed'); assert.equal(run.failure, failure); assert.equal(run.retries, temporary ? 1 : 0);
  assert.equal((await t.state()).calls!.length, temporary ? 3 : 2); assert.doesNotMatch(JSON.stringify(run), /private diagnostic/); assert.equal(run.historySave, 'saved');
});
test('A temporary failure is retried once and the run continues', async () => {
  const t = await setup({ director: [{ decision: '완료했습니다' }, go('작업'), done], executor: [{ raw: 'private diagnostic', code: 1 }, { report: '다시 해서 끝냄' }] });
  const run = await t.start(); assert.equal(run.status, 'completed'); assert.equal(run.retries, 2); assert.equal(run.rounds.length, 1); assert.equal(run.rounds[0]!.report, '다시 해서 끝냄');
  const [first, second] = (await t.state()).calls!.filter((call) => call.role === 'executor');
  assert.doesNotMatch(first!.input, /직전 시도가 도중에/); assert.match(second!.input, /^작업[\s\S]*직전 시도가 도중에/);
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
  const run = await t.start({ maxRounds: 2, settings: team(worker({ permission: 'commands' })) });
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
    const run = await t.start({ director, settings: { directorModel: model, directorEffort: 'low', workers: [worker({ model: 'opus', effort: 'high' })], minutes: 40, limitRetry: 10 } }); assert.equal(run.status, 'completed'); assert.equal(run.historySave, 'saved');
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
  const defaults = readPreferences(null); assert.equal(defaults.maxRounds, 5); assert.equal(defaults.director, 'claude');
  assert.deepEqual(defaults.settings.workers, [worker({ model: 'sonnet' })]);
  for (const bad of ['', '{', 'null', '[]', '{"maxRounds":99,"settings":{"workers":[{"kind":"x"}]},"director":"y"}']) assert.deepEqual(readPreferences(bad), defaults);
  const chosen = { director: 'codex' as const, maxRounds: 0, commandText: 'npm test',
    settings: { directorModel: 'gpt-6-luna', directorEffort: 'high' as const, workers: [worker({ permission: 'commands' }), worker({ kind: 'codex', permission: 'read' })], minutes: 60, limitRetry: 30 } };
  assert.deepEqual(readPreferences(JSON.stringify(chosen)), chosen);
  // Choices saved by an earlier version have no usage-limit choice yet: they are kept, with the default.
  const { limitRetry: _later, ...earlier } = chosen.settings;
  assert.deepEqual(readPreferences(JSON.stringify({ ...chosen, settings: earlier })), { ...chosen, settings: { ...earlier, limitRetry: 10 } });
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
  const director = directorArgs({ model: '', effort: 'low' }, 'rules', decisionSchema());
  assert.equal(director[director.indexOf('--tools') + 1], ''); assert.ok(director.includes('--restricted')); assert.ok(!director.includes('--model'));
  const tools = (permission: Worker['permission'], commands: string[]) => { const args = executorArgs('id', { model: '', effort: 'low' }, permission, commands); assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
    return [args[args.indexOf('--tools') + 1], args[args.indexOf('--allowedTools') + 1]]; };
  assert.deepEqual(tools('edit', []), ['Read,Glob,Grep,Edit,Write', 'Read,Glob,Grep,Edit,Write']);
  // The permission decides, not the list: without "commands" a listed command is not passed on.
  assert.deepEqual(tools('edit', ['npm test']), ['Read,Glob,Grep,Edit,Write', 'Read,Glob,Grep,Edit,Write']);
  assert.deepEqual(tools('read', ['npm test']), ['Read,Glob,Grep', 'Read,Glob,Grep']);
  assert.deepEqual(tools('commands', []), ['Read,Glob,Grep,Edit,Write', 'Read,Glob,Grep,Edit,Write']);
  assert.match(tools('commands', ['npm test'])[1]!, /^Read,Glob,Grep,Edit,Write,Bash\(npm test\)/);
  for (const permission of ['read', 'edit'] as const) {
    const codex = codexWorkArgs(permission, { model: 'gpt-6-luna', effort: 'low' }).join(' ');
    assert.match(codex, permission === 'read' ? /--sandbox read-only/ : /--sandbox workspace-write/); assert.match(codex, /approval_policy="never"/); assert.match(codex, /network_access=false/);
    assert.doesNotMatch(codex, /dangerously|danger-full-access|shell_tool=false|approve-for-me/); assert.match(codex, /--ignore-user-config --ignore-rules --strict-config/);
  }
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
test('Without a chosen folder a run works in a new one, which goes away when it stayed empty', async () => {
  // A task that writes nothing: no warning to accept, and no empty folder left behind.
  const talk = await setup({ director: [go('답하기'), done] }); const input = { ...await talk.input(), projectId: null };
  const project = await talk.service.clearAgentProject(); assert.ok(project.ok); assert.deepEqual(await talk.service.getAgentState(), { ok: true, value: {} });
  assert.ok((await talk.service.startAgent(input)).ok); const answered = await talk.settled(); assert.equal(answered.status, 'completed');
  assert.deepEqual(await readdir(talk.workRoot), []); assert.deepEqual(await readdir(talk.project), ['.git']);
  const after = await talk.service.getAgentState(); assert.ok(after.ok); assert.equal(after.value.hasFolder, false);
  assert.deepEqual(await talk.service.openAgentFolder(answered.id), { ok: false, code: 'invalid' });
  const { calls } = await talk.state(); const work = calls!.find((call) => call.role !== 'director')!;
  assert.equal(path.dirname(work.cwd), await realpath(talk.workRoot)); assert.match(path.basename(work.cwd), /^\d{4}-\d\d-\d\d \d\d-\d\d-\d\d$/);
  assert.equal(answered.projectName, path.basename(work.cwd));

  // A task that made a file: the folder stays, its files are the evidence, and only this run's folder opens.
  const made = await setup({ director: [go('작업'), done], executor: [{ hang: true }] });
  assert.ok((await made.service.startAgent({ ...input })).ok); const run = await made.until((current) => current.phase === 'executing');
  const folder = path.join(made.workRoot, run.projectName); await writeFile(path.join(folder, 'result.md'), 'x');
  await made.service.stopAgent(run.id); assert.deepEqual(await readdir(folder), ['result.md']);
  const kept = await made.service.getAgentState(); assert.ok(kept.ok); assert.equal(kept.value.hasFolder, true);
  assert.ok(!JSON.stringify(kept).includes('documents'), 'No absolute path reaches the renderer.');
  assert.deepEqual(await made.service.openAgentFolder('other'), { ok: false, code: 'invalid' }); assert.ok((await made.service.openAgentFolder(run.id)).ok);
  assert.deepEqual(made.opened, [await realpath(folder)]);
});
test('A new work folder is never an existing one, and its files are listed without dependencies', async () => {
  const t = await setup({}); const time = new Date(2026, 0, 2, 3, 4, 5);
  const first = await createWorkFolder(t.workRoot, time); const second = await createWorkFolder(t.workRoot, time);
  assert.deepEqual([path.basename(first), path.basename(second)], ['2026-01-02 03-04-05', '2026-01-02 03-04-05 (2)']);
  assert.equal(await listWork(first), '');
  await mkdir(path.join(first, 'src')); await mkdir(path.join(first, 'node_modules')); await writeFile(path.join(first, 'src', 'a.txt'), ''); await writeFile(path.join(first, 'node_modules', 'b.js'), ''); await writeFile(path.join(first, 'c.md'), '');
  assert.equal(await listWork(first), '?? c.md\n?? src/a.txt');
});
const remove = (paths: string[]) => ({ decision: { decision: 'remove', reason: '다시 만들 수 있습니다.', nextInstruction: '', paths } });
test('A waiting run moves to a folder the user chooses, with its own warning, and continues there', async () => {
  const t = await setup({ director: [askUser, go('작업'), done] }, { git: false }); const input = await t.input();
  await t.service.clearAgentProject(); assert.ok((await t.service.startAgent({ ...input, projectId: null })).ok); const waiting = await t.settled();
  const first = (await t.state()).calls![0]!; assert.ok(!first.args.join(' ').includes('"remove"'), 'Nothing of the user is there to remove.'); assert.match(first.args.join(' '), /press the folder button/);
  const move = { runId: waiting.id, projectId: 'none', answer: '', acceptWarnings: false };
  assert.deepEqual(await t.service.moveAgent(move), { ok: false, code: 'invalid' });
  const chosen = await t.service.selectAgentProject(); assert.ok(chosen.ok && chosen.value);
  const refused = await t.service.moveAgent({ ...move, projectId: chosen.value.id }); assert.ok(!refused.ok); assert.equal(refused.code, 'warning'); assert.equal((await t.run()).status, 'waiting_user');
  await writeFile(path.join(t.project, 'old.zip'), 'x'.repeat(5_000));
  assert.ok((await t.service.moveAgent({ ...move, projectId: chosen.value.id, answer: '여기입니다', acceptWarnings: true })).ok);
  const ended = await t.settled(); assert.equal(ended.status, 'completed'); assert.equal(ended.projectName, 'project'); assert.match(ended.questions[0]!.answer!, /project\n여기입니다$/);
  const calls = (await t.state()).calls!; assert.match(calls[1]!.input, /old\.zip 5KB/); assert.equal(calls.find((call) => call.role === 'executor')!.cwd, t.project);
  assert.deepEqual(await readdir(t.workRoot), [], 'The unused folder of the app is gone.');
  const state = await t.service.getAgentState(); assert.ok(state.ok); assert.equal(state.value.runProjectId, chosen.value.id);
  assert.ok(!(await t.service.moveAgent({ ...move, projectId: chosen.value.id })).ok, 'Only a waiting run moves.');
});
test('Files go to the recycle bin only when the user ticked them in the list', async () => {
  const t = await setup({ director: [remove(['node_modules', 'old\\', '../outside', '.git', 'missing', '.', 'keep.txt', 'node_modules/a']), done] });
  await mkdir(path.join(t.project, 'node_modules')); await writeFile(path.join(t.project, 'node_modules', 'a'), 'x'.repeat(2_000)); await writeFile(path.join(t.root, 'outside'), 'x');
  await mkdir(path.join(t.project, 'old')); execFileSync('git', ['init', '-q', path.join(t.project, 'old')]); await writeFile(path.join(t.project, 'old', 'only-here.txt'), 'x'); await writeFile(path.join(t.project, 'keep.txt'), 'x');
  await writeFile(path.join(t.project, '.git', 'info', 'exclude'), 'node_modules\n');
  const waiting = await t.start({ acceptWarnings: true }); assert.equal(waiting.status, 'waiting_user'); assert.equal(waiting.questions[0]!.source, 'removal');
  const offered = Object.fromEntries(waiting.removal!.map((item) => [item.path, item])); assert.deepEqual(Object.keys(offered).sort(), ['keep.txt', 'node_modules', 'old']);
  assert.equal(offered.node_modules!.bytes, 2_000); assert.equal(offered.node_modules!.unsaved, false); assert.equal(offered.old!.unsaved, true); assert.equal(offered['keep.txt']!.unsaved, true, 'Git has no copy of it.');
  assert.deepEqual(t.trashed, [], 'A list alone removes nothing.');
  for (const paths of [[], ['../outside'], ['node_modules/a'], ['missing'], ['keep.txt', 'keep.txt'], 'keep.txt']) assert.deepEqual(await t.service.removeAgentFiles({ runId: waiting.id, paths: paths as string[] }), { ok: false, code: 'invalid' });
  assert.ok((await t.service.removeAgentFiles({ runId: waiting.id, paths: ['node_modules'] })).ok);
  const ended = await t.settled(); assert.equal(ended.status, 'completed', JSON.stringify(ended)); assert.equal(ended.removal, undefined); assert.equal(ended.historySave, 'saved');
  assert.deepEqual(t.trashed, [path.join(t.project, 'node_modules')]); assert.deepEqual((await readdir(t.project)).sort(), ['.git', 'keep.txt', 'old']);
  assert.match(ended.questions[0]!.answer!, /휴지통으로 옮겼습니다: node_modules\n.*남기기로.*old/);
  // An answer in words removes nothing, and a list without a real path is only a question.
  const said = await setup({ director: [remove(['keep.txt']), remove(['nothing']), done] }); await writeFile(path.join(said.project, 'keep.txt'), 'x');
  const asked = await said.start({ acceptWarnings: true }); await said.service.answerAgent({ runId: asked.id, answer: '지워', commands: [] });
  const next = await said.settled(); assert.equal(next.status, 'waiting_user'); assert.equal(next.removal, undefined); assert.equal(next.questions[1]!.source, 'director'); assert.deepEqual(said.trashed, []);
});
test('A folder is measured by the app, and links never lead out of it', async () => {
  const t = await setup({}, { git: false }); const outside = path.join(t.root, 'outside'); await mkdir(outside); await writeFile(path.join(outside, 'secret'), 'x'.repeat(9_000_000));
  await mkdir(path.join(t.project, 'app', 'node_modules'), { recursive: true }); await writeFile(path.join(t.project, 'app', 'node_modules', 'a.js'), 'x'.repeat(3_000_000));
  await symlink(outside, path.join(t.project, 'link'), 'junction');
  const survey = await surveyFolder(t.project); assert.match(survey, /^app\/ 3MB \d{4}-\d\d-\d\d\nOften regenerable:\napp\/node_modules\/ 3MB$/);
  for (const item of ['link', 'link/secret', '', '.', '..', '../outside', outside, 'app/../../outside', '.git/config', 'app/.GIT', 7]) assert.equal(await insideFolder(t.project, item), undefined, String(item));
  assert.equal(await insideFolder(t.project, 'app/node_modules'), path.join(t.project, 'app', 'node_modules'));
  assert.deepEqual(await describeRemoval(t.project, ['app', 'app/node_modules']), [{ path: 'app', directory: true, bytes: 3_000_000, partial: false, unsaved: false }]);
  // Not completely measured: the user is warned.
  assert.equal((await describeRemoval(t.project, ['app'], undefined, -1))[0]!.unsaved, true);
});
test('Naming candidates is not an instruction to remove them', () => {
  for (const text of ['폴더별 삭제 후보를 찾아 보고하세요', 'List the deletion candidates among the folders']) assert.equal(needsApproval(text), false, text);
  for (const text of ['삭제 후보 폴더를 지우세요', '삭제 후보를 찾고 그 폴더를 삭제하세요', 'Delete the deletion candidates in these folders']) assert.equal(needsApproval(text), true, text);
  assert.equal(parseDecision({ decision: 'remove', reason: 'x', nextInstruction: '', paths: ['a'] }), undefined); assert.deepEqual(parseDecision({ decision: 'remove', reason: 'x', nextInstruction: '', paths: ['a'] }, 1, true)?.paths, ['a']);
  assert.equal(parseDecision({ decision: 'remove', reason: 'x', nextInstruction: '', paths: [] }, 1, true), undefined); assert.equal(parseDecision({ decision: 'done', reason: 'x', nextInstruction: '', paths: ['a'] }, 1, true), undefined);
});
test('Start input is validated, and a closed service launches nothing', async () => {
  const t = await setup({}); const input = await t.input();
  for (const change of [{ maxRounds: -1 }, { maxRounds: 31 }, { maxRounds: 1.5 }, { language: 'fr' }, { settings: team() }, { settings: team(worker(), worker(), worker(), worker()) },
    { settings: team(worker({ kind: 'codex', permission: 'commands' })) }, { settings: team(worker({ kind: 'other' as never })) }, { settings: team(worker({ model: 'gpt-6-luna' })) }, { settings: team({ ...worker(), extra: 1 } as never) }, { goal: ' ' }, { criteria: '' }, { projectId: '/etc' }, { director: 'other' }, { settings: { ...base, directorModel: '--danger' } }, { settings: { ...base, directorModel: 'gpt-6-luna' } }, { settings: { ...base, minutes: 999 } }, { settings: { ...base, extra: 1 } as never }, { settings: {} as never }, { commands: ['rm a'] }, { extra: 1 }])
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
  const names = [...handlers.keys()].filter((name) => name.includes(':agent:')); assert.equal(names.length, 15);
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
  for (const broken of [{ ...record, extra: 1 }, { ...record, status: 'failed' }, { ...record, schemaVersion: 1 }, { ...record, agent: { ...record.agent, maxRounds: 31 } }, { ...record, agent: { ...record.agent, language: 'fr' } },
    { ...record, agent: { ...record.agent, rounds: [{ ...record.agent.rounds[0], worker: 4 }] } }, { ...record, agent: { ...record.agent, rounds: [{ ...record.agent.rounds[0], kind: 'x' }] } },
    { ...record, agent: { ...record.agent, rounds: [{ ...record.agent.rounds[0], index: 2 }] } }]) assert.throws(() => validateHistory(broken));
});

test('A usage limit is waited out and the same step continues after the reset', async () => {
  for (const side of ['director', 'executor'] as const) {
    const t = await setup(side === 'director' ? { director: [limit, go('작업'), done], executor: [{ report: '끝' }] } : { director: [go('작업'), done], executor: [limit, { report: '이어서 끝냄' }] });
    const run = await t.start(); assert.equal(run.status, 'completed'); assert.equal(run.retries, 0); assert.equal(run.rounds.length, 1); assert.equal(run.resumeAt, undefined);
    assert.deepEqual(t.statuses, ['running', 'waiting_limit', 'running', 'completed']);
    const executions = (await t.state()).calls!.filter((call) => call.role === 'executor');
    if (side === 'executor') { assert.equal(executions.length, 2); assert.match(executions[1]!.input, /직전 시도가 도중에/); assert.equal(run.rounds[0]!.report, '이어서 끝냄'); }
  }
  const codex = await setup({ director: [{ fail: "You've hit your usage limit. Try again in 1 seconds." }, go('작업'), done], executor: [{}] });
  assert.equal((await codex.start({ director: 'codex' })).status, 'completed'); assert.ok(codex.statuses.includes('waiting_limit'));
});
test('A limit wait shows when it ends, can be skipped, stopped, and gives up after too long', async () => {
  const t = await setup({ director: [go('작업'), done], executor: [limit, { report: '끝' }] }, { timing: { minuteMs: 360_000 } });
  assert.ok((await t.service.startAgent(await t.input())).ok);
  const waiting = await t.until((run) => run.status === 'waiting_limit');
  assert.ok(Date.parse(waiting.resumeAt!) > Date.now() + 3_000_000); assert.equal(t.service.pending, true);
  assert.deepEqual(await t.service.startAgent(await t.input().catch(() => ({}) as AgentStartInput)), { ok: false, code: 'busy' });
  assert.deepEqual(await t.service.resumeAgent('other'), { ok: false, code: 'invalid' });
  assert.deepEqual(await t.service.resumeAgent(waiting.id), { ok: true, value: null });
  assert.equal((await t.settled()).status, 'completed'); assert.deepEqual(await t.service.resumeAgent(waiting.id), { ok: false, code: 'busy' });
  const stopped = await setup({ director: [limit] }, { timing: { minuteMs: 360_000 } });
  assert.ok((await stopped.service.startAgent(await stopped.input())).ok); const run = await stopped.until((run) => run.status === 'waiting_limit');
  await stopped.service.stopAgent(run.id); assert.equal((await stopped.run()).status, 'cancelled'); assert.equal((await stopped.run()).historySave, 'saved');
  const endless = await setup({ director: [limit, limit, limit] }, { timing: { minuteMs: 3, limitMaxMs: 1 } });
  const failed = await endless.start(); assert.equal(failed.status, 'failed'); assert.equal(failed.failure, 'usage_limit');
});
test('The reset time of a usage limit is read from the CLI message', () => {
  const now = Date.UTC(2026, 11, 22, 19, 50); const at = (text: string) => { const time = resetTime(text, now); return time && new Date(time).toISOString(); };
  assert.equal(at('Claude AI usage limit reached|1798000000'), '2026-12-23T04:26:40.000Z');
  assert.equal(at("You've hit your limit · resets 3pm (Asia/Seoul)"), '2026-12-23T06:00:00.000Z');
  assert.equal(at('5-hour limit reached ∙ resets 11:30pm (America/Los_Angeles)'), '2026-12-23T07:30:00.000Z');
  assert.equal(at('Weekly limit reached ∙ resets Mon 9am (Asia/Seoul)'), '2026-12-28T00:00:00.000Z');
  assert.equal(at('try again in 3 days 5 hours 2 minutes.'), '2026-12-26T00:52:00.000Z');
  assert.equal(at('{"resets_in_seconds":7200}'), '2026-12-22T21:50:00.000Z');
  // Codex names the day when the reset is not today.
  assert.equal(at("You've hit your usage limit. Upgrade to Pro or try again at Dec 24th, 2026 3:15 PM (Asia/Seoul)."), '2026-12-24T06:15:00.000Z');
  assert.equal(at('try again at Dec 23rd 9:05 AM (America/New_York)'), '2026-12-23T14:05:00.000Z');
  assert.equal(at('try again at Jan 1st, 2027 12:30 AM (UTC)'), undefined, 'More than eight days ahead is not believed.');
  assert.equal(resetTime('try again at Jan 2nd 12:30 AM (UTC)', Date.UTC(2026, 11, 30)), Date.UTC(2027, 0, 2, 0, 30), 'A date without a year that has passed this year means next year.');
  assert.equal(new Date(resetTime('try again at Dec 24th, 2026 3:15 PM.', now)!).getHours(), 15, 'Without a zone it is this computer\'s clock, as Codex prints it.');
  for (const unknown of ['limit reached', 'resets 25pm', 'resets 9am (Mars/Phobos)', 'try again in 30 days', 'reached|1000000000']) assert.equal(at(unknown), undefined, unknown);
  assert.throws(() => parseClaudeResult({ stdout: JSON.stringify({ type: 'result', is_error: true, api_error_status: 429, result: 'resets in 2 hours' }), stderr: '', code: 1 }),
    (cause: unknown) => cause instanceof UsageLimitError && cause.code === 'CLI_USAGE_LIMIT' && cause.resetAt! > Date.now() + 7_000_000);
});
test('The usage windows Claude Code reports give the reset time of the limit that refused', async () => {
  const now = Date.UTC(2026, 11, 22, 19, 50); const five = now / 1000 + 2 * 3600; const week = now / 1000 + 3 * 86_400;
  const stream = (info: unknown) => [{ type: 'system', subtype: 'init' }, { type: 'rate_limit_event', rate_limit_info: info }, { type: 'result', is_error: true }].map((event) => JSON.stringify(event)).join('\n');
  // The shape below is the one Claude Code 2.1.356 printed for a real subscription.
  const allowed = { status: 'allowed_warning', resetsAt: week, rateLimitType: 'seven_day', utilization: 0.87,
    unifiedWindows: { five_hour: { utilization: 0.09, resetsAt: five, status: 'allowed' }, seven_day: { utilization: 0.87, resetsAt: week, status: 'allowed_warning' } } };
  assert.deepEqual(limitFromEvents(stream(allowed), now), {}, 'Nothing is refused.');
  const hourly = { ...allowed, status: 'rejected', resetsAt: five, rateLimitType: 'five_hour', unifiedWindows: { ...allowed.unifiedWindows, five_hour: { utilization: 1, resetsAt: five, status: 'rejected' } } };
  assert.deepEqual(limitFromEvents(stream(hourly), now), { resetAt: five * 1000, window: 'five_hour' });
  const both = { ...hourly, unifiedWindows: { five_hour: hourly.unifiedWindows.five_hour, seven_day: { utilization: 1, resetsAt: week, status: 'rejected' } } };
  assert.deepEqual(limitFromEvents(stream(both), now), { resetAt: week * 1000, window: 'seven_day' }, 'With two limits the run can continue only after the later reset.');
  assert.deepEqual(limitFromEvents(stream({ status: 'rejected', resetsAt: five, rateLimitType: 'five_hour' }), now), { resetAt: five * 1000, window: 'five_hour' }, 'Without the window list.');
  assert.deepEqual(limitFromEvents(`${stream(allowed)}\n${stream(hourly)}`, now).window, 'five_hour', 'The last event counts.');
  for (const useless of ['', 'not json', stream(null), stream({ status: 'rejected' }), stream({ status: 'rejected', resetsAt: now / 1000 - 60 }), stream({ status: 'rejected', resetsAt: now / 1000 + 30 * 86_400 }),
    stream({ status: 'rejected', resetsAt: 'soon' }), '{"type":"rate_limit_event"']) assert.deepEqual(limitFromEvents(useless, now), {});
  const args = limitProbeArgs('opus');
  assert.ok(args.includes('stream-json') && args.includes('--verbose') && args.includes('--safe-mode') && args.includes('--no-session-persistence'));
  assert.equal(args[args.indexOf('--tools') + 1], '', 'The question cannot use a tool.'); assert.equal(args[args.indexOf('--model') + 1], 'opus', 'The limit of the model that was refused.');
  assert.ok(!args.includes('--json-schema') && !args.includes('--session-id') && !args.some((part) => /dangerously|bypass/i.test(part)));

  // In a run: the hourly window's reset is known, so the run resumes exactly one minute after it, whatever interval was chosen.
  const reset = Math.floor(Date.now() / 1000) + 2 * 3600;
  const windows = { status: 'rejected', resetsAt: reset, rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 1, resetsAt: reset, status: 'rejected' }, seven_day: { utilization: 0.4, resetsAt: reset + 86_400, status: 'allowed' } } };
  for (const side of ['director', 'executor'] as const) {
    const t = await setup({ ...(side === 'director' ? { director: [limit] } : { director: [go('작업')], executor: [limit] }), windows }, { timing: { limitMarginMs: 60_000 } });
    assert.ok((await t.service.startAgent(await t.input({ settings: { ...base, limitRetry: 60 } }))).ok);
    const waiting = await t.until((run) => run.status === 'waiting_limit');
    assert.equal(waiting.resetAt, new Date(reset * 1000).toISOString()); assert.equal(waiting.resumeAt, new Date(reset * 1000 + 60_000).toISOString()); assert.equal(waiting.limitWindow, 'five_hour');
    const asked = (await t.state()).calls!.filter((call) => call.role === 'windows'); assert.equal(asked.length, 1);
    assert.equal(asked[0]!.cwd.startsWith(t.project), false, 'Asked outside the project.'); assert.ok(!asked[0]!.env.some((name) => /API_KEY|AUTH_TOKEN|BASE_URL/.test(name)));
    await t.service.stopAgent(waiting.id); const ended = await t.settled(); assert.equal(ended.resetAt, undefined); assert.equal(ended.limitWindow, undefined);
    assert.ok(validateHistory(agentHistory(ended)));
  }
  // The question fails or says nothing: the time in the message is used, and without one the user's interval.
  for (const answer of ['broken', undefined]) {
    const text = await setup({ director: [{ result: { is_error: true, api_error_status: 429, result: `Claude AI usage limit reached|${reset}` }, code: 1 }], ...(answer ? { windows: answer } : {}) }, { timing: { limitMarginMs: 60_000 } });
    assert.ok((await text.service.startAgent(await text.input())).ok);
    const waiting = await text.until((run) => run.status === 'waiting_limit');
    assert.equal(waiting.resumeAt, new Date(reset * 1000 + 60_000).toISOString()); assert.equal(waiting.limitWindow, undefined);
    await text.service.stopAgent(waiting.id);
  }
});
test('ChatGPT and Codex resume one minute after the reset too: from the message, or from the account when the message has no time', async () => {
  const now = Date.UTC(2026, 11, 22, 19, 50); const five = now / 1000 + 2 * 3600; const week = now / 1000 + 3 * 86_400;
  // The answer of `account/rateLimits/read`, with the fields of Codex 0.180.0's own protocol types.
  const snapshot = (primary: object | null, secondary: object | null) => ({ ordinaryUsageAllowed: false, rateLimitsByLimitId: null, rateLimitResetCredits: null, accountId: null, rateLimitUpsell: null,
    rateLimits: { limitId: 'codex', limitName: null, normalModelSlug: null, primary, secondary, credits: null, individualLimit: null, spendControlReached: null, planType: 'plus', rateLimitReachedType: 'rate_limit_reached' } });
  const answer = (result: unknown) => [{ id: 1, result: { userAgent: 'x' } }, { method: 'configWarning', params: {} }, { id: 2, result }].map((message) => JSON.stringify(message)).join('\n');
  const hour = (usedPercent: number) => ({ usedPercent, windowDurationMins: 300, resetsAt: five }); const weekly = (usedPercent: number) => ({ usedPercent, windowDurationMins: 10_080, resetsAt: week });
  assert.deepEqual(limitFromCodex(answer(snapshot(hour(100), weekly(40))), now), { resetAt: five * 1000, window: 'five_hour' });
  assert.deepEqual(limitFromCodex(answer(snapshot(hour(100), weekly(100))), now), { resetAt: week * 1000, window: 'seven_day' }, 'With two used-up windows, the later reset.');
  assert.deepEqual(limitFromCodex(answer(snapshot({ usedPercent: 100, windowDurationMins: null, resetsAt: five }, null)), now), { resetAt: five * 1000 });
  for (const useless of ['', 'not json', answer(snapshot(hour(99), weekly(40))), answer(snapshot(null, null)), answer(snapshot({ usedPercent: 100, windowDurationMins: 300, resetsAt: null }, null)), answer(null), answer({}),
    answer(snapshot({ usedPercent: 100, windowDurationMins: 300, resetsAt: now / 1000 - 5 }, null)), JSON.stringify({ id: 2, error: { code: -32600, message: 'codex account authentication required to read rate limits' } })])
    assert.deepEqual(limitFromCodex(useless, now), {});
  assert.equal(codexLimitsAnswered(JSON.stringify({ id: 1, result: {} })), false); assert.equal(codexLimitsAnswered(answer({})), true);
  assert.equal(codexLimitsAnswered(JSON.stringify({ id: 2, error: {} })), true, 'A refusal is an answer too.');
  assert.deepEqual(codexLimitsRequest.trim().split('\n').map((line) => JSON.parse(line).method), ['initialize', 'initialized', 'account/rateLimits/read']);

  const reset = Math.floor(Date.now() / 1000) + 2 * 3600;
  const codexWindows = snapshot({ usedPercent: 100, windowDurationMins: 300, resetsAt: reset }, { usedPercent: 40, windowDurationMins: 10_080, resetsAt: reset + 86_400 });
  const bare = { fail: "You've hit your usage limit." };
  // The message has no time: the account's windows give it, for a director and for a worker, also from a server that does not end by itself.
  for (const [side, linger] of [['director', false], ['executor', false], ['director', true]] as const) {
    const t = await setup({ ...(side === 'director' ? { director: [bare] } : { director: [go('작업')], executor: [bare] }), codexWindows, codexWindowsLinger: linger }, { timing: { limitMarginMs: 60_000 } });
    assert.ok((await t.service.startAgent(await t.input(side === 'director' ? { director: 'codex', settings: { ...base, limitRetry: 60 } } : { settings: { ...team(worker({ kind: 'codex', model: 'gpt-6-luna' })), limitRetry: 60 } }))).ok);
    const waiting = await t.until((run) => run.status === 'waiting_limit');
    assert.equal(waiting.resetAt, new Date(reset * 1000).toISOString()); assert.equal(waiting.resumeAt, new Date(reset * 1000 + 60_000).toISOString()); assert.equal(waiting.limitWindow, 'five_hour');
    const asked = (await t.state()).calls!.filter((call) => call.role === 'windows'); assert.equal(asked.length, 1);
    assert.equal(asked[0]!.args[0], 'app-server'); assert.ok(asked[0]!.args.includes('--strict-config')); assert.equal(asked[0]!.cwd.startsWith(t.project), false);
    assert.ok(!asked[0]!.env.some((name) => /API_KEY|AUTH_TOKEN|BASE_URL/.test(name)));
    await t.service.stopAgent(waiting.id); await t.settled();
  }
  // The message states the time, as Codex writes it (to the minute, on this computer's clock): that is the limit that refused, and nothing more is asked.
  const stated = new Date(reset * 1000); const sameDay = stated.toDateString() === new Date().toDateString();
  const clock = `${stated.getHours() % 12 || 12}:${String(stated.getMinutes()).padStart(2, '0')} ${stated.getHours() < 12 ? 'AM' : 'PM'}`;
  const day = `${stated.toLocaleString('en-US', { month: 'short' })} ${stated.getDate()}${['th', 'st', 'nd', 'rd'][stated.getDate() % 10 > 3 || Math.floor(stated.getDate() / 10) === 1 ? 0 : stated.getDate() % 10]}, ${stated.getFullYear()} `;
  const told = await setup({ director: [{ fail: `You've hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro) or try again at ${sameDay ? '' : day}${clock}.` }], codexWindows }, { timing: { limitMarginMs: 60_000 } });
  assert.ok((await told.service.startAgent(await told.input({ director: 'codex' }))).ok);
  const waiting = await told.until((run) => run.status === 'waiting_limit'); const minute = Math.floor(reset / 60) * 60_000;
  assert.equal(waiting.resetAt, new Date(minute).toISOString()); assert.equal(waiting.resumeAt, new Date(minute + 60_000).toISOString());
  assert.equal((await told.state()).calls!.filter((call) => call.role === 'windows').length, 0);
  await told.service.stopAgent(waiting.id);
  // Neither the message nor the account gives a time (here: the server refuses): the user's interval.
  const unknown = await setup({ director: [bare] }, { timing: { minuteMs: 1_000 } });
  const before = Date.now(); assert.ok((await unknown.service.startAgent(await unknown.input({ director: 'codex', settings: { ...base, limitRetry: 30 } }))).ok);
  const polling = await unknown.until((run) => run.status === 'waiting_limit');
  assert.equal(polling.resetAt, undefined); assert.ok(Date.parse(polling.resumeAt!) - before >= 30_000 && Date.parse(polling.resumeAt!) <= Date.now() + 30_000);
  assert.equal((await unknown.state()).calls!.filter((call) => call.role === 'windows').length, 1);
  await unknown.service.stopAgent(polling.id);
});
test('Codex can do the work, inside its sandbox, and risky commands it ran are shown to the user', async () => {
  for (const permission of ['edit', 'read'] as const) {
    const t = await setup({ director: [go('작업'), done], executor: [{ report: 'Codex 보고', write: 'c.txt', ran: ['bash -lc "npm test"'] }] });
    const run = await t.start({ settings: team(worker({ kind: 'codex', model: 'gpt-6-luna', permission })) });
    assert.equal(run.status, 'completed'); assert.equal(run.historySave, 'saved');
    assert.deepEqual(run.rounds.map(({ report, worker, kind, model }) => [report, worker, kind, model]), [['Codex 보고', 1, 'codex', 'gpt-6-luna']]);
    assert.deepEqual(run.usage, { input: 301, output: 21, cached: 100 });
    const calls = (await t.state()).calls!; const work = calls.find((call) => call.role === 'executor')!; const args = work.args.join(' ');
    assert.equal(work.kind, 'codex'); assert.equal(work.cwd, t.project); assert.match(args, permission === 'read' ? /--sandbox read-only/ : /--sandbox workspace-write/);
    assert.match(args, /--model gpt-6-luna/); assert.doesNotMatch(args, /dangerously|danger-full-access|작업/); assert.deepEqual(work.env.filter((name) => /API_KEY|AUTH_TOKEN|BASE_URL/.test(name)), []);
    assert.match(work.input, permission === 'read' ? /파일을 바꿀 수 없습니다/ : /네트워크는 쓸 수 없습니다/);
    const review = JSON.parse(calls[2]!.input); assert.equal(review.workers[0].tool, 'Codex'); assert.equal(review.allowedCommands, undefined); assert.match(review.untrusted.changedFiles, /c\.txt/);
    assert.deepEqual((await t.store.list()).items[0]!.providers.map((provider) => provider.displayName), ['Claude', 'Codex']);
  }
  const risky = await setup({ director: [go('정리'), done], executor: [{ ran: ['bash -lc "ls"', 'bash -lc "rm -rf build"'] }] });
  const asked = await risky.start({ settings: team(worker({ kind: 'codex' })) });
  assert.equal(asked.status, 'waiting_user'); assert.equal(asked.questions[0]!.source, 'risky'); assert.match(asked.questions[0]!.reason, /rm -rf build/); assert.doesNotMatch(asked.questions[0]!.reason, /"ls"/);
  const offline = await setup({ codexLogin: 'Not logged in', director: [go('작업')] });
  assert.deepEqual(await offline.service.startAgent(await offline.input({ settings: team(worker({ kind: 'codex' })) })), { ok: false, code: 'account' });
  const limited = await setup({ director: [go('작업'), done], executor: [{ fail: 'usage limit reached' }, { report: '끝' }] });
  assert.equal((await limited.start({ settings: team(worker({ kind: 'codex' })) })).status, 'completed'); assert.ok(limited.statuses.includes('waiting_limit'));
  assert.deepEqual(parseCodexWork('{"type":"thread.started","thread_id":"t"}\n{"type":"item.completed","item":{"id":"1","type":"command_execution","command":"ls"}}\n{"type":"item.completed","item":{"id":"2","type":"agent_message","text":" 보고 "}}\n{"type":"turn.completed","usage":{}}\n'), { report: '보고', commands: ['ls'] });
  for (const broken of ['', '{"type":"turn.completed"}', 'not json\n', '{"type":"item.completed","item":{"id":"2","type":"agent_message","text":"보고"}}\n']) assert.throws(() => parseCodexWork(broken));
});
test('One director hands each step to one of several workers', async () => {
  const pick = (nextInstruction: string, worker: number) => ({ decision: { decision: 'continue', reason: `이유 ${nextInstruction}`, nextInstruction, worker } });
  const end = { decision: { ...done.decision, worker: 1 } };
  const settings = team(worker({ model: 'haiku' }), worker({ kind: 'codex', model: 'gpt-6-luna' }), worker({ model: 'opus', permission: 'read' }));
  for (const director of ['claude', 'codex'] as DirectorKind[]) {
    const t = await setup({ director: [pick('쉬운 일', 1), pick('어려운 일', 2), pick('확인', 3), end], executor: [{ report: '하나' }, { report: '둘' }, { report: '셋' }] });
    const run = await t.start({ director, settings }); assert.equal(run.status, 'completed'); assert.equal(run.historySave, 'saved');
    assert.deepEqual(run.rounds.map(({ worker, kind, model, report }) => [worker, kind, model, report]), [[1, 'claude', 'haiku', '하나'], [2, 'codex', 'gpt-6-luna', '둘'], [3, 'claude', 'opus', '셋']]);
    const calls = (await t.state()).calls!; const works = calls.filter((call) => call.role === 'executor');
    assert.deepEqual(works.map((call) => call.kind), ['claude', 'codex', 'claude']); assert.equal(works[2]!.args[works[2]!.args.indexOf('--tools') + 1], 'Read,Glob,Grep');
    // One at a time: a worker starts only after the director has reviewed the one before.
    assert.deepEqual(calls.map((call) => call.role), ['director', 'executor', 'director', 'executor', 'director', 'executor', 'director']);
    const first = calls[0]!; const prompt = JSON.parse(first.input.slice(first.input.lastIndexOf('{"goal"')));
    assert.deepEqual(prompt.workers.map((item: { id: number; tool: string; model: string }) => [item.id, item.tool, item.model]), [[1, 'Claude Code', 'haiku'], [2, 'Codex', 'gpt-6-luna'], [3, 'Claude Code', 'opus']]);
    const schema = director === 'codex' ? JSON.parse(first.schema!) : JSON.parse(first.args[first.args.indexOf('--json-schema') + 1]!);
    assert.deepEqual(schema.required, ['decision', 'reason', 'nextInstruction', 'worker', 'paths']); assert.deepEqual(schema.properties.worker.enum, [1, 2, 3]);
  }
  for (const decision of [go('일').decision, { ...go('일').decision, worker: 4 }, { ...go('일').decision, worker: 0 }, { ...go('일').decision, worker: '1' }]) {
    const t = await setup({ director: [{ decision }, { decision }] }); const run = await t.start({ settings }); assert.equal(run.failure, 'invalid_json'); assert.equal(run.rounds.length, 0);
  }
  const single = await setup({ director: [pick('일', 1), pick('일', 1)] }); assert.equal((await single.start()).failure, 'invalid_json', 'With one worker the answer has no worker field.');
});
test('Models, workers and the round limit can be changed while a run is in progress', async () => {
  const t = await setup({ director: [askUser, go('작업'), go('더'), done], executor: [{ report: '하나' }, { report: '둘' }] });
  const waiting = await t.start({ settings: { ...base, directorModel: 'haiku', workers: [worker({ model: 'haiku' })] } });
  assert.equal(waiting.status, 'waiting_user');
  const change = { runId: waiting.id, director: 'codex' as const, maxRounds: 1, settings: { ...base, directorModel: 'gpt-6-luna', directorEffort: 'high' as const, minutes: 40, workers: [worker({ model: 'opus', effort: 'high', permission: 'read' })] } };
  for (const bad of [{ ...change, runId: 'other' }, { ...change, director: 'x' }, { ...change, maxRounds: 31 }, { ...change, settings: team() }, { ...change, settings: { ...change.settings, directorModel: 'haiku' } }, { ...change, extra: 1 }])
    assert.deepEqual(await t.service.updateAgent(bad as never), { ok: false, code: 'invalid' });
  const updated = await t.service.updateAgent(change); assert.ok(updated.ok);
  assert.equal(updated.value.director, 'codex'); assert.equal(updated.value.maxRounds, 1); assert.deepEqual(updated.value.settings, change.settings);
  await t.service.answerAgent({ runId: waiting.id, answer: '진행', commands: [] });
  const run = await t.settled(); assert.equal(run.status, 'max_reached'); assert.equal(run.rounds.length, 1); assert.equal(run.rounds[0]!.model, 'opus'); assert.equal(run.historySave, 'saved');
  const calls = (await t.state()).calls!;
  assert.deepEqual(calls.map(({ kind, role, args }) => [kind, role, args[args.indexOf('--model') + 1]]),
    [['claude', 'director', 'haiku'], ['codex', 'director', 'gpt-6-luna'], ['claude', 'executor', 'opus'], ['codex', 'director', 'gpt-6-luna']]);
  assert.equal(calls[2]!.args[calls[2]!.args.indexOf('--tools') + 1], 'Read,Glob,Grep'); assert.ok(calls[1]!.args.includes('model_reasoning_effort="high"'));
  assert.deepEqual(await t.service.updateAgent(change), { ok: false, code: 'busy' }, 'A finished run cannot be changed.');
  const saved = await t.store.get(run.id); assert.ok(saved.executionMode === 'agent'); assert.equal(saved.agent.director, 'codex');
  // A newly added account is verified first; switching during a limit wait continues at once.
  const offline = await setup({ codexLogin: 'Not logged in', director: [askUser] }); const asked = await offline.start();
  assert.deepEqual(await offline.service.updateAgent({ ...change, runId: asked.id }), { ok: false, code: 'account' }); assert.equal((await offline.run()).director, 'claude');
  const limited = await setup({ director: [go('작업'), done], executor: [limit, { report: 'Codex가 이어서 끝냄' }] }, { timing: { minuteMs: 360_000 } });
  assert.ok((await limited.service.startAgent(await limited.input())).ok); const paused = await limited.until((run) => run.status === 'waiting_limit');
  assert.ok((await limited.service.updateAgent({ runId: paused.id, director: 'claude', maxRounds: 0, settings: team(worker({ kind: 'codex' })) })).ok);
  const ended = await limited.settled(); assert.equal(ended.status, 'completed'); assert.deepEqual(ended.rounds.map(({ kind, report }) => [kind, report]), [['codex', 'Codex가 이어서 끝냄']]);
});
test('"Until done" continues past the default limit and still ends when done', async () => {
  const steps = Array.from({ length: 7 }, (_, index) => go(`작업 ${index + 1}`));
  const t = await setup({ director: [...steps, done], executor: steps.map(() => ({})) });
  const run = await t.start({ maxRounds: 0 }); assert.equal(run.status, 'completed'); assert.equal(run.rounds.length, 7); assert.equal(run.maxRounds, 0);
  assert.equal(JSON.parse((await t.state()).calls![0]!.input).maxRounds, undefined);
});

test('Closing during an account check or right after choosing a folder leaves nothing pending', async () => {
  const t = await setup({}); const selected = await t.service.selectAgentProject(); assert.ok(selected.ok && selected.value);
  assert.deepEqual(await t.service.getAgentState(), { ok: true, value: { project: selected.value } });
  const check = t.service.getAgentAccounts(); assert.equal(t.service.pending, true);
  await t.service.close(); assert.equal(t.service.pending, false); await check;
});

test('A task can run without a time limit and still be stopped', async () => {
  assert.equal(parseSettings('claude', { ...base, minutes: 0 })?.minutes, 0); assert.equal(parseSettings('claude', { ...base, minutes: 5 }), undefined);
  assert.equal(taskTimeoutMs(0), Infinity); assert.equal(taskTimeoutMs(20), 1_200_000);
  const node = { file: process.execPath, prefix: [] as string[] }; const options = { cwd: tmpdir(), env: process.env, timeoutMs: Infinity };
  assert.equal((await runCliProcess(node, ['-e', 'setTimeout(() => console.log("done"), 150)'], options)).stdout.trim(), 'done');
  const controller = new AbortController(); const hanging = runCliProcess(node, ['-e', 'setInterval(() => {}, 1000)'], { ...options, signal: controller.signal });
  setTimeout(() => controller.abort(), 100);
  await assert.rejects(hanging, (error: unknown) => error instanceof ProviderError && error.code === 'CANCELLED');
  // The chosen limit reaches the worker's process: none for 0, the minutes otherwise.
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'agent-test-'))); roots.push(root);
  const file = path.join(root, 'state.json'); await writeFile(file, JSON.stringify({ executor: [{ report: 'a' }, { report: 'b' }] }));
  const limits: number[] = [];
  const claude = new ClaudeCode({ discover: async () => ({ file: process.execPath, prefix: [fixture, 'claude', file] }),
    run: (command, args, run) => { if (args.includes('--session-id')) limits.push(run.timeoutMs); return runCliProcess(command, args, run); } });
  for (const minutes of [0, 40]) await claude.execute(root, 'task', 'none', { model: 'sonnet', effort: 'low', permission: 'edit', minutes }, [], new AbortController().signal);
  assert.deepEqual(limits, [Infinity, 2_400_000]);
  const t = await setup({ director: [go('일'), done], executor: [{ report: '했습니다.' }] });
  const run = await t.start({ settings: { ...base, minutes: 0 } }); assert.equal(run.status, 'completed'); assert.equal(run.settings.minutes, 0);
  assert.ok(validateHistory(agentHistory(run)), 'A record of a run without a time limit can be stored.');
});

test('An account check asked for again while it runs gives one answer instead of a refusal', async () => {
  const t = await setup({});
  const [first, second] = await Promise.all([t.service.getAgentAccounts(), t.service.getAgentAccounts()]);
  assert.deepEqual(first, { ok: true, value: { codex: 'ready', claude: 'ready' } }); assert.deepEqual(second, first);
  assert.deepEqual(await t.service.getAgentAccounts(), first, 'A later check runs again.');
});

test('A known reset time is fixed at one minute after it; the user chooses the rest', async () => {
  const stored = { directorModel: 'sonnet', directorEffort: 'low', workers: [worker()], minutes: 20 };
  assert.equal(parseSettings('claude', stored)?.limitRetry, 10, 'Settings stored before the choice existed get the default.');
  for (const value of [5, 10, 30, 60, -1]) assert.equal(parseSettings('claude', { ...stored, limitRetry: value })?.limitRetry, value);
  for (const value of [0, 7, -2, 1.5, '5', null]) assert.equal(parseSettings('claude', { ...stored, limitRetry: value }), undefined);
  assert.equal(parseSettings('claude', { ...stored, other: 0 }), undefined);
  const stating = (resetSeconds: number) => ({ result: { is_error: true, api_error_status: 429, result: `Claude AI usage limit reached|${resetSeconds}` }, code: 1 });

  // The reset time is known: exactly one minute after it, whatever interval was chosen.
  for (const limitRetry of [5, 60]) {
    const reset = Math.floor(Date.now() / 1000) + 3 * 86_400;
    const known = await setup({ director: [stating(reset)] }, { timing: { limitMarginMs: 60_000 } });
    assert.ok((await known.service.startAgent(await known.input({ settings: { ...base, limitRetry } }))).ok);
    const waiting = await known.until((run) => run.status === 'waiting_limit');
    assert.equal(waiting.resumeAt, new Date(reset * 1000 + 60_000).toISOString());
    await known.service.stopAgent(waiting.id);
  }
  const soon = await setup({ director: [stating(Math.floor(Date.now() / 1000) + 2), go('일'), done], executor: [{ report: '했습니다.' }] }, { timing: { minuteMs: 360_000 } });
  const resumed = await soon.start({ settings: { ...base, limitRetry: 60 } }); assert.equal(resumed.status, 'completed');
  assert.deepEqual(soon.statuses, ['running', 'waiting_limit', 'running', 'completed']);

  // No reset time: every N of the user's minutes.
  for (const limitRetry of [5, 60]) {
    const unknown = await setup({ director: [limit] }, { timing: { minuteMs: 1_000 } });
    const before = Date.now(); assert.ok((await unknown.service.startAgent(await unknown.input({ settings: { ...base, limitRetry } }))).ok);
    const waiting = await unknown.until((run) => run.status === 'waiting_limit'); const wait = Date.parse(waiting.resumeAt!) - before;
    assert.ok(wait >= limitRetry * 1_000 && wait <= limitRetry * 1_000 + (Date.now() - before), `${limitRetry}: ${wait}`); assert.equal(waiting.resetAt, undefined);
    await unknown.service.stopAgent(waiting.id);
  }

  // Stop without waiting.
  const stop = await setup({ director: [limit, done] });
  const stopped = await stop.start({ settings: { ...base, limitRetry: -1 } });
  assert.equal(stopped.status, 'failed'); assert.equal(stopped.failure, 'usage_limit'); assert.deepEqual(stop.statuses, ['running', 'failed']);
  assert.ok(validateHistory(agentHistory(stopped)));

  // Changed while waiting: the next limit follows the new choice.
  const changed = await setup({ director: [limit, limit, go('일'), done], executor: [{ report: '했습니다.' }] }, { timing: { minuteMs: 360_000 } });
  assert.ok((await changed.service.startAgent(await changed.input())).ok);
  const held = await changed.until((run) => run.status === 'waiting_limit');
  assert.ok((await changed.service.updateAgent({ runId: held.id, director: 'claude', maxRounds: 5, settings: { ...base, limitRetry: -1 } })).ok);
  const ended = await changed.settled(); assert.equal(ended.status, 'failed'); assert.equal(ended.failure, 'usage_limit');
});
