import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';
import { _electron } from 'playwright-core';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const artifacts = path.join(root, 'artifacts');
await mkdir(artifacts, { recursive: true });
const profile = await mkdtemp(path.join(tmpdir(), 'seohokim-loop-smoke-'));
const environment = { ...process.env };
delete environment.ELECTRON_RUN_AS_NODE;
// This default smoke is always offline, even in a configured developer shell.
for (const key of ['SEOHOKIM_LOOP_OPENAI_API_KEY', 'SEOHOKIM_LOOP_OPENAI_BASE_URL', 'SEOHOKIM_LOOP_OPENAI_MODEL']) delete environment[key];
const development = process.argv.includes('--dev');
const mode = development ? 'development' : 'production';
const server = development ? await (await import('vite')).createServer() : undefined;
await server?.listen();
const desktop = await _electron.launch({
  executablePath: electronPath,
  args: [root, ...(development ? ['--dev'] : []), `--user-data-dir=${profile}`],
  cwd: root,
  env: environment,
  timeout: 30_000,
}).catch(async (error) => {
  await server?.close();
  throw error;
});
const errors = [];
const consoleErrors = [];
const processLog = [];
desktop.process().stderr?.on('data', (data) => processLog.push(data.toString()));
desktop.process().stdout?.on('data', (data) => processLog.push(data.toString()));

