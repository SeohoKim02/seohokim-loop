// Drives the real Electron UI with fake CLIs. No model calls.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { launchDesktop, captureDesktop } from './smoke-window.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const profile = await mkdtemp(path.join(tmpdir(), 'seohokim-agent-desktop-'));
const artifacts = path.join(root, 'artifacts'); await mkdir(artifacts, { recursive: true });
const project = path.join(profile, 'sample-project'); await mkdir(project); execFileSync('git', ['init', '-q', project]);
await writeFile(path.join(project, 'draft.txt'), 'draft');
const state = path.join(profile, 'state.json'); const entry = path.join(profile, 'agent-test.cjs');
const go = (nextInstruction, reason) => ({ decision: { decision: 'continue', reason, nextInstruction } });
await writeFile(state, JSON.stringify({ auth: { loggedIn: false },
  director: [go('README에 사용법을 추가하세요.', '사용법이 없습니다.'), go('테스트로 확인하세요.', '확인 결과가 없습니다.'), { decision: { decision: 'done', reason: '기준을 충족했습니다.', nextInstruction: '' } }, go('다음 작업', '새 작업')],
  executor: [{ report: 'README를 수정했습니다. <b>태그</b>', denied: ['npm test'] }, { report: '테스트가 통과했습니다.' }, { hang: true }] }));
// Test-only injection before loading main. The product accepts no fake CLI path.
await writeFile(entry, `const Module=require('node:module'); const original=Module._load; const {dialog}=require('electron');
const command=(kind)=>async()=>({file:${JSON.stringify(process.execPath)},prefix:[${JSON.stringify(path.join(root, 'tests/fixtures/agent-cli.mjs'))},kind,${JSON.stringify(state)}]});
const {ClaudeCode}=require(${JSON.stringify(path.join(root, 'dist-electron/electron/claude-code.js'))});
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[${JSON.stringify(project)}]});
Module._load=function(name,...rest){
 if(name==='./claude-code.js')return {ClaudeCode:class extends ClaudeCode{constructor(){super({discover:command('claude')});}}};
 return original.call(this,name,...rest);
};
require(${JSON.stringify(path.join(root, 'dist-electron/electron/main.cjs'))});
`);
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const extra = process.platform === 'linux' ? ['--no-sandbox'] : [];
const open = (args) => launchDesktop({ executablePath: electron, args: [entry, ...args, ...extra, `--user-data-dir=${profile}`], cwd: root, env, timeout: 30_000 });
const errors = []; let desktop;
try {
  desktop = await open([]); const page = await desktop.firstWindow();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.getByRole('button', { name: '에이전트 반복', exact: true }).click();
  const account = (kind, value) => page.locator(`[data-account="${kind}"][data-state="${value}"]`);
  await account('claude', 'login_required').waitFor(); await captureDesktop(desktop, page, { path: path.join(artifacts, 'agent-accounts.png'), fullPage: true });
  await account('claude', 'login_required').getByRole('button', { name: '로그인', exact: true }).click(); await account('claude', 'ready').waitFor();
  const start = page.getByRole('button', { name: '반복 시작', exact: true });
  await page.locator('#agent-goal').fill('README에 사용법 추가'); await page.locator('#agent-criteria').fill('사용법이 있고 테스트가 통과한다');
  assert.equal(await page.locator('#agent-director-model').inputValue(), '');
  await page.locator('#agent-director').selectOption('claude'); assert.equal(await page.locator('#agent-director-model').inputValue(), 'sonnet');
  await page.locator('#agent-director-model').selectOption('haiku'); await page.locator('#agent-executor-model').selectOption('opus'); await page.locator('#agent-executor-effort').selectOption('high'); assert.equal(await page.locator('#agent-rounds').inputValue(), '5');
  assert.equal(await page.locator('#agent-rounds option').count(), 10); assert.equal(await start.isDisabled(), true);
  await page.getByRole('button', { name: '폴더 선택' }).click();
  await page.getByTestId('agent-warning').getByText('커밋하지 않은 변경이 1개', { exact: false }).waitFor();
  assert.equal(await start.isDisabled(), true); await page.getByTestId('agent-warning').getByRole('checkbox').check();
  await start.click();
  await page.locator('[data-testid="agent-run"][data-status="waiting_user"]').waitFor();
  await page.locator('[data-testid="agent-question"][data-source="denied"]').getByText('Bash(npm test)', { exact: false }).waitFor();
  await captureDesktop(desktop, page, { path: path.join(artifacts, 'agent-waiting.png'), fullPage: true });
  await page.locator('#agent-reply').fill('실행해도 됩니다.'); await page.locator('#agent-extra').fill('rm -rf .');
  assert.equal(await page.getByRole('button', { name: '답변하고 계속' }).isDisabled(), true);
  await page.locator('#agent-extra').fill('npm test'); await page.getByRole('button', { name: '답변하고 계속' }).click();
  await page.locator('[data-testid="agent-run"][data-status="completed"]').waitFor();
  assert.equal(await page.getByTestId('agent-round').count(), 2);
  assert.equal(await page.getByTestId('agent-usage').textContent(), '사용 토큰: 입력 750 · 출력 50');
  await page.getByTestId('agent-run').getByText('haiku(낮음) · 실행 AI Claude Code, opus(높음)', { exact: false }).waitFor();
  assert.equal(await page.locator('[data-round="1"] [data-testid="agent-report"]').textContent(), 'README를 수정했습니다. <b>태그</b>');
  // safeStorage encryption is Windows-only; other platforms must refuse to write plaintext.
  await page.locator(`[data-testid="agent-history"][data-phase="${process.platform === 'win32' ? 'saved' : 'failed'}"]`).waitFor();
  await captureDesktop(desktop, page, { path: path.join(artifacts, 'agent-completed.png'), fullPage: true });
  await start.click();
  await page.locator('[data-testid="agent-run"][data-status="running"]').getByText('Claude Code가 작업하고 있습니다.').waitFor();
  await page.getByRole('button', { name: '작업 중지', exact: true }).click();
  await page.locator('[data-testid="agent-run"][data-status="cancelled"]').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
  if (process.platform === 'win32') {
    await page.getByRole('button', { name: '기록', exact: true }).click();
    const card = page.getByTestId('history').locator('article').filter({ hasText: '완료 · 에이전트 반복' });
    await card.getByRole('button', { name: '기록 열기' }).click();
    await page.getByTestId('history-detail').getByText('기준을 충족했습니다.').waitFor();
  }
  await page.reload(); await page.getByRole('button', { name: '에이전트 반복', exact: true }).click();
  assert.equal(await page.locator('#agent-director-model').inputValue(), 'haiku', 'Choices survive a restart.');
  assert.deepEqual(errors, []);
  console.log('PASS: account sign-in, settings, warning consent, denial, answer, completion, stop and history state. No model calls.');
} finally { await desktop?.close(); await rm(profile, { recursive: true, force: true, maxRetries: 5 }); }
