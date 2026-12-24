import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DirectorKind } from '../src/domain/agent-loop.ts';
import { ProviderError } from '../src/providers/provider-error.ts';
import { claudeEnvironment } from './claude-code.ts';
import { runCliProcess } from './codex-process.ts';
import type { CliRunner } from './codex-process.ts';

/** The vendors' own Windows installers: per user, no administrator rights, no Node.js. Fixed here; never taken from the renderer. */
const installers: Record<DirectorKind, string> = { claude: 'https://claude.ai/install.ps1', codex: 'https://chatgpt.com/codex/install.ps1' };

/**
 * Installs or updates an official CLI. Runs only when the user presses the button.
 * Success here is not proof: the caller checks the installed file, its signature and its version afterwards.
 */
export async function installCli(kind: DirectorKind, signal: AbortSignal, run: CliRunner = runCliProcess, environment: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (process.platform !== 'win32') throw new ProviderError('CLI_NOT_INSTALLED');
  // The same allowlist as the CLIs (no API keys), plus what the installers read.
  const env: NodeJS.ProcessEnv = { ...claudeEnvironment(environment), CODEX_NON_INTERACTIVE: '1' };
  for (const name of ['PROCESSOR_ARCHITECTURE', 'CODEX_HOME']) if (environment[name]) env[name] = environment[name];
  const cwd = await mkdtemp(path.join(tmpdir(), 'seohokim-install-'));
  try {
    const script = `$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; irm '${installers[kind]}' | iex`;
    const result = await run({ file: path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), prefix: [] },
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { cwd, env, signal, timeoutMs: 15 * 60_000, stdoutLimit: 4 * 1_048_576, stderrLimit: 1_048_576 });
    if (result.code !== 0) throw new ProviderError('EXECUTION_FAILED');
  } finally { await rm(cwd, { recursive: true, force: true }).catch(() => {}); }
}
