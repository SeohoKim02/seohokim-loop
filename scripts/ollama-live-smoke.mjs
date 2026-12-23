// Explicitly approved local-only verification; never included in offline suites.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Script } from 'node:vm';
import electron from 'electron';
import { fetchLocalOllama, OLLAMA_ORIGIN } from '../electron/providers/ollama.ts';
import { launchDesktop, captureDesktop } from './smoke-window.mjs';

if (!process.argv.includes('--approved-local') || !process.argv.includes('--background')) {
  console.log('SKIP: explicit local installation/model execution approval and --background required.'); process.exit(0);
}
const model = 'qwen3:4b-instruct-2507-q4_K_M';
const root = fileURLToPath(new URL('../', import.meta.url));
const artifacts = path.join(root, 'artifacts'); await mkdir(artifacts, { recursive: true });
const profile = await mkdtemp(path.join(tmpdir(), 'seohokim-ollama-live-'));
const entry = path.join(profile, 'live.cjs');
const development = process.argv.includes('--dev');
const mode = development ? 'development' : 'production';
const report = { mode, model, result: 'RUNNING', stage: 'preflight', directRequests: 0, appRequests: 0, externalAiRequests: 0, samples: [] };
const run = promisify(execFile);
const cancelDirect = new AbortController();
let desktop; let page; let vite; let monitoring; let sampling = false; let unsafe = false;
let observed = []; const errors = [];
const env = { ...process.env, OLLAMA_NO_CLOUD: '1', OLLAMA_HOST: '127.0.0.1:11434' };
delete env.ELECTRON_RUN_AS_NODE;
for (const key of Object.keys(env)) if (key.startsWith('SEOHOKIM_LOOP_') || /API_KEY/.test(key)) delete env[key];
async function metadata(route) {
  if (route === '/api/ps') return new Promise((resolve, reject) => {
    const agent = new http.Agent({ keepAlive: false, proxyEnv: {} });
    const request = http.get({ hostname: '127.0.0.1', port: 11434, path: route, agent, signal: AbortSignal.timeout(5000) }, (response) => {
      let data = ''; response.setEncoding('utf8');
      response.on('data', (chunk) => { data += chunk; if (data.length > 100000) request.destroy(Error('Metadata too large')); });
      response.on('error', reject);
      response.once('end', () => { try { assert.equal(response.statusCode, 200); resolve(JSON.parse(data)); } catch (error) { reject(error); } });
      response.once('close', () => agent.destroy());
    });
    request.once('error', (error) => { agent.destroy(); reject(error); });
  });
  const response = await fetchLocalOllama(OLLAMA_ORIGIN + route, { signal: AbortSignal.timeout(5000) });
  assert.equal(response.ok, true); return response.json();
}
async function sample() {
  if (sampling) return;
  sampling = true;
  try {
    const [memory, gpu] = await Promise.all([
      run('powershell.exe', ['-NoProfile', '-Command', "$o=Get-CimInstance Win32_OperatingSystem; $c=Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter \"Name='_Total'\"; [pscustomobject]@{availableRamGiB=[math]::Round($o.FreePhysicalMemory/1MB,2);cpuPercent=$c.PercentProcessorTime} | ConvertTo-Json -Compress"], { windowsHide: true, timeout: 10000 }),
      run('nvidia-smi', ['--query-gpu=memory.used,memory.free,utilization.gpu', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 5000 }),
    ]);
    const [usedMiB, freeMiB, utilization] = gpu.stdout.trim().split(/,\s*/).map(Number);
    const item = { time: new Date().toISOString(), ...JSON.parse(memory.stdout), usedMiB, freeMiB, gpuPercent: utilization };
    assert.ok([item.availableRamGiB, usedMiB, freeMiB, utilization].every(Number.isFinite));
    report.samples.push(item);
    if (item.availableRamGiB < 8 || freeMiB < 512) {
      unsafe = true; cancelDirect.abort();
      await page?.getByRole('button', { name: '작업 중지', exact: true }).click({ timeout: 1000 }).catch(() => {});
    }
  } catch { errors.push('Resource measurement unavailable'); }
  finally { sampling = false; }
}
await writeFile(entry, `const http=require('node:http'); const original=http.request;
globalThis.ollamaLiveRequests=[];
http.request=function(options,callback){
 if(options.hostname!=='127.0.0.1'||options.port!==11434)throw Error('Unexpected destination');
 if(options.headers?.Authorization||options.headers?.authorization)throw Error('Authentication forbidden');
 const chat=options.path==='/api/chat';
 if(chat&&globalThis.ollamaLiveRequests.length>=3)throw Error('Live generation limit');
 const observation=chat?{started:false,aborted:false,closed:false,responseEnded:false}:undefined;
 if(observation)globalThis.ollamaLiveRequests.push(observation);
 const request=original(options,(response)=>{
  if(observation){observation.status=response.statusCode;response.once('end',()=>observation.responseEnded=true);}
  callback(response);
 });
 if(observation){
  request.once('finish',()=>observation.started=true);
  request.once('error',(error)=>{observation.error=error.code==='ABORT_ERR'?'ABORT_ERR':'HTTP_ERROR';});
  request.once('close',()=>observation.closed=true);
  options.signal?.addEventListener('abort',()=>observation.aborted=true,{once:true});
 }
 return request;
};
require(${JSON.stringify(path.join(root, 'dist-electron/electron/main.cjs'))});`);
const nav = (name) => page.getByRole('navigation', { name: '주 메뉴' }).getByRole('button', { name, exact: true }).click();
async function launch() {
  desktop = await launchDesktop({ executablePath: electron, args: [entry, ...(development ? ['--dev'] : []), `--user-data-dir=${profile}`], cwd: root, env, timeout: 30000 });
  page = await desktop.firstWindow(); page.setDefaultTimeout(15000);
  page.on('pageerror', () => errors.push('Renderer error'));
  await page.locator('#execution-mode').waitFor();
}
async function start(prompt) {
  assert.equal(unsafe, false);
  await nav('Loop'); await page.locator('#execution-mode').selectOption('single');
  await page.locator('#provider').selectOption('ollama-local'); await page.locator('#request').fill(prompt);
  await page.getByRole('button', { name: 'Start Loop', exact: true }).click();
}
async function complete(prompt) {
  const started = Date.now(); await start(prompt);
  await page.locator('[data-testid="loop"][data-status="completed"], [data-testid="loop"][data-status="failed"], [data-testid="loop"][data-status="cancelled"]').waitFor({ timeout: 125000 });
  assert.equal(await page.getByTestId('loop').getAttribute('data-status'), 'completed');
  const output = (await page.locator('.final-output').innerText()).trim(); assert.ok(output);
  await page.locator('[data-testid="history-save"][data-phase="saved"]').waitFor();
  return { prompt, output, elapsedMs: Date.now() - started };
}
try {
  new Script(await readFile(entry, 'utf8'));
  await sample(); assert.equal(unsafe, false); assert.equal(errors.length, 0);
  monitoring = setInterval(() => void sample(), 2000);
  report.version = (await metadata('/api/version')).version;
  const tags = (await metadata('/api/tags')).models;
  assert.deepEqual(tags.map((item) => item.name), [model]);
  assert.ok(tags.every((item) => !item.remote_host && !item.remote_model));
  report.stage = 'direct-generation'; report.directRequests++;
  const started = Date.now();
  const response = await fetchLocalOllama(OLLAMA_ORIGIN + '/api/chat', { signal: AbortSignal.any([cancelDirect.signal, AbortSignal.timeout(120000)]),
    body: JSON.stringify({ model, stream: false, messages: [{ role: 'user', content: '다음 문자열만 출력하세요: LOOP_OK' }], options: { num_predict: 64, num_ctx: 4096 } }) });
  assert.equal(response.ok, true); const result = await response.json();
  assert.equal(result.done, true); assert.equal(result.done_reason, 'stop'); assert.ok(result.message.content.trim());
  report.direct = { output: result.message.content.trim(), exact: result.message.content.trim() === 'LOOP_OK', elapsedMs: Date.now() - started,
    loadMs: result.load_duration / 1e6, generatedTokens: result.eval_count, generationMs: result.eval_duration / 1e6 };
  report.loaded = (await metadata('/api/ps')).models.map((item) => ({ name: item.name, size: item.size, sizeVram: item.size_vram, contextLength: item.context_length }));
  await sample(); assert.equal(unsafe, false);
  report.stage = 'desktop';
  if (development) { vite = await (await import('vite')).createServer(); await vite.listen(); }
  await launch(); await nav('Connections');
  const card = page.locator('[data-provider-id="ollama-local"]');
  await page.locator('#ollama-model').selectOption(model);
  await card.getByRole('button', { name: '모델 선택 저장', exact: true }).click();
  await page.locator('[data-provider-id="ollama-local"][data-state="ready"]').waitFor();
  report.single = await complete('다음 문자열만 출력하세요: LOOP_OK');
  report.single.exact = report.single.output === 'LOOP_OK';
  report.korean = await complete('재고 관리 개선을 위한 산업공학적 방법 세 가지를 한국어로 각각 한 문장씩 간단히 설명해줘.');
  assert.match(report.korean.output, /[가-힣]/);
  await page.getByTestId('final-result').scrollIntoViewIfNeeded();
  await captureDesktop(desktop, page, { path: path.join(artifacts, `task24-${mode}-korean.png`) });
  const listing = await page.evaluate(() => window.seohoKimLoop.listHistory()); assert.equal(listing.ok, true);
  assert.equal(listing.value.items.length, 2);
  const snapshots = [];
  for (const item of listing.value.items) {
    const detail = await page.evaluate((id) => window.seohoKimLoop.getHistory(id), item.id); assert.equal(detail.ok, true);
    assert.equal(detail.value.status, 'completed'); snapshots.push(detail.value);
    const encrypted = await readFile(path.join(profile, 'loop-history', item.id + '.loop'));
    assert.equal(encrypted.includes(Buffer.from(detail.value.finalResult)), false);
    assert.equal(encrypted.includes(Buffer.from(detail.value.userRequest)), false);
  }
  report.encryptedHistory = snapshots.length;
  report.stage = 'cancellation';
  await start('1부터 10000까지 각 숫자를 한 줄씩 순서대로 모두 출력해주세요. 생략하거나 요약하지 마세요.');
  await desktop.evaluate(async () => {
    const deadline=Date.now()+10000;
    while(!globalThis.ollamaLiveRequests[2]?.started){if(Date.now()>deadline)throw Error('Chat not started');await new Promise(r=>setTimeout(r,25));}
  });
  await new Promise((resolve) => setTimeout(resolve, 700));
  await page.getByRole('button', { name: '작업 중지', exact: true }).click();
  await page.locator('[data-testid="loop"][data-status="cancelled"]').waitFor();
  assert.equal(await page.getByTestId('final-result').count(), 0);
  await desktop.evaluate(async () => {
    const deadline=Date.now()+5000;
    while(!globalThis.ollamaLiveRequests[2]?.closed){if(Date.now()>deadline)throw Error('HTTP not closed');await new Promise(r=>setTimeout(r,25));}
  });
  observed = await desktop.evaluate(() => globalThis.ollamaLiveRequests);
  report.appRequests = observed.length; report.http = observed;
  assert.equal(observed.length, 3); assert.equal(observed[2].aborted, true);
  assert.equal(observed[2].error, 'ABORT_ERR'); assert.equal(observed[2].responseEnded, false);
  report.cancellation = true;
  // Existing History stores completed results; cancellation must not create one.
  const afterCancel = await page.evaluate(() => window.seohoKimLoop.listHistory());
  assert.equal(afterCancel.ok, true); assert.equal(afterCancel.value.items.length, 2);
  await desktop.close(); desktop = undefined;
  report.stage = 'restart-history'; await launch(); await nav('Connections');
  await page.locator('[data-provider-id="ollama-local"][data-state="ready"]').waitFor();
  assert.equal(await page.locator('#ollama-model').inputValue(), model); report.modelRestored = true;
  await nav('기록');
  for (const saved of snapshots) {
    const card = page.locator(`[data-history-id="${saved.id}"]`); await card.getByRole('button', { name: '기록 열기', exact: true }).click();
    const text = await page.getByTestId('history-detail').getByTestId('final-result').innerText(); assert.equal(text.trim(), saved.finalResult.trim());
    const restored = await page.evaluate((id) => window.seohoKimLoop.getHistory(id), saved.id); assert.equal(restored.ok, true); assert.deepEqual(restored.value, saved);
  }
  report.historyRestored = true;
  await page.getByTestId('history-detail').getByTestId('final-result').scrollIntoViewIfNeeded();
  await captureDesktop(desktop, page, { path: path.join(artifacts, `task24-${mode}-history.png`) });
  assert.equal((await desktop.evaluate(() => globalThis.ollamaLiveRequests)).length, 0, 'Restart must not generate.');
  assert.equal(unsafe, false); assert.deepEqual(errors, []);
  report.result = 'PASS'; report.stage = 'complete';
} catch (cause) {
  report.result = 'FAIL'; report.failure = cause instanceof assert.AssertionError ? cause.message : String(cause?.message ?? 'Verification failed');
  if (desktop) { observed = await desktop.evaluate(() => globalThis.ollamaLiveRequests).catch(() => observed); report.appRequests = Math.max(report.appRequests, observed.length); report.http = observed; }
  process.exitCode = 1;
} finally {
  clearInterval(monitoring); cancelDirect.abort();
  await desktop?.close(); await vite?.close();
  while (sampling) await new Promise((resolve) => setTimeout(resolve, 50));
  report.resourceProtectionTriggered = unsafe; report.errors = errors;
  assert.equal(path.dirname(profile), path.resolve(tmpdir())); assert.ok(path.basename(profile).startsWith('seohokim-ollama-live-'));
  await rm(profile, { recursive: true, force: true }); report.profileRemoved = true;
  await writeFile(path.join(artifacts, `task24-ollama-live-${mode}.json`), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, samples: { count: report.samples.length, minAvailableRamGiB: Math.min(...report.samples.map(s=>s.availableRamGiB)),
    peakGpuMiB: Math.max(...report.samples.map(s=>s.usedMiB)), peakGpuPercent: Math.max(...report.samples.map(s=>s.gpuPercent)) } }));
}
