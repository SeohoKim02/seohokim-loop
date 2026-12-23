// Makes the pictures of docs/images with the real Electron UI and fake CLIs, in Korean and in English. No model calls.
// After `npm run build`:  node scripts/readme-shots.mjs   (on Linux: xvfb-run -a -s "-screen 0 2600x2000x24" node scripts/readme-shots.mjs)
// The frames it leaves in artifacts/readme are joined into the animations by scripts/readme-gif.py.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { _electron } from 'playwright-core';
import { en } from '../src/ui/i18n-en.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const images = path.join(root, 'docs/images'); const frames = path.join(root, 'artifacts/readme');
await mkdir(images, { recursive: true }); await mkdir(frames, { recursive: true });
const texts = {
  ko: { goal: 'README에 사용법 추가', criteria: '사용법이 있고 테스트가 통과한다', first: 'README.md에 설치와 실행 방법을 담은 "사용법" 절을 추가하세요.', why: '사용법 절이 아직 없습니다.',
    report: 'README.md에 "사용법" 절을 추가했습니다. 설치, 실행, 설정 순서로 적었습니다.', second: 'npm test를 실행해 통과하는지 확인하고 결과를 보고하세요.', check: '테스트 결과가 아직 없습니다.',
    tested: 'npm test: 12개 모두 통과했습니다.', done: '사용법이 있고 테스트가 통과했습니다.', third: '문장을 다듬으세요.', more: '더 다듬을 수 있습니다.' },
  en: { goal: 'Add a usage section to the README', criteria: 'The usage is there and the tests pass', first: 'Add a "Usage" section to README.md that covers installing and running.', why: 'There is no usage section yet.',
    report: 'Added a "Usage" section to README.md: install, run, settings.', second: 'Run npm test, check that it passes and report the result.', check: 'There is no test result yet.',
    tested: 'npm test: all 12 passed.', done: 'The usage is there and the tests pass.', third: 'Polish the wording.', more: 'It can be polished further.' },
};
const pick = (nextInstruction, reason, worker) => ({ decision: { decision: 'continue', reason, nextInstruction, worker } });

for (const language of ['ko', 'en']) {
  const say = (korean) => language === 'ko' ? korean : en[korean]; const text = texts[language];
  const profile = await mkdtemp(path.join(tmpdir(), 'seohokim-readme-'));
  const project = path.join(profile, 'sample-project'); await mkdir(project); execFileSync('git', ['init', '-q', project]);
  const state = path.join(profile, 'state.json'); const entry = path.join(profile, 'entry.cjs');
  // The second run meets a usage limit: the 5-hour window is refused until two hours from now.
  const resetsAt = Math.floor(Date.now() / 1000) + 2 * 3600;
  await writeFile(state, JSON.stringify({
    director: [pick(text.first, text.why, 1), pick(text.second, text.check, 2), { decision: { decision: 'done', reason: text.done, nextInstruction: '', worker: 1 } }, pick(text.third, text.more, 1)],
    executor: [{ report: text.report }, { report: text.tested, ran: ['npm test'] }, { result: { is_error: true, api_error_status: 429, result: "You've hit your limit" }, code: 1 }],
    windows: { status: 'rejected', resetsAt, rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 1, resetsAt, status: 'rejected' } } } }));
  // Test-only injection before loading main, as in agent-loop-smoke.mjs. The product accepts no fake CLI path.
  await writeFile(entry, `const Module=require('node:module'); const original=Module._load; const {dialog}=require('electron');
const command=(kind)=>async()=>({file:${JSON.stringify(process.execPath)},prefix:[${JSON.stringify(path.join(root, 'tests/fixtures/agent-cli.mjs'))},kind,${JSON.stringify(state)}]});
const {ClaudeCode}=require(${JSON.stringify(path.join(root, 'dist-electron/electron/claude-code.js'))});
const codex=require(${JSON.stringify(path.join(root, 'dist-electron/electron/providers/codex-cli.js'))});
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[${JSON.stringify(project)}]});
Module._load=function(name,...rest){
 if(name==='./claude-code.js')return {ClaudeCode:class extends ClaudeCode{constructor(){super({discover:command('claude')});}}};
 if(name==='./providers/codex-cli.js')return {...codex,CodexCliProvider:class extends codex.CodexCliProvider{constructor(enabled,options){super(enabled,{...options,discover:command('codex')});}}};
 return original.call(this,name,...rest);
};
require(${JSON.stringify(path.join(root, 'dist-electron/electron/main.cjs'))});
`);
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const desktop = await _electron.launch({ executablePath: electron, cwd: root, env, timeout: 30_000,
    args: [entry, '--force-device-scale-factor=2', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), `--user-data-dir=${profile}`] });
  try {
    const page = await desktop.firstWindow();
    if (language === 'en') { await page.getByRole('button', { name: 'English', exact: true }).click(); await page.locator('html[lang="en"]').waitFor(); }
    for (const kind of ['claude', 'codex']) await page.locator(`[data-account="${kind}"][data-state="ready"]`).waitFor();
    // A frame is what the window shows with this element at the top.
    const frame = async (name, top) => {
      await page.evaluate((selector) => { scrollTo(0, 0); if (selector) scrollTo(0, document.querySelector(selector).getBoundingClientRect().top - 16); }, top);
      await page.screenshot({ path: path.join(frames, `${language}-${name}.png`) });
    };
    await page.getByTestId('agent-director-model').selectOption('haiku'); await page.getByTestId('agent-worker-1-permission').selectOption('commands');
    await page.locator('#agent-commands').fill('npm test');
    await page.getByTestId('agent-add-worker').click(); await page.getByTestId('agent-worker-2-codex').click();
    await page.getByRole('button', { name: say('폴더 선택'), exact: true }).click(); await page.getByTestId('agent-project').getByText('sample-project').waitFor();
    await page.locator('#agent-goal').fill(text.goal); await page.locator('#agent-criteria').fill(text.criteria);
    const start = page.getByRole('button', { name: say('시작'), exact: true }); await start.waitFor();
    await page.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); });
    await page.screenshot({ path: path.join(images, `setup-${language}.png`), fullPage: true });
    await frame('1-who'); await frame('2-what', '#agent-goal');

    // History is encrypted with Windows' own storage. Elsewhere it is not saved, and that message is left out of the pictures.
    if (process.platform !== 'win32') await page.addStyleTag({ content: '[data-testid="agent-history"] { display: none !important; }' });
    await start.click();
    const run = page.getByTestId('agent-run'); await page.locator('[data-testid="agent-run"][data-status="completed"]').waitFor();
    for (const round of await page.locator('[data-testid="agent-round"]:not([open])').all()) await round.locator('summary').click();
    await page.evaluate(() => scrollTo(0, 0));
    await run.screenshot({ path: path.join(images, `progress-${language}.png`) });
    await frame('4-done', '[data-testid="agent-run"]');

    await start.click();
    await page.locator('[data-testid="agent-run"][data-status="waiting_limit"]').waitFor(); await page.getByTestId('agent-limit').waitFor();
    await frame('3-limit');
    await page.getByTestId('agent-limit').screenshot({ path: path.join(images, `limit-${language}.png`) });
    await page.getByRole('button', { name: say('작업 중지'), exact: true }).click();
    await page.locator('[data-testid="agent-run"][data-status="cancelled"]').waitFor();
  } finally {
    await desktop.close().catch(() => {});
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}
console.log(`Pictures are in ${path.relative(root, images)}, frames in ${path.relative(root, frames)}.`);
