// Drives the real Electron UI with fake CLIs. No model calls.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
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
const pick = (nextInstruction, reason, worker) => ({ decision: { decision: 'continue', reason, nextInstruction, worker } });
const limit = { result: { is_error: true, api_error_status: 429, result: "You've hit your limit · resets 3pm (Asia/Seoul)" }, code: 1 };
// What Claude Code reports about the subscription's usage windows when asked after a limit.
const resetsAt = Math.floor(Date.now() / 1000) + 2 * 3600;
const windows = { status: 'rejected', resetsAt, rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 1, resetsAt, status: 'rejected' }, seven_day: { utilization: 0.4, resetsAt: resetsAt + 86_400, status: 'allowed' } } };
await writeFile(state, JSON.stringify({ auth: { loggedIn: false }, windows,
  director: [pick('README에 사용법을 추가하세요.', '사용법이 없습니다.', 1), pick('테스트로 확인하세요.', '확인 결과가 없습니다.', 2),
    { decision: { decision: 'done', reason: '기준을 충족했습니다.', nextInstruction: '', worker: 1 } }, pick('문장을 다듬으세요.', '더 다듬을 수 있습니다.', 1),
    { decision: { decision: 'ask_user', reason: '정리할 폴더를 지정해 주세요.', nextInstruction: '', worker: 1 } },
    { decision: { decision: 'remove', reason: '다시 만들 수 있는 폴더입니다.', nextInstruction: '', worker: 1, paths: ['node_modules', 'draft.txt'] } },
    { decision: { decision: 'done', reason: '고른 항목을 정리했습니다.', nextInstruction: '', worker: 1 } }, pick('답을 쓰세요.', '답이 없습니다.', 1)],
  executor: [{ report: 'README를 수정했습니다. <b>태그</b>', denied: ['npm test'] }, { report: '테스트가 통과했습니다.', ran: ['bash -lc "npm test"'] }, limit, { hang: true }, { hang: true }] }));
