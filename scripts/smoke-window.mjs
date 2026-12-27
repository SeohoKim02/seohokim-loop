import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { _electron } from 'playwright-core';

export const background = process.argv.includes('--background');
/** Resolves once the control can be used. A finished run is stored first, and that takes longer on a slow machine. */
export async function enabled(locator, timeoutMs = 15_000) {
  for (const end = Date.now() + timeoutMs; !(await locator.isEnabled());) {
    if (Date.now() > end) throw new Error('The control stayed disabled.');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
/** Everything the preload script exposes to the page, and nothing else. */
export const bridgeMethods = ['cancelExecution', 'deleteHistory', 'executeProvider', 'exportMarkdown', 'getConfiguration', 'getHistory', 'listHistory', 'listProviders', 'removeConfiguration',
  'saveConfiguration', 'saveHistory', 'selectOllamaModel', 'selectTextFiles', 'testConnection',
  'answerAgent', 'cancelAgentLogin', 'clearAgentProject', 'getAgentAccounts', 'getAgentState', 'loginAgent', 'moveAgent', 'openAgentFolder', 'removeAgentFiles', 'resumeAgent', 'retryAgentSave', 'selectAgentProject', 'startAgent', 'stopAgent', 'updateAgent'].sort();

// The app opens on the agent loop. The older checks drive the Loop page, so their first window is taken there.
function onLoopPage(desktop, options) {
  if (options.startPage === 'agent') return desktop;
  const firstWindow = desktop.firstWindow.bind(desktop);
  const openLoop = (page) => page.getByRole('button', { name: 'Loop', exact: true }).click();
  desktop.firstWindow = async (...args) => {
    const page = await firstWindow(...args); const reload = page.reload.bind(page);
    page.reload = async (...options) => { const response = await reload(...options); await openLoop(page); return response; };
    await openLoop(page); return page;
  };
  return desktop;
}
export async function launchDesktop({ startPage, ...options }) { return onLoopPage(await launch(options), { startPage }); }

async function launch(options) {
  if (!background) return _electron.launch(options);
  const profileArg = options.args.find((arg) => arg.startsWith('--user-data-dir='));
  assert.ok(profileArg, 'Background smoke requires an isolated profile.');
  const entry = path.join(profileArg.slice('--user-data-dir='.length), 'hidden-smoke.cjs');
  const original = options.args[0] === options.cwd
    ? path.join(options.cwd, 'dist-electron/electron/main.cjs') : options.args[0];
  await writeFile(entry, `const electron = require('electron');
const { app, BrowserWindow } = electron;
const Module = require('node:module');
BrowserWindow.prototype.show = function () {};
BrowserWindow.prototype.showInactive = function () {};
BrowserWindow.prototype.focus = function () {};
app.on('browser-window-created', (_event, window) => window.webContents.setBackgroundThrottling(false));
// Hidden native windows can yield stale/blank pixels on Windows. Use Electron's
// supported offscreen renderer for smoke captures, preserving all security prefs.
const testingElectron = Object.create(electron);
Object.defineProperty(testingElectron, 'BrowserWindow', { value: new Proxy(BrowserWindow, {
  construct(target, [options]) { return new target({ ...options, webPreferences: { ...options.webPreferences, offscreen: true } }); }
}) });
const load = Module._load;
Module._load = function (name, ...args) { return name === 'electron' ? testingElectron : load.call(this, name, ...args); };
require(${JSON.stringify(original)});
Module._load = load;
`);
  return _electron.launch({ ...options, args: [entry, ...options.args.slice(1)] });
}

export async function captureDesktop(desktop, page, options) {
  if (!background) return page.screenshot(options);
  // Wait for a freshly rendered offscreen frame, not a stale native backing
  // surface. This captures the viewport and never shows or focuses a window.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const png = await desktop.evaluate(async ({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window.isVisible()) throw new Error('Background smoke window became visible.');
    const contents = window.webContents;
    const frame = () => new Promise((resolve, reject) => {
      const painted = (_event, _rect, image) => { clearTimeout(timer); resolve(image); };
      const timer = setTimeout(() => { contents.removeListener('paint', painted); reject(new Error('Hidden render timed out.')); }, 5000);
      contents.once('paint', painted);
      contents.invalidate();
    });
    // A frame painted while the page is being replaced can be empty. Such a frame is asked for again.
    let image; let dark = 0;
    for (let attempt = 0; attempt < 5 && dark < 300; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 300));
      image = await frame(); dark = 0;
      if (image.isEmpty()) continue;
      const pixels = image.toBitmap();
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 120 && pixels[i + 1] < 120 && pixels[i + 2] < 120) dark++;
    }
    if (image.isEmpty()) throw new Error('Hidden capture returned no pixels.');
    if (dark < 300) { const { width, height } = image.getSize(); throw new Error(`Hidden capture contains no readable content (${width}x${height}, ${dark} dark pixels).`); }
    if (window.isVisible()) throw new Error('Capture activated the window.');
    return image.toPNG().toString('base64');
  });
  const buffer = Buffer.from(png, 'base64');
  if (options.path) await writeFile(options.path, buffer);
  return buffer;
}
