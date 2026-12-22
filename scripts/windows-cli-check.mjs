// Temporary: real official CLIs, metadata only, no login and no model call.
import { findCodex } from '../electron/codex-installation.ts';
import { findClaude, ClaudeCode } from '../electron/claude-code.ts';
import { CodexCliProvider } from '../electron/providers/codex-cli.ts';
import { decisionSchema } from '../src/domain/agent-loop.ts';
let failed = false;
const check = async (name, work, expected) => {
  const from = Date.now(); const got = await work().then((v) => `ok ${v?.file ?? ''}`, (e) => e.code ?? String(e));
  const pass = got.startsWith(expected); failed ||= !pass; console.log(pass ? 'PASS' : 'FAIL', name, got, `${Date.now() - from}ms`);
};
const signal = new AbortController().signal;
await check('codex signature', () => findCodex(), 'ok');
await check('claude signature', () => findClaude(), 'ok');
await check('codex options/config, then login', () => new CodexCliProvider(true).decide('x', decisionSchema, 'gpt-6-luna', signal), 'CLI_LOGIN_REQUIRED');
await check('claude options, then login', () => new ClaudeCode().direct('x', 'haiku', signal), 'CLI_LOGIN_REQUIRED');
process.exit(failed ? 1 : 0);
