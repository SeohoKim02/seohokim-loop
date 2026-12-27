import { lstat, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { REMOVAL_MAX } from '../src/domain/agent-loop.ts';
import type { RemovalItem } from '../src/domain/agent-loop.ts';
import { gitIn } from './agent-project.ts';

/** Folders a tool can usually make again. A name proves nothing: the user decides about each one. */
const regenerable = new Set(['node_modules', '.next', '.nuxt', '.turbo', '.parcel-cache', '__pycache__', '.venv', 'venv', '.pytest_cache', '.mypy_cache', '.gradle', 'dist', 'build', 'out', 'target', 'coverage']);
interface Measure { bytes: number; newest: number; partial: boolean; repositories: string[] }
interface Walk { deadline: number; signal?: AbortSignal; found?: (directory: string, measure: Measure) => void; big?: (target: string, measure: Measure) => void }
const BIG = 200e6;

/** Sizes without running a command or opening a file. Links are never followed. */
async function measure(directory: string, walk: Walk, inside = false): Promise<Measure> {
  walk.signal?.throwIfAborted();
  const total: Measure = { bytes: 0, newest: 0, partial: false, repositories: [] };
  if (Date.now() > walk.deadline) return { ...total, partial: true };
  let entries; try { entries = await readdir(directory, { withFileTypes: true }); } catch { return { ...total, partial: true }; }
  const matched = !inside && regenerable.has(path.basename(directory));
  if (entries.some((entry) => entry.name === '.git')) total.repositories.push(directory);
  const files = entries.filter((entry) => entry.isFile());
  for (let n = 0; n < files.length; n += 64) for (const [at, found] of (await Promise.all(files.slice(n, n + 64).map((entry) => lstat(path.join(directory, entry.name)).catch(() => undefined))))
    .entries()) {
    if (!found) { total.partial = true; continue; }
    if (found.size >= BIG) walk.big?.(path.join(directory, files[n + at]!.name), { bytes: found.size, newest: found.mtimeMs, partial: false, repositories: [] });
    total.bytes += found.size; total.newest = Math.max(total.newest, found.mtimeMs);
  }
  for (const entry of entries) if (entry.isDirectory()) {
    const child = await measure(path.join(directory, entry.name), walk, inside || matched);
    if (child.bytes >= BIG) walk.big?.(path.join(directory, entry.name), child);
    total.bytes += child.bytes; total.newest = Math.max(total.newest, child.newest); total.partial ||= child.partial; total.repositories.push(...child.repositories);
  }
  if (matched) walk.found?.(directory, total);
  return total;
}
/** "dirty": something exists only here (uncommitted, stashed or unpushed), or git could not tell. */
async function gitState(repository: string, signal?: AbortSignal): Promise<'clean' | 'dirty'> {
  try {
    const git = await gitIn(repository, signal);
    if (!git) return 'dirty';
    for (const args of [['status', '--porcelain'], ['stash', 'list'], ['log', '--branches', 'HEAD', '--not', '--remotes', '--oneline', '-1']]) {
      const { code, stdout } = await git(...args);
      if (code !== 0 || stdout.trim()) return 'dirty';
    }
    return 'clean';
  } catch { signal?.throwIfAborted(); return 'dirty'; }
}
/** Something inside a repository that git has no copy of, or that differs from it. Ignored files do not count: they are usually made again. */
async function uncommitted(target: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const git = await gitIn(path.dirname(target), signal);
    if (!git || (await git('rev-parse', '--is-inside-work-tree')).stdout.trim() !== 'true') return false;
    const { code, stdout } = await git('status', '--porcelain', '--', target);
    return code !== 0 || !!stdout.trim();
  } catch { signal?.throwIfAborted(); return true; }
}
async function pooled<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []; let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (next < items.length) { const index = next++; results[index] = await work(items[index]!); } }));
  return results;
}
const size = ({ bytes, partial }: Measure) => `${partial ? '>=' : ''}${bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)}GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)}MB` : `${Math.ceil(bytes / 1e3)}KB`}`;
const slashed = (root: string, target: string) => path.relative(root, target).split(path.sep).join('/').toWellFormed();
function fit(lines: string[], max: number): string {
  const kept: string[] = []; let length = 0;
  for (const line of lines) { if ((length += line.length + 1) > max) break; kept.push(line); }
  return [...kept, ...(kept.length < lines.length ? [`+${lines.length - kept.length} smaller`] : [])].join('\n');
}

/** What the folder holds, biggest first: size, last change and git state. Short, because the director pays for it in each round. */
export async function surveyFolder(root: string, signal?: AbortSignal, budgetMs = 15_000): Promise<string> {
  const deadline = Date.now() + budgetMs; const parts: { target: string; found: Measure }[] = [];
  const large: typeof parts = [];
  const walk: Walk = { deadline, signal, big: (target, found) => large.push({ target, found }),
    // Tiny ones are not worth the tokens.
    found: (target, found) => { if (found.bytes >= 1e6) parts.push({ target, found }); } };
  const entries = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.name !== '.git' && (entry.isDirectory() || entry.isFile()));
  const rows = await pooled(entries, async (entry) => {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) { const found = await measure(target, walk); return { entry, target, found, git: found.repositories.includes(target) && Date.now() < deadline ? await gitState(target, signal) : undefined }; }
    const file = await lstat(target).catch(() => undefined);
    return { entry, target, git: undefined, found: { bytes: file?.size ?? 0, newest: file?.mtimeMs ?? 0, partial: !file, repositories: [] } };
  });
  const biggest = <T extends { found: Measure }>(list: T[]) => list.sort((a, b) => b.found.bytes - a.found.bytes);
  const top = biggest(rows).map(({ entry, target, found, git }) => `${slashed(root, target)}${entry.isDirectory() ? '/' : ''} ${size(found)}${found.newest ? ` ${new Date(found.newest).toISOString().slice(0, 10)}` : ''}${git ? ` git:${git}` : ''}`);
  const again = biggest(parts).map(({ target, found }) => `${slashed(root, target)}/ ${size(found)}`);
  const deep = biggest(large).map(({ target, found }) => `${slashed(root, target)} ${size(found)}`);
  return `${fit(top, 2_000)}${deep.length ? `\nBiggest further inside:\n${fit(deep, 1_200)}` : ''}${again.length ? `\nOften regenerable:\n${fit(again, 1_000)}` : ''}`;
}

/** The real path of something inside the folder. Undefined for the folder itself, anything outside, a link, or git's own data. */
export async function insideFolder(root: string, relative: unknown): Promise<string | undefined> {
  if (typeof relative !== 'string' || !relative.trim() || relative.length > 1_000 || relative.includes('\0') || path.isAbsolute(relative)) return undefined;
  const target = path.resolve(root, relative); const inner = path.relative(root, target);
  if (!inner || path.isAbsolute(inner)) return undefined;
  const parts = inner.split(path.sep);
  if (parts[0] === '..' || parts.some((part) => part.toLowerCase() === '.git')) return undefined;
  try {
    const found = await lstat(target);
    if (!found.isFile() && !found.isDirectory()) return undefined;
    // A link anywhere on the way would lead out of the folder. The real path also gives the real spelling of the name.
    const real = await realpath(target);
    return real.toLowerCase() === target.toLowerCase() ? real : undefined;
  } catch { return undefined; }
}
/** Checks what an AI proposes to remove. Only what really exists inside the folder is ever offered to the user. */
export async function describeRemoval(root: string, paths: readonly string[], signal?: AbortSignal, budgetMs = 15_000): Promise<RemovalItem[]> {
  const deadline = Date.now() + budgetMs;
  const targets = [...new Set(await pooled(paths.slice(0, REMOVAL_MAX), (item) => insideFolder(root, item)))].filter((target) => target !== undefined);
  const outer = targets.filter((target) => !targets.some((other) => other !== target && target.startsWith(other + path.sep)));
  const items = await pooled(outer, async (target): Promise<RemovalItem> => {
    const file = await lstat(target); const directory = file.isDirectory();
    const found = directory ? await measure(target, { deadline, signal }) : { bytes: file.size, newest: file.mtimeMs, partial: false, repositories: [] };
    // Unseen parts could hold a repository, so they count as not safe.
    const states = found.repositories.length > 10 ? ['dirty' as const] : await pooled(found.repositories, (repository) => gitState(repository, signal));
    return { path: slashed(root, target), directory, bytes: found.bytes, partial: found.partial, unsaved: found.partial || states.includes('dirty') || await uncommitted(target, signal) };
  });
  return items.sort((a, b) => b.bytes - a.bytes);
}
