// Runs the desktop checks of the earlier features one after another. A check that hangs is stopped and reported, and the rest still run.
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const checks = ['smoke.mjs', 'provider-smoke.mjs', 'settings-smoke.mjs', 'anthropic-smoke.mjs', 'collaboration-smoke.mjs', 'auto-smoke.mjs', 'auto-retry-smoke.mjs',
  'auto-fallback-smoke.mjs', 'parallel-smoke.mjs --background', 'export-smoke.mjs --background', 'history-resave-smoke.mjs --background', 'history-search-smoke.mjs --background',
  'attachments-smoke.mjs --background', 'attachments-smoke.mjs --pdf --background', 'cancellation-smoke.mjs', 'ollama-smoke.mjs --background'];
const limitMs = Number(process.env.SCREEN_LIMIT_MS ?? 240_000);
const only = process.argv.slice(2);

function run(check) {
  const [name, ...options] = check.split(' ');
  return new Promise((resolve) => {
    // The API log shows the step a failed or stopped check was at. It is printed only then.
    const child = spawn(process.execPath, [path.join(root, 'scripts', name), ...options], { cwd: root, env: { ...process.env, DEBUG: 'pw:api' }, stdio: ['ignore', 'pipe', 'pipe'] });
    const lines = []; let stopped = false;
    const collect = (chunk) => { lines.push(...String(chunk).split(/\r?\n/).filter(Boolean)); if (lines.length > 4000) lines.splice(0, lines.length - 2000); };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    const timer = setTimeout(() => {
      stopped = true;
      try { if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' }); else child.kill('SIGKILL'); } catch { child.kill('SIGKILL'); }
    }, limitMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      const passed = code === 0 && !stopped;
      const shown = passed ? lines.filter((line) => line.startsWith('PASS')) : lines.slice(-45);
      for (const line of shown) console.log(line.slice(0, 400));
      console.log(`SCREEN ${passed ? 'PASS' : stopped ? 'STOPPED' : 'FAIL'} ${check}`);
      resolve(passed);
    });
  });
}

let failed = 0;
for (const check of checks) if (!only.length || only.some((name) => check.startsWith(name))) failed += await run(check) ? 0 : 1;
process.exit(failed ? 1 : 0);
