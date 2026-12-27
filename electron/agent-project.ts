import { mkdir, readdir, realpath, rmdir, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import type { ProjectWarning } from '../src/application/agent-ipc.ts';
import { claudeEnvironment } from './claude-code.ts';
import { runCliProcess } from './codex-process.ts';

export interface GitState { changedFiles: number; warnings: ProjectWarning[]; status: string }

const pad = (value: number) => String(value).padStart(2, '0');
/** A new, empty folder for one run, named after the time so the user can find it. */
export async function createWorkFolder(root: string, time = new Date()): Promise<string> {
  await mkdir(root, { recursive: true });
  const name = `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())} ${pad(time.getHours())}-${pad(time.getMinutes())}-${pad(time.getSeconds())}`;
  for (let n = 1; ; n++) {
    const directory = path.join(root, n === 1 ? name : `${name} (${n})`);
    // Never an existing folder: it could hold someone's files.
    try { await mkdir(directory); return await realpath(directory); }
    catch (cause) { if ((cause as NodeJS.ErrnoException).code !== 'EEXIST' || n >= 50) throw cause; }
  }
}
/** Removes the folder only when it is empty; rmdir refuses anything else. */
export const removeIfEmpty = (directory: string): Promise<void> => rmdir(directory).catch(() => {});
export const isFolder = (directory: string): Promise<boolean> => stat(directory).then((found) => found.isDirectory(), () => false);
/** The files of a folder that started empty: all of them are the run's own work. */
export async function listWork(directory: string, signal?: AbortSignal): Promise<string> {
  const files: string[] = []; const folders = [''];
  for (let folder = folders.shift(); folder !== undefined && files.length < 60; folder = folders.shift()) {
    signal?.throwIfAborted();
    for (const entry of await readdir(path.join(directory, folder), { withFileTypes: true })) {
      const name = folder ? `${folder}/${entry.name}` : entry.name;
      if (!entry.isDirectory()) files.push(`?? ${name.toWellFormed()}`);
      else if (entry.name !== 'node_modules' && entry.name !== '.git') folders.push(name);
    }
  }
  return files.slice(0, 60).join('\n').slice(0, 3_000);
}

// Resolve git ourselves: Windows would otherwise search the working directory first.
async function findGit(env: NodeJS.ProcessEnv): Promise<string | undefined> {
  for (const directory of env.PATH!.split(path.delimiter)) {
    const file = path.join(directory, process.platform === 'win32' ? 'git.exe' : 'git');
    try { if ((await stat(file)).isFile()) return file; } catch { /* next */ }
  }
  return undefined;
}
/** Runs git in a folder. Undefined without git. Nothing it does here changes a file. */
export async function gitIn(project: string, signal?: AbortSignal) {
  const env = { ...claudeEnvironment(process.env), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
  const file = await findGit(env);
  if (!file) return undefined;
  return (...args: string[]) => runCliProcess({ file, prefix: [] }, ['-C', project, '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false', ...args],
    { cwd: tmpdir(), env, signal, timeoutMs: 20_000, stdoutLimit: 8 * 1_048_576 });
}
export async function readGitState(project: string, signal?: AbortSignal): Promise<GitState> {
  const git = await gitIn(project, signal);
  if (!git) return { changedFiles: 0, warnings: ['git_unavailable'], status: '' };
  const inside = await git('rev-parse', '--is-inside-work-tree');
  if (inside.code !== 0 || inside.stdout.trim() !== 'true') return { changedFiles: 0, warnings: ['not_git'], status: '' };
  const status = await git('status', '--porcelain', '--untracked-files=all', '--', '.');
  if (status.code !== 0) return { changedFiles: 0, warnings: ['git_unavailable'], status: '' };
  const lines = status.stdout.split('\n').filter(Boolean);
  return { changedFiles: lines.length, warnings: lines.length ? ['dirty'] : [], status: lines.slice(0, 60).join('\n').slice(0, 3_000) };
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
