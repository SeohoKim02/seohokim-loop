import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';
import { _electron } from 'playwright-core';

const live = process.argv.includes('--live');
const development = process.argv.includes('--dev');
const environment = { ...process.env };
delete environment.ELECTRON_RUN_AS_NODE;
const names = ['SEOHOKIM_LOOP_OPENAI_API_KEY', 'SEOHOKIM_LOOP_OPENAI_BASE_URL', 'SEOHOKIM_LOOP_OPENAI_MODEL'];
if (live && names.some((name) => !environment[name]?.trim())) {
  console.log('SKIP: live Provider smoke requires all three SEOHOKIM_LOOP_OPENAI_* environment variables.');
  process.exit(0);
}

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const artifacts = path.join(root, 'artifacts');
await mkdir(artifacts, { recursive: true });
const profile = await mkdtemp(path.join(tmpdir(), 'seohokim-loop-provider-smoke-'));
const mode = `provider-${live ? 'live' : 'local'}${development ? '-dev' : ''}`;
const secret = live ? environment.SEOHOKIM_LOOP_OPENAI_API_KEY.trim() : 'local-smoke-fake-credential';
let calls = 0;
let responseMode = 'success';
const serverErrors = [];
const server = live ? undefined : createServer(async (request, response) => {
  try {
    calls += 1;
    assert.equal(request.method, 'POST');
    assert.equal(request.url, '/v1/chat/completions');
    assert.equal(request.headers.authorization, `Bearer ${secret}`);
    let text = '';
    for await (const chunk of request) text += chunk;
    const body = JSON.parse(text);
    assert.equal(body.model, 'local-test-model');
    assert.equal(body.stream, false);
    assert.equal(body.messages[0].role, 'user');
    assert.ok(!text.includes(secret));
    response.setHeader('Content-Type', 'application/json');
    if (responseMode === 'http-error') {
      response.writeHead(401);
      response.end(JSON.stringify({ error: { message: `Must not reach renderer: ${secret}` } }));
    } else if (responseMode === 'parse-error') {
      response.end(`invalid JSON ${secret}`);
    } else {
      response.end(JSON.stringify({ choices: [{ message: { content: 'SEOHOKIM_LOOP_SMOKE_OK' } }] }));
    }
  } catch {
    serverErrors.push('Unexpected local test request.');
    response.writeHead(500);
    response.end('{}');
  }
});

if (server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  environment.SEOHOKIM_LOOP_OPENAI_API_KEY = secret;
  environment.SEOHOKIM_LOOP_OPENAI_BASE_URL = `http://127.0.0.1:${server.address().port}/v1`;
  environment.SEOHOKIM_LOOP_OPENAI_MODEL = 'local-test-model';
}

