import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { taskTimeoutMs } from '../src/domain/agent-loop.ts';
import type { AgentUsage, ModelChoice, Permission } from '../src/domain/agent-loop.ts';
import { ProviderError } from '../src/providers/provider-error.ts';
import type { ExecutionResult } from './agent-loop.ts';
import { signedBy } from './codex-installation.ts';
import { limitFromEvents, resetTime, UsageLimitError } from './usage-limit.ts';
import { runCliProcess } from './codex-process.ts';
import type { CliCommand, CliExit, CliRunner } from './codex-process.ts';

/** Explicit allowlist: API keys, tokens, provider/base-URL overrides and Node hooks are never inherited. */
export function claudeEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const allowed = ['SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'OS', 'USERPROFILE', 'USERNAME', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA',
    'PROGRAMDATA', 'ProgramFiles', 'ProgramFiles(x86)', 'TEMP', 'TMP', 'HOME', 'USER', 'SHELL', 'LANG', 'TMPDIR', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_GIT_BASH_PATH'];
  const env: NodeJS.ProcessEnv = {};
  for (const name of [...allowed, 'PATH']) {
    const key = Object.keys(source).find((key) => key.toLowerCase() === name.toLowerCase());
    if (key && source[key]) env[name] = source[key];
  }
  // Relative entries would resolve inside the selected project.
  env.PATH = (env.PATH ?? '').split(path.delimiter).filter((entry) => path.isAbsolute(entry)).join(path.delimiter);
  return env;
}