// Test-only injection before loading main. The product accepts no fake CLI path.
await writeFile(entry, `const Module=require('node:module'); const original=Module._load; const {app,dialog,shell}=require('electron');
app.setPath('documents',${JSON.stringify(path.join(profile, 'documents'))}); shell.trashItem=async(target)=>{require('node:fs').renameSync(target,${JSON.stringify(path.join(profile, 'trashed'))});}; shell.openPath=async(directory)=>{require('node:fs').writeFileSync(${JSON.stringify(path.join(profile, 'opened'))},directory);return '';};
const command=(kind)=>async()=>({file:${JSON.stringify(process.execPath)},prefix:[${JSON.stringify(path.join(root, 'tests/fixtures/agent-cli.mjs'))},kind,${JSON.stringify(state)}]});
const {ClaudeCode}=require(${JSON.stringify(path.join(root, 'dist-electron/electron/claude-code.js'))});
const codex=require(${JSON.stringify(path.join(root, 'dist-electron/electron/providers/codex-cli.js'))});
// Codex starts as not installed; pressing the button runs this instead of the official installer.
const {ProviderError}=require(${JSON.stringify(path.join(root, 'dist-electron/src/providers/provider-error.js'))});
const fs=require('node:fs'); const installed=${JSON.stringify(path.join(profile, 'codex-installed'))};
const findCodex=async()=>{if(!fs.existsSync(installed))throw new ProviderError('CLI_NOT_INSTALLED');return command('codex')();};
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[${JSON.stringify(project)}]});
Module._load=function(name,...rest){
 if(name==='./claude-code.js')return {ClaudeCode:class extends ClaudeCode{constructor(){super({discover:command('claude')});}}};
 if(name==='./providers/codex-cli.js')return {...codex,CodexCliProvider:class extends codex.CodexCliProvider{constructor(enabled,options){super(enabled,{...options,discover:findCodex});}}};
 if(name==='./cli-install.js')return {installCli:async(kind)=>{if(kind!=='codex')throw new Error(kind);await new Promise((done)=>setTimeout(done,1500));fs.writeFileSync(installed,'');}};
 return original.call(this,name,...rest);
};
require(${JSON.stringify(path.join(root, 'dist-electron/electron/main.cjs'))});
`);
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
// SHOT_SCALE=2 renders the screenshots at twice the size: that is how the pictures in docs/images were made.
const extra = [...(process.platform === 'linux' ? ['--no-sandbox'] : []), ...(process.env.SHOT_SCALE ? [`--force-device-scale-factor=${Number(process.env.SHOT_SCALE)}`] : [])];
const open = (args) => launchDesktop({ startPage: 'agent', executablePath: electron, args: [entry, ...args, ...extra, `--user-data-dir=${profile}`], cwd: root, env, timeout: 30_000 });
const errors = []; let desktop;
try {
  desktop = await open([]); const page = await desktop.firstWindow();
  page.on('pageerror', (error) => errors.push(error.message));
  const shot = async (name) => { await page.evaluate(() => scrollTo(0, 0)); await captureDesktop(desktop, page, { path: path.join(artifacts, `${name}.png`), fullPage: true }); };
  // The agent loop is the first screen. Nothing can be requested before the setup is complete.
  await page.getByTestId('agent-page').waitFor();
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0, 'Nothing is stored before the user chooses something.');
  const account = (kind, value) => page.locator(`[data-account="${kind}"][data-state="${value}"]`);
  await account('claude', 'login_required').waitFor(); await account('codex', 'not_installed').waitFor();
  const todo = page.getByTestId('agent-todo'); const goal = page.locator('#agent-goal'); const start = page.getByRole('button', { name: '시작', exact: true });
  assert.match(await todo.textContent(), /Claude 로그인$/); assert.equal(await goal.isDisabled(), true); assert.equal(await start.isDisabled(), true);
  await shot('agent-setup');
  // One button installs a missing CLI. An existing ChatGPT sign-in is kept.
  await account('codex', 'not_installed').getByRole('button', { name: '설치하고 연결', exact: true }).click();
  await account('codex', 'not_installed').getByText('설치하고 있습니다.', { exact: false }).waitFor();
  await account('codex', 'ready').waitFor(); assert.equal(await page.getByText('버튼으로 설치되지 않을 때').count(), 0);
  await account('claude', 'login_required').getByRole('button', { name: '로그인', exact: true }).click(); await account('claude', 'ready').waitFor();
  // A folder is optional: with the accounts connected, the request can be written at once.
  assert.equal(await todo.count(), 0); assert.equal(await goal.isDisabled(), false);

  // Who directs and who works: the four tools, models, permissions.
  const pressed = (id) => page.getByTestId(id).getAttribute('aria-pressed');
  assert.equal(await pressed('agent-director-claude'), 'true'); assert.equal(await page.getByTestId('agent-director-model').inputValue(), 'sonnet');
  await page.getByTestId('agent-director-codex').click(); assert.equal(await page.getByTestId('agent-director-model').inputValue(), '');
  assert.ok((await page.getByTestId('agent-director-model').locator('option').allTextContents()).includes('gpt-6-luna'));
  await page.getByTestId('agent-director-claude').click(); await page.getByTestId('agent-director-model').selectOption('haiku');
  await page.getByTestId('agent-worker-1-model').selectOption('opus'); await page.getByTestId('agent-worker-1-effort').selectOption('high');
  assert.deepEqual(await page.getByTestId('agent-worker-1-permission').locator('option').allTextContents(), ['읽기만', '파일 수정', '파일 수정 + 허용한 명령']);
  assert.equal(await page.locator('#agent-commands').count(), 0);
  await page.getByTestId('agent-worker-1-permission').selectOption('commands'); await page.locator('#agent-commands').waitFor();
  await page.getByTestId('agent-add-worker').click(); await page.getByTestId('agent-worker-2-codex').click();
  assert.deepEqual(await page.getByTestId('agent-worker-2-permission').locator('option').allTextContents(), ['읽기만', '폴더 안 수정과 명령 (네트워크 차단)']);
  await page.getByText('Codex는 명령 목록 대신 자체 샌드박스로 제한됩니다.', { exact: false }).waitFor();
  await page.getByTestId('agent-add-worker').click(); assert.equal(await page.getByTestId('agent-add-worker').count(), 0, 'At most three workers.');
  await page.getByRole('button', { name: '작업하는 곳 3 빼기' }).click(); assert.equal(await page.getByTestId('agent-worker').count(), 2);
  // When to stop: until done, or after a number of rounds.
  assert.equal(await page.getByTestId('agent-rounds').inputValue(), '5'); assert.equal(await page.getByTestId('agent-rounds').locator('option').count(), 30);
  await page.getByTestId('agent-until-done').check(); await page.getByTestId('agent-limited').check(); await page.getByTestId('agent-rounds').selectOption('4');
  assert.deepEqual(await page.getByTestId('agent-minutes').locator('option').allTextContents(), ['10분', '20분', '40분', '60분', '제한 없음']);
  // A known reset time is fixed (one minute after it). Waiting at all, and the interval for an unknown time, are the user's choice.
  const limitWait = page.getByTestId('agent-limit-wait'); const limitRetry = page.getByTestId('agent-limit-retry');
  assert.deepEqual(await limitWait.locator('option').allTextContents(), ['초기화 1분 뒤에 이어서 진행', '기다리지 않고 멈춤']); assert.equal(await limitWait.inputValue(), 'wait');
  assert.deepEqual(await limitRetry.locator('option').allTextContents(), [5, 10, 30, 60].map((minutes) => `${minutes}분마다 다시 시도`)); assert.equal(await limitRetry.inputValue(), '10');
  await limitWait.selectOption('stop'); assert.equal(await limitRetry.count(), 0);
  await limitWait.selectOption('wait'); assert.equal(await limitRetry.inputValue(), '10');

  await page.getByRole('button', { name: '폴더 선택' }).click();
  await page.getByTestId('agent-warning').getByText('커밋하지 않은 변경이 1개', { exact: false }).waitFor();
  assert.equal(await todo.textContent(), '먼저 마쳐야 할 설정: 폴더 경고에 체크'); assert.equal(await goal.isDisabled(), true);
  await page.getByRole('button', { name: '폴더 없이 하기' }).click(); await page.getByText('고르지 않아도 됩니다.', { exact: false }).waitFor(); assert.equal(await goal.isDisabled(), false);
  await page.getByRole('button', { name: '폴더 선택' }).click(); await page.getByTestId('agent-warning').getByRole('checkbox').check();
  assert.equal(await todo.count(), 0); assert.equal(await goal.isDisabled(), false);
  await page.getByRole('heading', { name: 'Claude에게 맡길 일을 적으세요' }).waitFor();
  assert.equal(await start.isDisabled(), true, 'The request itself is the last step.');
  await goal.fill('README에 사용법 추가'); await page.locator('#agent-criteria').fill('사용법이 있고 테스트가 통과한다');
  await shot('agent-ready');
  await start.click();
  await page.locator('[data-testid="agent-run"][data-status="waiting_user"]').waitFor();
  assert.equal(await page.getByTestId('agent-form').count(), 0, 'A run in progress replaces the form.');
  await page.locator('[data-testid="agent-question"][data-source="denied"]').getByText('Bash(npm test)', { exact: false }).waitFor();
  // What needs an answer is at the top of the card, with the place to answer it.
  await page.getByTestId('agent-answer').getByTestId('agent-pending').getByText('Bash(npm test)', { exact: false }).waitFor();
  assert.ok((await page.getByTestId('agent-answer').boundingBox()).y < (await page.getByTestId('agent-config').boundingBox()).y);
  await shot('agent-waiting');
  await page.locator('#agent-reply').fill('실행해도 됩니다.'); await page.locator('#agent-extra').fill('rm -rf .');
  assert.equal(await page.getByRole('button', { name: '답변하고 계속' }).isDisabled(), true);
  await page.locator('#agent-extra').fill('npm test'); await page.getByRole('button', { name: '답변하고 계속' }).click();
  await page.locator('[data-testid="agent-run"][data-status="completed"]').waitFor();
  assert.equal(await page.getByTestId('agent-round').count(), 2);
  // Three reviews and one task by the fake Claude (150 in / 10 out each), one task by the fake Codex (1 / 1).
  assert.equal(await page.getByTestId('agent-usage').textContent(), '사용 토큰: 새 입력 401 · 캐시에서 다시 읽음 200 · 출력 41');
  assert.match(await page.locator('[data-round="1"] summary').textContent(), /1회차 · Claude Code opus · 보고 받음/);
  assert.match(await page.locator('[data-round="2"][data-worker="2"] summary').textContent(), /2회차 · Codex  · 보고 받음 · 판정: 완료/);
  assert.equal(await page.locator('[data-round="1"] [data-testid="agent-report"]').textContent(), 'README를 수정했습니다. <b>태그</b>');
  await page.getByTestId('agent-config').locator('summary').click();
  for (const text of ['지시하는 곳: Claude, haiku (낮음)', '작업하는 곳 1: Claude Code, opus (높음) · 파일 수정 + 허용한 명령', '작업하는 곳 2: Codex, CLI 기본 모델 (낮음) · 폴더 안 수정과 명령 (네트워크 차단)', '끝내는 조건: 4회 반복하면 멈춤 · 한 번 작업 20분', '허용 명령: npm test'])
    await page.getByTestId('agent-config').getByText(text, { exact: true }).waitFor();
  // safeStorage encryption is Windows-only; other platforms must refuse to write plaintext.
  await page.locator(`[data-testid="agent-history"][data-phase="${process.platform === 'win32' ? 'saved' : 'failed'}"]`).waitFor();
  await shot('agent-completed');

  // A usage limit: the run waits, shows when it tries again, and continues at once after a change of model.
  // This run has no time limit per task: it ends only by a report or by the stop button.
  await page.getByTestId('agent-minutes').selectOption('0'); await page.getByTestId('agent-limit-retry').selectOption('30');
  await start.click();
  // The fake CLI reports the 5-hour window as refused until two hours from now: the run names it and resumes one minute after that reset.
  const limited = page.getByTestId('agent-limit'); await limited.getByText('5시간 사용량 한도에 도달했습니다.').waitFor();
  const clock = (time) => new Date(time).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  await limited.getByText(`${clock(resetsAt * 1000)}에 초기화됩니다. 1분 뒤인 ${clock(resetsAt * 1000 + 60_000)}에 자동으로 이어서 진행합니다.`).waitFor();
  await page.locator('[data-testid="agent-run"][data-status="waiting_limit"]').waitFor(); await limited.getByRole('button', { name: '지금 다시 시도' }).waitFor();
  await page.getByTestId('agent-live-settings').locator('summary').click();
  const live = page.getByTestId('agent-live-settings'); assert.equal(await page.getByTestId('agent-apply').isDisabled(), true);
  await live.getByTestId('agent-worker-1-model').selectOption('haiku'); await live.getByTestId('agent-until-done').check();
  await shot('agent-limit');
  await page.getByTestId('agent-apply').click();
  await page.locator('[data-testid="agent-run"][data-status="running"]').getByText('Claude Code가 작업하고 있습니다.').waitFor();
  await live.getByText('적용했습니다. 다음 단계부터 바뀐 설정으로 진행합니다.').waitFor();
  assert.match(await page.locator('[data-round="1"] summary').textContent(), /1회차 · Claude Code haiku · 작업 중/);
  await page.getByText('회 · 완성될 때까지').waitFor();
  assert.match(await page.getByTestId('agent-config').textContent(), /끝내는 조건: 완성되면 끝 · 한 번 작업 시간 제한 없음사용량 한도에 걸리면: 초기화 1분 뒤 이어서 진행 · 시각을 모르면 30분마다 다시 시도/);
  await page.getByRole('button', { name: '작업 중지', exact: true }).click();
  await page.locator('[data-testid="agent-run"][data-status="cancelled"]').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);

  // The user's own files: the folder is chosen while the run waits, and only what is ticked goes to the recycle bin.
  await page.getByRole('button', { name: '폴더 없이 하기' }).click(); await page.getByText('고르지 않아도 됩니다.', { exact: false }).waitFor();
  await mkdir(path.join(project, 'node_modules')); await writeFile(path.join(project, 'node_modules', 'a.js'), 'x'.repeat(2_000_000));
  await start.click(); await page.getByTestId('agent-pending').getByText('정리할 폴더를 지정해 주세요.').waitFor();
  await page.getByTestId('agent-answer').getByRole('button', { name: '내 폴더 지정' }).click(); await page.getByTestId('agent-next-folder').getByText('sample-project').waitFor();
  const go = page.getByRole('button', { name: '이 폴더에서 계속' }); assert.equal(await go.isDisabled(), true, 'The warning of the folder comes first.');
  await page.getByTestId('agent-answer').getByTestId('agent-warning').getByRole('checkbox').check(); await shot('agent-move'); await go.click();
  const removal = page.getByTestId('agent-removal'); await removal.waitFor(); assert.equal(await removal.locator('input:checked').count(), 0, 'Nothing is ticked at first.');
  assert.equal(await removal.locator('.primary-button').isDisabled(), true); await removal.locator('li').filter({ hasText: 'node_modules/' }).getByRole('checkbox').check(); await shot('agent-removal');
  await removal.getByRole('button', { name: '고른 1개를 휴지통으로 (2 MB)' }).click();
  await page.locator('[data-testid="agent-run"][data-status="completed"]').waitFor(); await page.getByText('휴지통으로 옮겼습니다: node_modules', { exact: false }).waitFor();
  assert.deepEqual((await readdir(project)).sort(), ['.git', 'draft.txt']); assert.equal((await readdir(path.join(profile, 'trashed'))).length, 1);

  // The same without a folder: a new one is made in Documents and can be opened from the run.
  await page.getByRole('button', { name: '폴더 없이 하기' }).click(); await page.getByText('고르지 않아도 됩니다.', { exact: false }).waitFor();
  await start.click(); await page.locator('[data-testid="agent-run"][data-status="running"]').waitFor();
  await page.getByRole('button', { name: '작업 폴더 열기' }).click();
  for (let n = 0; n < 100 && !await readFile(path.join(profile, 'opened'), 'utf8').catch(() => ''); n++) await new Promise((done) => setTimeout(done, 50));
  const opened = await readFile(path.join(profile, 'opened'), 'utf8'); assert.equal(path.basename(path.dirname(opened)), 'SeohoKim Loop'); assert.match(path.basename(opened), /^\d{4}-\d\d-\d\d /);
  await shot('agent-no-folder');
  await page.getByRole('button', { name: '작업 중지', exact: true }).click(); await page.locator('[data-testid="agent-run"][data-status="cancelled"]').waitFor();
  // Nothing was written, so the empty folder is gone.
  await page.getByRole('button', { name: '작업 폴더 열기' }).waitFor({ state: 'detached' });
  await page.getByRole('button', { name: '폴더 선택' }).click(); await page.getByTestId('agent-warning').getByRole('checkbox').check();

  // English: the page reloads, stays on the same tab and shows the same run.
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await page.getByRole('heading', { name: 'Who directs, and who works?' }).waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await page.locator('[data-testid="agent-run"][data-status="cancelled"]').getByText('Stopped. Files changed before the stop are left as they are.').waitFor();
  assert.deepEqual(await page.getByTestId('agent-worker-2-permission').locator('option').allTextContents(), ['read only', 'edit + sandboxed commands (no network)']);
  assert.equal(await page.getByTestId('agent-director-model').inputValue(), 'haiku', 'Choices survive a restart.');
  assert.equal(await page.getByTestId('agent-project').textContent(), 'sample-project', 'The chosen folder survives the reload.');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[data-testid="agent-page"] *')].flatMap((node) => [...node.childNodes])
    .filter((node) => node.nodeType === 3 && /[가-힣]/.test(node.textContent) && !node.parentElement.closest('.step-output, .request-preview, textarea, [lang="ko"]')).map((node) => node.textContent)
    .filter((text) => text !== '사용법이 있고 테스트가 통과한다')), [], 'No Korean screen text is left in English: what the user and the AIs wrote stays as written.');
  await shot('agent-english');
  // Only the choices of this screen and the language are kept in the page. No request, report or folder.
  assert.deepEqual(await page.evaluate(() => [Object.keys(localStorage).sort(), sessionStorage.length]), [['seohokim-loop:agent-plan', 'seohokim-loop:language'], 0]);
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify({ ...localStorage })), /README|sample-project|사용법/);
  // Nothing sticks out sideways in English either, where the texts are longer. A failure names what does.
  assert.deepEqual(await page.evaluate(() => { const limit = document.documentElement.clientWidth; return [...document.querySelectorAll('body *')].filter((node) => node.getBoundingClientRect().right > limit + 1)
    .map((node) => `${node.tagName.toLowerCase()}.${node.className} ${Math.round(node.getBoundingClientRect().right)} > ${limit}: ${node.textContent.trim().slice(0, 40)}`).slice(0, 6); }), []);
  await page.getByRole('button', { name: '한국어', exact: true }).click(); await page.getByRole('heading', { name: '누가 지시하고, 누가 작업할까요?' }).waitFor();
  if (process.platform === 'win32') {
    await page.getByRole('button', { name: '기록', exact: true }).click();
    const card = page.getByTestId('history').locator('article').filter({ hasText: '완료 · 에이전트 반복' }).last();
    await card.getByRole('button', { name: '기록 열기' }).click();
    await page.getByTestId('history-detail').getByText('기준을 충족했습니다.').waitFor();
  }
  assert.deepEqual(errors, []);
  console.log('PASS: setup before request, no folder needed, folder chosen while waiting, removal by choice, four tools, several workers, permissions, stop conditions, denial, answer, completion, usage-limit wait, change while running, stop, Korean and English, history state. No model calls.');
} catch (error) { console.error(error); process.exitCode = 1; }
finally { await desktop?.close(); await rm(profile, { recursive: true, force: true, maxRetries: 5 }); }
