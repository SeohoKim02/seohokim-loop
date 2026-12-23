// Fake Claude Code and Codex CLI. Never calls an AI or reads authentication files.
// argv: <kind> <state file> ...real CLI arguments. The state file holds the scripted answers and records every call.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const [kind, stateFile, ...args] = process.argv.slice(2);
const state = JSON.parse(readFileSync(stateFile, 'utf8'));
const print = (value) => process.stdout.write(typeof value === 'string' ? value : JSON.stringify(value));

// An interactive sign-in: gives up when its input closes, like the real CLI.
if ((args[0] === 'login' && args.length === 1) || (args[0] === 'auth' && args[1] === 'login')) {
  const closed = await new Promise((resolve) => { process.stdin.on('end', () => resolve(true)).resume(); if (!state.loginHang) setTimeout(() => resolve(false), 100); });
  if (!closed) { delete state.auth; delete state.codexLogin; writeFileSync(stateFile, JSON.stringify(state)); }
  process.exit(0);
}
if (kind === 'codex') {
  if (args.includes('--version')) { console.log('codex-cli 0.179.0'); process.exit(0); }
  if (args.includes('--help')) { console.log('--json --ephemeral --ignore-user-config --ignore-rules --strict-config --sandbox --skip-git-repo-check --stdio --output-schema'); process.exit(0); }
  if (args[0] === 'login') { console.error(state.codexLogin ?? 'Logged in using ChatGPT'); process.exit(0); }
  if (args[0] === 'app-server') {
    // The strict-config check closes stdin at once. The question about the usage windows is answered from `codexWindows`, like the real server.
    let text = ''; let answered = false;
    for await (const chunk of process.stdin) {
      text += chunk;
      if (answered || !text.includes('"account/rateLimits/read"')) continue;
      answered = true;
      (state.calls ??= []).push({ kind, role: 'windows', args, input: text, cwd: process.cwd(), env: Object.keys(process.env) }); writeFileSync(stateFile, JSON.stringify(state));
      console.log(JSON.stringify({ id: 1, result: { userAgent: 'fake' } })); console.log(JSON.stringify({ method: 'configWarning', params: {} }));
      console.log(JSON.stringify(state.codexWindows ? { id: 2, result: state.codexWindows } : { error: { code: -32600, message: 'codex account authentication required to read rate limits' }, id: 2 }));
    }
    // A server that keeps running after its input closed.
    if (answered && state.codexWindowsLinger) { setInterval(() => {}, 1000); await new Promise(() => {}); }
    process.exit(0);
  }
} else {
  if (args[0] === '--version') { console.log('2.1.355 (Claude Code)'); process.exit(0); }
  if (args[0] === '--help') {
    console.log(state.help ?? '--print --output-format --permission-mode "dontAsk" --permission-prompts --restricted --strict-mcp-config --disable-slash-commands --no-chrome --safe-mode --no-session-persistence --tools --allowedTools --system-prompt --json-schema --session-id --effort --model');
    process.exit(0);
  }
  if (args[0] === 'auth') { print(state.auth ?? { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' }); process.exit(0); }
}

let input = ''; for await (const chunk of process.stdin) input += chunk;
// The question about the usage windows, asked after a limit: answered from `windows`, without taking a scripted step.
if (kind === 'claude' && args.includes('stream-json')) {
  (state.calls ??= []).push({ kind, role: 'windows', args, input, cwd: process.cwd(), env: Object.keys(process.env) });
  writeFileSync(stateFile, JSON.stringify(state));
  if (state.windows === 'broken') { print('not json\n'); process.exit(1); }
  for (const event of [{ type: 'system', subtype: 'init' }, ...(state.windows ? [{ type: 'rate_limit_event', rate_limit_info: state.windows }] : []),
    { type: 'result', subtype: 'success', is_error: !!state.windows, api_error_status: state.windows ? 429 : null, result: 'ok' }]) console.log(JSON.stringify(event));
  process.exit(state.windows ? 1 : 0);
}
// A director call carries the decision schema; anything else is a worker.
const role = args.includes('--json-schema') || args.includes('--output-schema') ? 'director' : 'executor';
const step = (state[role] ??= []).shift() ?? {};
(state.calls ??= []).push({ kind, role, args, input, cwd: process.cwd(), env: Object.keys(process.env),
  ...(args.includes('--output-schema') ? { schema: readFileSync(args[args.indexOf('--output-schema') + 1], 'utf8') } : {}) });
if (step.hang) {
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'inherit', windowsHide: true });
  state.pids = [process.pid, child.pid];
}
writeFileSync(stateFile, JSON.stringify(state));
if (step.hang) setInterval(() => {}, 1000);
else if (step.raw !== undefined) { print(step.raw); process.exitCode = step.code ?? 0; }
else if (kind === 'codex') {
  for (const event of [{ type: 'thread.started', thread_id: 't' }, { type: 'turn.started' },
    ...(step.ran ?? []).map((command, index) => ({ type: 'item.completed', item: { id: `c${index}`, type: 'command_execution', command, aggregated_output: '', exit_code: 0, status: 'completed' } })),
    ...(step.write ? [{ type: 'item.completed', item: { id: 'f', type: 'file_change', changes: [{ path: step.write, kind: 'add' }], status: 'completed' } }] : []),
    ...(step.fail ? [{ type: 'turn.failed', error: { message: step.fail } }] : [
      { type: 'item.completed', item: { id: 'a', type: 'agent_message', text: role === 'executor' ? step.report ?? 'ok' : typeof step.decision === 'string' ? step.decision : JSON.stringify(step.decision) } },
      { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } }])]) console.log(JSON.stringify(event));
  if (step.write) writeFileSync(step.write, 'changed by fake worker\n');
  process.exitCode = step.fail ? 1 : 0;
} else {
  const session = args[args.indexOf('--session-id') + 1];
  if (step.write) writeFileSync(step.write, 'changed by fake executor\n');
  print({ type: 'result', subtype: 'success', is_error: false, usage: { input_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 50, output_tokens: 10 }, session_id: step.session ?? session, result: step.report ?? 'ok',
    permission_denials: (step.denied ?? []).map((command) => ({ tool_name: 'Bash', tool_input: { command } })),
    ...(role === 'director' ? { structured_output: step.decision } : {}), ...step.result });
  process.exitCode = step.code ?? 0;
}