let desktop;
let vite;
const errors = [];
try {
  if (development) {
    vite = await (await import('vite')).createServer();
    await vite.listen();
  }
  desktop = await _electron.launch({ executablePath: electronPath, args: [root, ...(development ? ['--dev'] : []), `--user-data-dir=${profile}`], cwd: root, env: environment, timeout: 30_000 });
  const page = await desktop.firstWindow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  page.on('pageerror', () => errors.push('Renderer runtime error.'));
  page.on('console', (message) => { if (message.type() === 'error') errors.push('Renderer console error.'); });
  await page.getByRole('heading', { name: '할 일을 적으면, Loop가 이어갑니다.' }).waitFor();
  const select = page.getByRole('combobox', { name: '사용할 AI' });
  await select.locator('option[value="openai-compatible"]').waitFor({ state: 'attached' });
  assert.equal(await select.inputValue(), 'mock', 'Configured environments must still default to Mock.');
  assert.equal(calls, 0, 'Listing providers must not make API calls.');
  const summary = await page.evaluate(() => window.seohoKimLoop.listProviders());
  assert.equal(summary.ok, true);
  assert.equal(summary.value.find((entry) => entry.id === 'openai-compatible').configured, true);
  assert.ok(!JSON.stringify(summary).includes(secret));
  const navigation = page.getByRole('navigation', { name: '주 메뉴' });
  await navigation.getByRole('button', { name: 'Connections', exact: true }).click();
  const externalCard = page.getByRole('article', { name: 'OpenAI-compatible', exact: true });
  assert.equal(await externalCard.getAttribute('data-state'), 'ready');
  assert.match(await externalCard.innerText(), /설정 완료/);
  assert.match(await externalCard.innerText(), /실제 연결은 작업 실행 시 확인/);
  assert.ok(!(await page.locator('body').innerText()).includes(secret));
  assert.equal(await page.locator('input:visible, textarea:visible').count(), 0);
  await page.getByRole('button', { name: '새로고침', exact: true }).click();
  await page.getByRole('button', { name: '새로고침', exact: true }).waitFor();
  assert.equal(calls, 0, 'Connections navigation and refresh must not call the AI.');
  await page.screenshot({ path: path.join(artifacts, `${mode}-connections.png`), fullPage: true });
  await navigation.getByRole('button', { name: 'Loop', exact: true }).click();
  assert.equal(await page.evaluate(() => typeof window.process), 'undefined');
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  assert.equal(await desktop.evaluate(() => process.env.SEOHOKIM_LOOP_OPENAI_API_KEY === undefined), true);
  const preferences = await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences());
  assert.equal(preferences.contextIsolation, true);
  assert.equal(preferences.nodeIntegration, false);
  assert.equal(preferences.sandbox, true);
  const forbidden = await page.evaluate(() => window.seohoKimLoop.executeProvider({
    providerId: 'openai-compatible', url: 'https://unexpected.test',
    request: { userRequest: 'hello', stepTitle: 'work', previousOutputs: [], isFinalStep: true },
  }));
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.error.code, 'INVALID_REQUEST');
  await select.selectOption('openai-compatible');
  const input = page.getByRole('textbox', { name: '새 작업' });
  const start = page.getByRole('button', { name: 'Start Loop', exact: true });
  await input.fill('Reply with exactly: SEOHOKIM_LOOP_SMOKE_OK');
  await start.click();
  await page.locator('[data-testid="loop"][data-status="completed"]').waitFor({ timeout: 70_000 });
  assert.equal(await page.getByTestId('step').count(), 1);
  const result = await page.getByTestId('final-result').innerText();
  assert.ok(result.trim());
  assert.ok(!result.includes(secret));
  if (!live) {
    assert.equal(result, 'SEOHOKIM_LOOP_SMOKE_OK');
    assert.equal(calls, 1);
  }
  assert.ok(!(await page.locator('.demo-tag').innerText()).includes('예시 결과'));
  await page.screenshot({ path: path.join(artifacts, `${mode}-completed.png`), fullPage: true });

  if (!live) {
    for (const [nextMode, errorCode] of [['http-error', 'HTTP_ERROR'], ['parse-error', 'RESPONSE_PARSE_ERROR']]) {
      responseMode = nextMode;
      await start.click();
      await page.locator('[data-testid="loop"][data-status="failed"]').waitFor();
      assert.equal(await page.locator('[data-testid="step"][data-status="failed"]').count(), 1);
      assert.equal(await page.getByTestId('final-result').count(), 0);
      assert.match(await page.getByRole('alert').innerText(), new RegExp(errorCode));
      assert.ok(!(await page.locator('body').innerText()).includes(secret));
    }
    await page.screenshot({ path: path.join(artifacts, `${mode}-failed.png`), fullPage: true });
    responseMode = 'success';
    await start.click();
    await page.locator('[data-testid="loop"][data-status="completed"]').waitFor();
    assert.equal(calls, 4, 'One request per Loop; no retries.');
    await select.selectOption('mock');
    await start.click();
    await page.locator('[data-testid="loop"][data-status="completed"]').waitFor({ timeout: 15_000 });
    assert.equal(await page.getByTestId('step').count(), 5);
    assert.match(await page.getByTestId('final-result').innerText(), /Mock AI/);
    assert.equal(calls, 4, 'Switching back to Mock must remain offline.');
  }
  for (const file of await readdir(path.join(root, 'dist/assets'))) {
    if (!file.endsWith('.js')) continue;
    const bundle = await readFile(path.join(root, 'dist/assets', file), 'utf8');
    assert.ok(!bundle.includes(secret));
    assert.ok(!bundle.includes('SEOHOKIM_LOOP_OPENAI_API_KEY'));
    assert.ok(!bundle.includes('chat/completions'));
  }
  assert.deepEqual(serverErrors, []);
  assert.deepEqual(errors, []);
  await writeFile(path.join(artifacts, `${mode}-smoke.json`), `${JSON.stringify({ mode, status: 'passed', externalApi: live, localHttpCalls: calls, checks: ['Mock default', 'restricted IPC', 'renderer isolation', 'secret-free renderer bundle and metadata', 'configured Connections card without secrets or API calls', 'one work step', 'Final Result', ...(live ? [] : ['HTTP failure', 'parse failure', 'recovery', 'return to offline Mock'])] }, null, 2)}\n`);
  console.log(`PASS: ${mode} Electron Provider smoke${live ? ' (one external request)' : ' (local HTTP only)'}.`);
} finally {
  await desktop?.close();
  await vite?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
}
