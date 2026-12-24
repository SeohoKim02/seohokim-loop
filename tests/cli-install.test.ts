import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { AgentService } from '../electron/agent-service.ts';
import type { AgentServiceOptions } from '../electron/agent-service.ts';
import { installCli } from '../electron/cli-install.ts';
import { findCodex } from '../electron/codex-installation.ts';
import { ProviderError } from '../src/providers/provider-error.ts';
import type { ProviderErrorCode } from '../src/providers/provider-error.ts';

const windows = { skip: process.platform !== 'win32' };
const code = (expected: ProviderErrorCode) => (error: unknown) => error instanceof ProviderError && error.code === expected;

function service(states: (ProviderErrorCode | 'ready')[], install?: AgentServiceOptions['install']) {
  const log: string[] = []; const state = { index: 0 };
  const cli = { account: async () => { const now = states[Math.min(state.index, states.length - 1)]!; if (now !== 'ready') throw new ProviderError(now); },
    login: async () => { log.push('login'); state.index++; } };
  const made = new AgentService({ claude: cli, codex: cli, selectFolder: async () => undefined, save: async () => {},
    install: install ?? (async (kind) => { log.push(`install ${kind}`); state.index++; }) } as unknown as AgentServiceOptions);
  return { made, log };
}

test('One request installs a missing or outdated CLI and then signs in', async () => {
  for (const first of ['CLI_NOT_INSTALLED', 'CLI_UNTRUSTED', 'CLI_UNSUPPORTED'] as const) {
    const t = service([first, 'CLI_LOGIN_REQUIRED', 'ready']);
    assert.deepEqual(await t.made.loginAgent('codex'), { ok: true, value: 'ready' }); assert.deepEqual(t.log, ['install codex', 'login']);
  }
});
test('An update keeps an existing sign-in, and an installed CLI is never reinstalled', async () => {
  const update = service(['CLI_UNSUPPORTED', 'ready']);
  assert.deepEqual(await update.made.loginAgent('codex'), { ok: true, value: 'ready' }); assert.deepEqual(update.log, ['install codex']);
  const login = service(['CLI_LOGIN_REQUIRED', 'ready']);
  assert.deepEqual(await login.made.loginAgent('claude'), { ok: true, value: 'ready' }); assert.deepEqual(login.log, ['login']);
});
test('A failed installation is reported by the account check and opens no sign-in', async () => {
  const t = service(['CLI_NOT_INSTALLED'], async () => { throw new ProviderError('EXECUTION_FAILED'); });
  assert.deepEqual(await t.made.loginAgent('claude'), { ok: true, value: 'not_installed' }); assert.deepEqual(t.log, []); assert.equal(t.made.pending, false);
});
test('An installation in progress can be cancelled and blocks everything else', async () => {
  const t = service(['CLI_NOT_INSTALLED'], (_kind, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new ProviderError('CANCELLED')))));
  const running = t.made.loginAgent('codex'); await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(t.made.pending, true); assert.deepEqual(await t.made.loginAgent('claude'), { ok: false, code: 'busy' });
  await t.made.cancelAgentLogin(); assert.deepEqual(await running, { ok: true, value: 'not_installed' }); assert.deepEqual(t.log, []);
});
test('Only the fixed official installers run, without API keys', windows, async () => {
  for (const [kind, url] of [['claude', 'https://claude.ai/install.ps1'], ['codex', 'https://chatgpt.com/codex/install.ps1']] as const) {
    let calls = 0;
    await installCli(kind, new AbortController().signal, async (command, args, options) => {
      calls++; assert.match(command.file, /System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i); assert.ok(args.at(-1)!.includes(`irm '${url}' | iex`));
      assert.equal(options.env.CODEX_NON_INTERACTIVE, '1'); assert.ok(!Object.keys(options.env).some((name) => /API_KEY|TOKEN/i.test(name)));
      return { stdout: '', stderr: '', code: 0 };
    }, { ...process.env, OPENAI_API_KEY: 'secret', ANTHROPIC_API_KEY: 'secret' });
    assert.equal(calls, 1);
  }
  await assert.rejects(installCli('codex', new AbortController().signal, async () => ({ stdout: '', stderr: 'offline', code: 1 })), code('EXECUTION_FAILED'));
});
test('A Codex from the official installer is looked for, and an unsigned or misplaced file is never accepted', windows, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'codex-standalone-'));
  try {
    const environment = { ...process.env, APPDATA: path.join(root, 'roaming'), LOCALAPPDATA: path.join(root, 'local'), CODEX_HOME: path.join(root, 'home') };
    await assert.rejects(findCodex(environment), code('CLI_NOT_INSTALLED'));
    const release = path.join(root, 'home/packages/standalone/releases/0.180.0-x86_64-pc-windows-msvc/bin'); await mkdir(release, { recursive: true });
    await writeFile(path.join(release, 'codex.exe'), 'MZ-fake-never-execute');
    const visible = path.join(root, 'local/Programs/OpenAI/Codex'); await mkdir(visible, { recursive: true });
    await symlink(release, path.join(visible, 'bin'), 'junction');
    await assert.rejects(findCodex(environment), code('CLI_UNTRUSTED'), 'Right place, no signature.');
    await assert.rejects(findCodex({ ...environment, CODEX_HOME: path.join(root, 'elsewhere') }), code('CLI_UNTRUSTED'), 'Not one of the installer\'s releases.');
  } finally { await rm(root, { recursive: true, force: true }); }
});
