import { realpath, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import type { ProjectWarning } from '../src/application/agent-ipc.ts';
import { claudeEnvironment } from './claude-code.ts';
import { runCliProcess } from './codex-process.ts';

export interface GitState { changedFiles: number; warnings: ProjectWarning[]; status: string }

// Resolve git ourselves: Windows would otherwise search the working directory first.
async function findGit(env: NodeJS.ProcessEnv): Promise<string | undefined> {
  for (const directory of env.PATH!.split(path.delimiter)) {
    const file = path.join(directory, process.platform === 'win32' ? 'git.exe' : 'git');
    try { if ((await stat(file)).isFile()) return file; } catch { /* next */ }
  }
  return undefined;
}
export async function readGitState(project: string, signal?: AbortSignal): Promise<GitState> {
  const env = { ...claudeEnvironment(process.env), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
  const file = await findGit(env);
  if (!file) return { changedFiles: 0, warnings: ['git_unavailable'], status: '' };
  const git = (...args: string[]) => runCliProcess({ file, prefix: [] }, ['-C', project, '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false', ...args],
    { cwd: tmpdir(), env, signal, timeoutMs: 20_000, stdoutLimit: 8 * 1_048_576 });
  const inside = await git('rev-parse', '--is-inside-work-tree');
  if (inside.code !== 0 || inside.stdout.trim() !== 'true') return { changedFiles: 0, warnings: ['not_git'], status: '' };
  const status = await git('status', '--porcelain', '--untracked-files=all', '--', '.');
  if (status.code !== 0) return { changedFiles: 0, warnings: ['git_unavailable'], status: '' };
  const lines = status.stdout.split('\n').filter(Boolean);
  return { changedFiles: lines.length, warnings: lines.length ? ['dirty'] : [], status: lines.slice(0, 200).join('\n').slice(0, 10_000) };
}
/** Accepts only an existing folder that is not a drive root or the whole home directory. */
export async function resolveProject(selected: string): Promise<string | undefined> {
  if (!path.isAbsolute(selected)) return undefined;
  const directory = await realpath(selected);
  const home = await realpath(homedir());
  const inside = path.relative(directory, home);
  // Also rejects parents of the home directory, such as C:\Users.
  if (!(await stat(directory)).isDirectory() || !inside || (!inside.startsWith('..') && !path.isAbsolute(inside))) return undefined;
  return directory === path.parse(directory).root ? undefined : directory;
}
