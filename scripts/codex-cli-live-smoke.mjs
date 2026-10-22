// Opt-in only. This is deliberately excluded from npm test and all offline smoke suites.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { launchDesktop } from './smoke-window.mjs';

// Serialized into the isolated main test bootstrap. Observe the actual process;
// never replace its output, CLI arguments, authentication or application result.
function installProcessObservation() {
  const childProcess = require('node:child_process');
  const originalSpawn = childProcess.spawn;
  globalThis.codexLiveDiagnostics = { processStarted: false, processClosed: false, apiKeyInherited: false };
  globalThis.codexLiveDirectories = [];
  childProcess.spawn = function (file, args, options) {
    const child = originalSpawn(file, args, options);
    if (require('node:path').basename(file).toLowerCase() === 'codex.exe' && args[0] === 'exec' && !args.includes('--help')) {
      const diagnostics = globalThis.codexLiveDiagnostics;
      diagnostics.processStarted = !!child.pid;
      globalThis.codexLivePid = child.pid;
      child.once('close', (code) => { diagnostics.processClosed = true; diagnostics.exitCode = code; });
    }
    return child;
  };
  require('node:module').syncBuiltinESMExports();
}

function inspectPrivateResult(result) {
  const diagnostics = globalThis.codexLiveDiagnostics;
  diagnostics.stdoutBytes = Buffer.byteLength(result.stdout);
  diagnostics.stderrBytes = Buffer.byteLength(result.stderr);
  diagnostics.exitCode = result.code;
  diagnostics.eventCounts = {};
  diagnostics.jsonLinesValid = result.stdout.trim().length > 0;
  const allowed = ['thread.started', 'turn.started', 'turn.completed', 'turn.failed', 'item.started', 'item.updated', 'item.completed', 'error'];
  for (const line of result.stdout.split(/\r?\n/).filter(Boolean)) {
    try {
      const event = JSON.parse(line);
      const type = allowed.includes(event.type) ? event.type : 'unknown';
      diagnostics.eventCounts[type] = (diagnostics.eventCounts[type] ?? 0) + 1;
      if (event.type === 'item.completed' && event.item?.type === 'agent_message') diagnostics.exactCliText = event.item.text?.trim() === 'LOOP_OK';
    } catch { diagnostics.jsonLinesValid = false; }
  }
  const privateText = result.stderr + '\n' + result.stdout;
  diagnostics.failureSignals = {
    configuration: /failed to load.*config|unknown (field|configuration)|reserved built-in|strict.config/i.test(privateText),
    authentication: /unauthorized|authentication.*fail|token.*expired|not logged in|401/i.test(privateText),
    modelAccess: /model_not_found|model.*not.*(supported|available)/i.test(privateText),
    usageLimit: /usage_limit|quota.*exceed|rate_limit/i.test(privateText),
    network: /connection.*(fail|reset|closed)|error sending request|dns|reconnecting|stream disconnected/i.test(privateText),
    sandbox: /sandbox.*(error|fail|not supported)|unsupported.*sandbox/i.test(privateText),
  };
  // Only identifiers from a configuration-error diagnostic, never full lines.
  const key = result.stderr.match(/unknown (?:configuration )?(?:field|key) [`'"]([a-zA-Z0-9_.]+)[`'"]/);
  if (key) diagnostics.unknownConfigKey = key[1];
}

if (!process.argv.includes('--approved-one-request')) {
  console.log('SKIP: requires explicit approval for one ChatGPT-plan request; pass --approved-one-request only after approval.');
  process.exit(0);
}
const root = fileURLToPath(new URL('../', import.meta.url));
const profile = await mkdtemp(path.join(tmpdir(), 'seohokim-codex-live-'));
const entry = path.join(profile, 'live.cjs');
await writeFile(entry, `const Module=require('node:module'); const original=Module._load;
const {CodexCliProvider}=require(${JSON.stringify(path.join(root, 'dist-electron/electron/providers/codex-cli.js'))});
const {runCliProcess}=require(${JSON.stringify(path.join(root, 'dist-electron/electron/codex-process.js'))});
globalThis.codexLiveCount=0;
(${installProcessObservation.toString()})();
const inspectPrivateResult=${inspectPrivateResult.toString()};
Module._load=function(name,parent,...rest){
 if(name==='./providers/codex-cli.js')return {CodexCliProvider:class extends CodexCliProvider{
  constructor(enabled){super(enabled,{run:async(command,args,options)=>{
   const generating=args[0]==='exec'&&!args.includes('--help');
   if(generating) {
    if(++globalThis.codexLiveCount>1) throw new Error('Second model invocation blocked');
    globalThis.codexLiveDirectories.push(options.cwd);
    globalThis.codexLiveDiagnostics.apiKeyInherited=Object.keys(options.env).some(key=>/API_KEY/i.test(key));
   }
   try {
    const result=await runCliProcess(command,args,options);
    if(generating) inspectPrivateResult(result);
    return result;
   } catch(error) {
    if(generating) globalThis.codexLiveDiagnostics.runnerFailure=['CANCELLED','TIMEOUT','CLI_OUTPUT_LIMIT','CLI_TERMINATION_FAILED','EXECUTION_FAILED'].includes(error.code)?error.code:'UNKNOWN';
    throw error;
   }
  }});}
 }};
 return original.call(this,name,parent,...rest);
};
require(${JSON.stringify(path.join(root, 'dist-electron/electron/main.cjs'))});
`);
const env = { ...process.env, SEOHOKIM_LOOP_CODEX_LOCAL: '1' };
delete env.ELECTRON_RUN_AS_NODE;
for (const name of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'SEOHOKIM_LOOP_OPENAI_API_KEY', 'SEOHOKIM_LOOP_ANTHROPIC_API_KEY']) delete env[name];
let desktop;
const request = '다음 문자열만 정확히 출력하세요: LOOP_OK';
let report = { approved: true, cliExecCount: 0, result: 'NOT_RUN', exactOutput: false, loopCompleted: false, historySaved: false, stage: 'startup' };
const exists = async (file) => access(file).then(() => true, () => false);
let workDirectories = [];
try {
  desktop = await launchDesktop({ executablePath: electron, args: [entry, `--user-data-dir=${profile}`], cwd: root, env, timeout: 45_000 });
  const page = await desktop.firstWindow();
  await page.locator('#execution-mode').waitFor();
  const listed = await page.evaluate(() => window.seohoKimLoop.listProviders());
  const local = listed.ok && listed.value.find((p) => p.id === 'codex-cli-local');
  if (!local?.configured) { report.result = `SKIP_${local?.unavailableReason ?? 'UNAVAILABLE'}`; }
  else {
    report.chatGptLoginConfirmed = true;
    report.stage = 'single-execution';
    await page.locator('#execution-mode').selectOption('single');
    await page.locator('#provider').selectOption('codex-cli-local');
    await page.locator('#request').fill(request);
    await page.getByRole('button', { name: 'Start Loop', exact: true }).click();
    await page.locator('[data-testid="loop"][data-status="completed"], [data-testid="loop"][data-status="failed"]').waitFor({ timeout: 90_000 });
    const completed = await page.locator('[data-testid="loop"][data-status="completed"]').count();
    report.loopCompleted = completed === 1;
    if (completed) {
      const output = await page.locator('.final-output').innerText();
      report.exactOutput = output.trim() === 'LOOP_OK';
      report.finalResultVisible = await page.locator('.final-output').isVisible();
      report.result = report.exactOutput ? 'PASS' : 'OUTPUT_MISMATCH';
      report.stage = 'history-save';
      await page.locator('[data-testid="history-save"][data-phase="saved"]').waitFor();
      await page.getByRole('navigation').getByRole('button', { name: '기록', exact: true }).click();
      await page.getByTestId('history').getByText(request, { exact: true }).first().waitFor();
      report.historySaved = true;
    } else {
      const text = await page.getByTestId('loop').innerText();
      report.result = text.match(/\[(CLI_[A-Z_]+|TIMEOUT|EXECUTION_FAILED|CANCELLED)\]/)?.[1] ?? 'FAILED';
    }
  }
  report.stage = 'verification-finished';
} catch { report.result = 'SMOKE_FAILED'; }
finally {
 if (desktop) {
  report.cliExecCount = await desktop.evaluate(() => globalThis.codexLiveCount).catch(() => -1);
  report.diagnostics = await desktop.evaluate(() => {
    const result = globalThis.codexLiveDiagnostics;
    try { if (!globalThis.codexLivePid) throw new Error(); process.kill(globalThis.codexLivePid, 0); result.processStillAlive = true; }
    catch { result.processStillAlive = false; }
    return result;
  }).catch(() => ({ observationUnavailable: true }));
  workDirectories = await desktop.evaluate(() => globalThis.codexLiveDirectories).catch(() => []);
 }
  await desktop?.close(); await rm(profile, { recursive: true, force: true });
  report.profileRemoved = !await exists(profile);
  report.workDirectoriesRemoved = workDirectories.length > 0 && (await Promise.all(workDirectories.map(exists))).every((present) => !present);
  await mkdir(path.join(root, 'artifacts'), { recursive: true });
  await writeFile(path.join(root, 'artifacts/task22-codex-live-final.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
assert.ok(report.cliExecCount >= 0 && report.cliExecCount <= 1);
if (report.result !== 'PASS') process.exitCode = 1;
