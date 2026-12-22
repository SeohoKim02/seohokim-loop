// Drives the installed Windows app (APP=<exe>) with the real official CLIs, not signed in. No model calls.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import { PDF_KOREAN, pdfFixture } from '../tests/pdf-fixtures.ts';

const profile = await mkdtemp(path.join(tmpdir(), 'seohokim-installed-'));
const pdf = path.join(profile, 'report.pdf'); await writeFile(pdf, pdfFixture([PDF_KOREAN]));
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const desktop = await _electron.launch({ executablePath: process.env.APP, args: [`--user-data-dir=${profile}`], env, timeout: 30_000 });
const browsers = () => execFileSync('tasklist', ['/fo', 'csv', '/nh'], { encoding: 'utf8' }).split('\n').filter((line) => /^"(msedge|chrome|firefox)\.exe"/i.test(line)).length;
try {
  assert.equal(await desktop.evaluate(({ app }) => app.isPackaged), true);
  const page = await desktop.firstWindow();
  await page.locator('#execution-mode').waitFor();
  await desktop.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, pdf);
  await page.getByRole('button', { name: '파일 첨부', exact: true }).click();
  await page.locator('.attachment-row').getByText('report.pdf').waitFor(); console.log('PASS PDF worker inside the package');
  await page.getByRole('button', { name: '에이전트 반복', exact: true }).click();
  for (const kind of ['claude', 'codex']) {
    await page.locator(`[data-account="${kind}"]:not([data-state="checking"])`).waitFor({ timeout: 200_000 });
    const state = await page.locator(`[data-account="${kind}"]`).getAttribute('data-state');
    assert.equal(state, 'login_required', `${kind}: ${state}`); console.log(`PASS ${kind} found, signature and options verified, sign-in requested`);
  }
  await page.screenshot({ path: 'artifacts/installed-app.png', fullPage: true });
  for (const kind of ['claude', 'codex']) {
    const card = page.locator(`[data-account="${kind}"]`); const before = browsers();
    await card.getByRole('button', { name: '로그인', exact: true }).click();
    let opened = false;
    for (let n = 0; n < 40 && !opened; n++) { await page.waitForTimeout(500); opened = browsers() > before; }
    assert.ok(opened, `${kind}: the sign-in did not open a browser`);
    await card.getByRole('button', { name: '로그인 취소' }).click();
    await card.getByRole('button', { name: '로그인', exact: true }).waitFor({ timeout: 60_000 }); console.log(`PASS ${kind} sign-in opens the browser and can be cancelled`);
  }
} finally { await desktop.close(); await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {}); }
