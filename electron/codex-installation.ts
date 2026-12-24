import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { ProviderError } from '../src/providers/provider-error.ts';
import { codexEnvironment, runCliProcess } from './codex-process.ts';
import type { CliCommand } from './codex-process.ts';

export const CODEX_VERSION = '0.179.0';
/** The verified version or newer. Every check still validates options and the strict configuration. */
export function supportedCodex(version: unknown): version is string {
  const parts = typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version) ? version.split('.').map(Number) : undefined;
  const minimum = CODEX_VERSION.split('.').map(Number);
  if (!parts) return false;
  const index = parts.findIndex((part, position) => part !== minimum[position]);
  return index < 0 || parts[index]! > minimum[index]!;
}

// Verifying a CLI of several hundred megabytes can take longer than ten seconds. A verified
// file is not hashed again while its identity, size and modification time stay the same.
const verified = new Set<string>();
export async function signedBy(file: string, signer: 'OpenAI OpCo, LLC' | 'Anthropic, PBC', environment: NodeJS.ProcessEnv): Promise<boolean> {
  const { dev, ino, size, mtimeMs } = await stat(file);
  const key = JSON.stringify([file, signer, dev, ino, size, mtimeMs]);
  if (verified.has(key)) return true;
  const literal = file.replaceAll("'", "''");
  const script = `$s=Get-AuthenticodeSignature -LiteralPath '${literal}'; if ($s.Status -eq 'Valid' -and $s.SignerCertificate.Subject -match '^CN="?${signer}"?,') { [Console]::Write('TRUSTED') } else { exit 1 }`;
  const result = await runCliProcess({ file: path.join(environment.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), prefix: [] },
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { cwd: path.dirname(file), env: codexEnvironment(environment), timeoutMs: 90_000, stdoutLimit: 1024, stderrLimit: 4096 });
  const trusted = result.code === 0 && result.stdout === 'TRUSTED';
  if (trusted) verified.add(key);
  return trusted;
}

// Deliberately narrow: the official per-user npm package or OpenAI's own Windows installer, native x64 binary.
// Never execute PATH .cmd/.ps1 shims, a renderer path, or an arbitrary fallback executable.
export async function findCodex(environment: NodeJS.ProcessEnv = process.env): Promise<CliCommand> {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new ProviderError('CLI_NOT_INSTALLED');
  try { return await findNpmCodex(environment); }
  catch (cause) {
    // An npm copy that is missing or too old does not hide a usable one from the official installer.
    const standalone = await findStandaloneCodex(environment);
    if (standalone) return standalone;
    throw cause;
  }
}

/** The installer links %LOCALAPPDATA%\Programs\OpenAI\Codex\bin to a release under CODEX_HOME. The version is checked when it runs. */
async function findStandaloneCodex(environment: NodeJS.ProcessEnv): Promise<CliCommand | undefined> {
  const home = environment.CODEX_HOME || (environment.USERPROFILE && path.join(environment.USERPROFILE, '.codex'));
  if (!environment.LOCALAPPDATA || !home) return undefined;
  let file: string;
  try {
    file = await realpath(path.join(environment.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'));
    if (!(await stat(file)).isFile()) return undefined;
  } catch { return undefined; }
  try {
    const releases = await realpath(path.join(home, 'packages', 'standalone', 'releases'));
    if (!file.toLowerCase().startsWith(`${releases.toLowerCase()}${path.sep}`) || !await signedBy(file, 'OpenAI OpCo, LLC', environment)) throw new Error();
  } catch { throw new ProviderError('CLI_UNTRUSTED'); }
  return { file, prefix: [] };
}

async function findNpmCodex(environment: NodeJS.ProcessEnv): Promise<CliCommand> {
  if (!environment.APPDATA) throw new ProviderError('CLI_NOT_INSTALLED');
  const root = path.join(environment.APPDATA, 'npm', 'node_modules', '@openai', 'codex');
  let pkg;
  try { pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')); }
  catch { throw new ProviderError('CLI_NOT_INSTALLED'); }
  if (pkg.name !== '@openai/codex' || pkg.repository?.url !== 'git+https://github.com/openai/codex.git') throw new ProviderError('CLI_UNTRUSTED');
  if (!supportedCodex(pkg.version)) throw new ProviderError('CLI_UNSUPPORTED');
  const file = path.join(root, 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe');
  try {
    if ((await realpath(file)).toLowerCase() !== file.toLowerCase() || !(await stat(file)).isFile()) throw new Error();
    const platform = JSON.parse(await readFile(path.join(root, 'node_modules', '@openai', 'codex-win32-x64', 'package.json'), 'utf8'));
    if (platform.name !== '@openai/codex' || platform.version !== `${pkg.version}-win32-x64`) throw new Error();
    // A package label alone is insufficient. Verify Windows Authenticode trust and signer.
    if (!await signedBy(file, 'OpenAI OpCo, LLC', environment)) throw new Error();
  } catch { throw new ProviderError('CLI_UNTRUSTED'); }
  return { file, prefix: [] };
}