try {
  const page = await desktop.firstWindow();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('crash', () => errors.push('Renderer process crashed.'));
  const heading = page.getByRole('heading', { name: '할 일을 적으면, Loop가 이어갑니다.' });
  await heading.waitFor();
  // Reload after attaching listeners so initial render errors are also checked.
  await page.reload();
  await heading.waitFor();
  await desktop.evaluate(async ({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (!window.isVisible()) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Desktop window did not become visible.')), 5_000);
        window.once('show', () => { clearTimeout(timer); resolve(); });
      });
    }
  });
  const preferences = await desktop.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    return { visible: window.isVisible(), ...window.webContents.getLastWebPreferences() };
  });
  assert.equal(preferences.visible, true, 'The real desktop window must be visible.');
  assert.equal(preferences.contextIsolation, true);
  assert.equal(preferences.nodeIntegration, false);
  assert.equal(preferences.sandbox, true);
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  assert.equal(await page.evaluate(() => typeof window.process), 'undefined');
  assert.deepEqual(await page.evaluate(() => Object.keys(window.seohoKimLoop).sort()), ['executeProvider', 'listProviders']);
  const connections = await page.evaluate(() => window.seohoKimLoop.listProviders());
  assert.equal(connections.ok, true);
  assert.equal(connections.value.find((provider) => provider.id === 'openai-compatible').configured, false);
  const providerChoice = page.getByRole('combobox', { name: '작업 Provider' });
  await providerChoice.locator('option[value="mock"]').waitFor({ state: 'attached' });
  assert.equal(await providerChoice.inputValue(), 'mock');
  assert.equal(await providerChoice.locator('option[value="openai-compatible"]').isDisabled(), true);

  const input = page.getByRole('textbox', { name: '새 작업' });
  const start = page.getByRole('button', { name: 'Start Loop', exact: true });
  assert.equal(await start.isDisabled(), true);
  await input.fill('   \n\t');
  assert.equal(await start.isDisabled(), true, 'Whitespace requests must be disabled.');
  assert.equal(await page.getByTestId('loop').count(), 0);
  await input.fill('전기차 시장을 조사해서 간단한 보고서를 만들어줘.');
  await page.screenshot({ path: path.join(artifacts, `${mode}-01-ready.png`), fullPage: true });

  await page.evaluate(() => {
    window.__loopSmokeEvents = [];
    const observer = new MutationObserver(() => {
      const loop = document.querySelector('[data-testid="loop"]');
      if (loop) window.__loopSmokeEvents.push({
        status: loop.getAttribute('data-status'),
        steps: [...document.querySelectorAll('[data-testid="step"]')].map((step) => step.getAttribute('data-status')),
      });
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-status'] });
  });

  await start.click();
  await page.locator('[data-testid="loop"][data-status="running"]').waitFor();
  assert.equal(await input.isDisabled(), true);
  assert.equal(await providerChoice.isDisabled(), true);
  assert.equal(await page.getByRole('button', { name: 'Loop 진행 중' }).isDisabled(), true);
  await page.screenshot({ path: path.join(artifacts, `${mode}-02-running.png`), fullPage: true });
  await page.locator('[data-testid="loop"][data-status="completed"]').waitFor({ timeout: 15_000 });
  const result = await page.getByTestId('final-result').innerText();
  assert.match(result, /전기차 시장/);
  assert.match(result, /Mock AI/);
  assert.equal(await page.locator('[data-testid="step"][data-status="completed"]').count(), 5);
  assert.equal(await input.isEnabled(), true);

  const transitions = await page.evaluate(() => window.__loopSmokeEvents);
  for (let step = 0; step < 5; step += 1) {
    assert.ok(transitions.some((event) => event.steps[step] === 'running'), `Step ${step + 1} must visibly run.`);
    assert.ok(transitions.some((event) => event.steps[step] === 'completed'), `Step ${step + 1} must complete.`);
  }
  for (const event of transitions) {
    assert.ok(event.steps.filter((status) => status === 'running').length <= 1);
  }
  await page.getByText('단계 결과 보기', { exact: true }).first().click();
  assert.equal(await page.locator('details[open]').count(), 1);
  await page.screenshot({ path: path.join(artifacts, `${mode}-03-completed.png`), fullPage: true });

  // Exercise the supported minimum window, long text, and a second request.
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(860, 640));
  const longRequest = `긴 요청 표시 확인 ${'아주긴텍스트'.repeat(45)}\n여러 줄의 요청도 확인합니다.`;
  await input.fill(longRequest);
  await start.click();
  await page.locator('[data-testid="loop"][data-status="running"]').waitFor();
  assert.equal(await page.getByTestId('final-result').count(), 0, 'The previous result must be cleared.');
  await page.locator('[data-testid="loop"][data-status="completed"]').waitFor({ timeout: 15_000 });
  assert.ok((await page.getByTestId('final-result').innerText()).includes(longRequest));
  const layout = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    contentWidth: document.documentElement.scrollWidth,
    overflowing: [...document.querySelectorAll('.card, .step-content, .request-preview, .final-output')]
      .filter((element) => element.scrollWidth > element.clientWidth + 1)
      .map((element) => element.className),
  }));
  assert.ok(layout.contentWidth <= layout.width, 'The desktop must not overflow horizontally.');
  assert.deepEqual(layout.overflowing, []);
  await page.screenshot({ path: path.join(artifacts, `${mode}-04-minimum-window.png`), fullPage: true });
  assert.deepEqual(errors, [], 'Renderer runtime errors must be absent.');
  assert.deepEqual(consoleErrors, [], 'Renderer console errors must be absent.');

  const report = {
    mode,
    platform: process.platform,
    processId: desktop.process().pid,
    checks: ['visible Electron window', 'renderer isolation', 'limited preload bridge', 'Mock default and unconfigured provider disabled', 'empty input rejection', 'task entry', 'Start Loop', 'five sequential steps through IPC', 'final result', 'step output', 'second Loop', 'minimum window and long text'],
    transitions,
    layout,
    errors,
    consoleErrors,
  };
  await writeFile(path.join(artifacts, `${mode}-smoke.json`), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`PASS: ${mode} desktop smoke — ${report.checks.join(', ')}`);
} catch (error) {
  const page = desktop.windows()[0];
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(artifacts, `${mode}-failure.png`), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await desktop.close();
  await server?.close();
  await writeFile(path.join(artifacts, `${mode}-process.log`), processLog.join(''));
}