export async function findClaude(environment: NodeJS.ProcessEnv = process.env): Promise<CliCommand> {
  const env = claudeEnvironment(environment);
  if (process.platform !== 'win32') {
    for (const directory of env.PATH!.split(path.delimiter)) {
      try { const file = await realpath(path.join(directory, 'claude')); if ((await stat(file)).isFile()) return { file, prefix: [] }; } catch { /* next */ }
    }
    throw new ProviderError('CLI_NOT_INSTALLED');
  }
  // Official native installer first, then the official per-user npm package. Never a PATH .cmd/.ps1 shim.
  const npmRoot = env.APPDATA && path.join(env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code');
  const candidates = [env.USERPROFILE && path.join(env.USERPROFILE, '.local', 'bin', 'claude.exe'), npmRoot && path.join(npmRoot, 'bin', 'claude.exe')];
  for (const candidate of candidates) {
    if (!candidate) continue;
    let file: string;
    try { file = await realpath(candidate); if (!(await stat(file)).isFile()) continue; } catch { continue; }
    if (npmRoot && candidate.startsWith(npmRoot)) {
      try { if (JSON.parse(await readFile(path.join(npmRoot, 'package.json'), 'utf8')).name !== '@anthropic-ai/claude-code') throw new Error(); }
      catch { throw new ProviderError('CLI_UNTRUSTED'); }
    }
    if (!await signedBy(file, 'Anthropic, PBC', env).catch(() => false)) throw new ProviderError('CLI_UNTRUSTED');
    return { file, prefix: [] };
  }
  throw new ProviderError('CLI_NOT_INSTALLED');
}

// dontAsk denies whatever is not listed in --allowedTools. acceptEdits is not used:
// it also auto-approves file-system commands such as rm and mv.
// --restricted ignores user/project settings (their allow rules, hooks and env included)
// and confines the file tools to the working directory.
const common = ['-p', '--output-format', 'json', '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
  '--restricted', '--strict-mcp-config', '--disable-slash-commands', '--no-chrome', '--no-session-persistence'] as const;
const readTools = ['Read', 'Glob', 'Grep'];
const fileTools = [...readTools, 'Edit', 'Write'];
const shellTools = process.platform === 'win32' ? ['Bash', 'PowerShell'] : ['Bash'];

const modelArgs = ({ model, effort }: ModelChoice) => [...(model ? ['--model', model] : []), '--effort', effort];
export const directorArgs = (choice: ModelChoice, rules: string, schema: object): string[] => [...common, ...modelArgs(choice), '--safe-mode', '--tools', '',
  '--system-prompt', rules, '--json-schema', JSON.stringify(schema)];
/**
 * Asks only for the usage windows. Only the `stream-json` output carries them, so a limit met in a normal run is asked about once more this way.
 * At a limit the request is refused and uses nothing; otherwise it is a one-word exchange with no tools.
 */
export const limitProbeArgs = (model: string): string[] => [...common.map((part) => part === 'json' ? 'stream-json' : part), '--verbose', ...modelArgs({ model, effort: 'low' }),
  '--safe-mode', '--tools', '', '--system-prompt', 'Reply with the single word: ok'];

/**
 * read: the editing tools do not exist. edit: files only. commands: also the listed commands.
 * Without an allowed command the shell tools do not exist at all, not even for read-only commands.
 */
export function executorArgs(session: string, choice: ModelChoice, permission: Permission, commands: readonly string[]): string[] {
  const shells = permission === 'commands' && commands.length ? shellTools : [];
  const files = permission === 'read' ? readTools : fileTools;
  return [...common, ...modelArgs(choice), '--tools', [...files, ...shells].join(','),
    '--allowedTools', [...files, ...shells.flatMap((shell) => commands.map((command) => `${shell}(${command})`))].join(','),
    '--session-id', session];
}
const requiredOptions = ['--print', '--output-format', '--permission-mode', '"dontAsk"', '--permission-prompts', '--restricted', '--strict-mcp-config',
  '--disable-slash-commands', '--no-chrome', '--safe-mode', '--no-session-persistence', '--tools', '--allowedTools', '--system-prompt', '--json-schema', '--session-id', '--effort', '--model'];

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Validates the single `--output-format json` result. Raw diagnostics never leave this function. */
export function parseClaudeResult({ stdout, stderr, code }: CliExit): Record<string, unknown> {
  let data: unknown;
  try { data = JSON.parse(stdout); } catch { /* classified below */ }
  const parsed = object(data) && data.type === 'result' ? data : undefined;
  if (code === 0 && parsed?.is_error === false && parsed.subtype === 'success') return parsed;
  if (code === 0 && !parsed) throw new ProviderError('CLI_OUTPUT_INVALID');
  const text = `${parsed ? parsed.result ?? '' : stdout}\n${stderr}`;
  if (parsed?.api_error_status === 429 || /(usage|session|weekly|rate|hit your)[ _-]?limit|limit (reached|exceeded)|hit your .{0,30}limit/i.test(text)) throw new UsageLimitError(resetTime(text));
  if (parsed?.api_error_status === 401 || /not logged in|\/login|authenticat|unauthorized|oauth token/i.test(text)) throw new ProviderError('CLI_LOGIN_REQUIRED');
  if (parsed?.api_error_status === 404 || /issue with the selected model/i.test(text)) throw new ProviderError('CLI_MODEL_UNAVAILABLE');
  if (/unknown option|unexpected argument/i.test(stderr)) throw new ProviderError('CLI_OPTIONS_INVALID');
  throw new ProviderError('EXECUTION_FAILED');
}

/** Missing or malformed counts are left out rather than guessed. */
export function claudeUsage(result: Record<string, unknown>): AgentUsage | undefined {
  if (!object(result.usage)) return undefined;
  const { input_tokens, cache_creation_input_tokens = 0, cache_read_input_tokens = 0, output_tokens } = result.usage;
  const counts = [input_tokens, cache_creation_input_tokens, cache_read_input_tokens, output_tokens];
  if (!counts.every((count) => Number.isSafeInteger(count) && (count as number) >= 0)) return undefined;
  return { input: (input_tokens as number) + (cache_creation_input_tokens as number) + (cache_read_input_tokens as number), output: output_tokens as number, cached: cache_read_input_tokens as number };
}

export function denialLabels(value: unknown): string[] {
  if (!Array.isArray(value)) throw new ProviderError('CLI_OUTPUT_INVALID');
  const labels = value.map((item) => {
    if (!object(item) || typeof item.tool_name !== 'string') throw new ProviderError('CLI_OUTPUT_INVALID');
    const input = object(item.tool_input) ? item.tool_input : {};
    const target = [input.command, input.file_path, input.path].find((part) => typeof part === 'string') as string | undefined;
    return `${item.tool_name}${target ? `(${target})` : ''}`.replace(/\s+/g, ' ').slice(0, 300).toWellFormed();
  });
  return [...new Set(labels)].slice(0, 20);
}

export interface ClaudeOptions {
  discover?: () => Promise<CliCommand>; run?: CliRunner; environment?: NodeJS.ProcessEnv; directorTimeoutMs?: number; executorTimeoutMs?: number;
}
export class ClaudeCode {
  readonly #env: NodeJS.ProcessEnv;
  readonly #discover: () => Promise<CliCommand>;
  readonly #run: CliRunner;
  readonly #directorTimeout: number;
  readonly #executorTimeout?: number;
  constructor(options: ClaudeOptions = {}) {
    this.#env = claudeEnvironment(options.environment ?? process.env);
    this.#discover = options.discover ?? (() => findClaude(this.#env));
    this.#run = options.run ?? runCliProcess;
    this.#directorTimeout = options.directorTimeoutMs ?? 3 * 60_000;
    this.#executorTimeout = options.executorTimeoutMs;
  }
  // Metadata only. Runs before every model call, so a changed login or update is noticed.
  private async inspect(cwd: string, signal: AbortSignal): Promise<CliCommand> {
    const command = await this.#discover();
    const options = { cwd, env: this.#env, signal, timeoutMs: 30_000, stdoutLimit: 131_072, stderrLimit: 16_384 };
    const [version, help, auth] = await Promise.all([this.#run(command, ['--version'], options), this.#run(command, ['--help'], options),
      this.#run(command, ['auth', 'status', '--json'], options)]);
    if (version.code !== 0 || !/^\d+\.\d+\.\d+ \(Claude Code\)$/.test(version.stdout.trim())
      || help.code !== 0 || !requiredOptions.every((option) => help.stdout.includes(option))) throw new ProviderError('CLI_UNSUPPORTED');
    let status: unknown;
    try { status = JSON.parse(auth.stdout); } catch { throw new ProviderError('CLI_AUTH_FAILED'); }
    if (!object(status) || status.loggedIn !== true) throw new ProviderError('CLI_LOGIN_REQUIRED');
    // claude.ai: browser sign-in. oauth_token: `claude setup-token`, which also requires a subscription.
    if (status.apiProvider !== 'firstParty' || status.apiKeySource || (status.authMethod !== 'claude.ai' && status.authMethod !== 'oauth_token')) throw new ProviderError('CLI_API_AUTH');
    return command;
  }
  private async isolated<T>(work: (cwd: string) => Promise<T>): Promise<T> {
    const cwd = await mkdtemp(path.join(tmpdir(), 'seohokim-claude-'));
    try { return await work(cwd); } finally { await rm(cwd, { recursive: true, force: true }); }
  }
  /** Metadata only. Resolves when the subscription sign-in is usable. */
  async account(signal: AbortSignal): Promise<void> { await this.isolated((cwd) => this.inspect(cwd, signal)); }
  /** Starts the official browser sign-in. The CLI alone receives and stores the credentials. */
  login(signal: AbortSignal): Promise<void> {
    return this.isolated(async (cwd) => {
      const result = await this.#run(await this.#discover(), ['auth', 'login', '--claudeai'], { cwd, env: this.#env, signal, keepInputOpen: true, timeoutMs: 5 * 60_000 });
      if (result.code !== 0) throw new ProviderError('CLI_LOGIN_REQUIRED');
    });
  }
  /** Director: no tools, no session, an empty directory instead of the project. */
  direct(input: string, rules: string, schema: object, choice: ModelChoice, signal: AbortSignal): Promise<{ answer: unknown; usage?: AgentUsage }> {
    return this.isolated(async (cwd) => {
      const command = await this.inspect(cwd, signal);
      const result = await this.limited(command, choice.model, signal, async () => parseClaudeResult(await this.#run(command, directorArgs(choice, rules, schema), { cwd, env: this.#env, signal, input, timeoutMs: this.#directorTimeout })));
      return { answer: result.structured_output, usage: claudeUsage(result) };
    });
  }
  /**
   * A usage limit is reported with the reset time of the window that refused, read from the CLI's own figures.
   * The time in the error text is the fallback, and no time at all is a valid answer.
   */
  private async limited<T>(command: CliCommand, model: string, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (cause) {
      if (!(cause instanceof UsageLimitError) || signal.aborted) throw cause;
      const known = await this.isolated(async (cwd) => limitFromEvents((await this.#run(command, limitProbeArgs(model),
        { cwd, env: this.#env, signal, input: 'ok', timeoutMs: 60_000 })).stdout)).catch(() => ({} as ReturnType<typeof limitFromEvents>));
      if (signal.aborted) throw new ProviderError('CANCELLED');
      throw new UsageLimitError(known.resetAt ?? cause.resetAt, known.window);
    }
  }
  async execute(project: string, input: string, noReport: string, choice: ModelChoice & { minutes: number; permission: Permission }, commands: readonly string[], signal: AbortSignal): Promise<ExecutionResult> {
    const command = await this.isolated((cwd) => this.inspect(cwd, signal));
    const session = randomUUID();
    const result = await this.limited(command, choice.model, signal, async () => parseClaudeResult(await this.#run(command, executorArgs(session, choice, choice.permission, commands),
      { cwd: project, env: this.#env, signal, input, timeoutMs: this.#executorTimeout ?? taskTimeoutMs(choice.minutes), stdoutLimit: 4 * 1_048_576 })));
    if (result.session_id !== session || typeof result.result !== 'string') throw new ProviderError('CLI_OUTPUT_INVALID');
    const denials = denialLabels(result.permission_denials);
    if (!result.result.trim() && !denials.length) throw new ProviderError('CLI_OUTPUT_INVALID');
    return { report: result.result.trim() || noReport, denials, usage: claudeUsage(result) };
  }
}
