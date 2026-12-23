// Manual, one-use, local-only runner. No generation occurs without explicit approval.
import { mkdir, writeFile, rename, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fetchLocalOllama, ollamaInstalled } from '../electron/providers/ollama.ts';
import { createWritingEvaluator, WRITING_VERSION, WRITING_TASKS, writingPromptHash } from './writing-evaluation.ts';

const approvedHash = 'ed50a0cdc5a7168af30f5cea2f977d90660d6886301e0797c9e614d46e5a8f86';
if (writingPromptHash() !== approvedHash) throw Error('PROMPT_SET_CHANGED: new review and approval required');
if (!process.argv.includes('--approved-six-local-writing')) {
  console.log(JSON.stringify({ state: 'AWAITING_USER_APPROVAL', realModelRequests: 0, maximumRequests: 6,
    promptHash: approvedHash, tasks: WRITING_TASKS.map(({ id, title, min, max }) => ({ id, title, min, max })) }));
  process.exit(0);
}
// The flag records an already-received human approval; it is not itself consent.
const root = fileURLToPath(new URL('../', import.meta.url));
const directory = path.join(root, 'artifacts', 'task26-writing-v1');
await mkdir(directory, { recursive: true });
await writeFile(path.join(directory, 'approval-used.json'), JSON.stringify({ version: WRITING_VERSION, promptHash: approvedHash,
  usedAt: new Date().toISOString(), maximumRequests: 6 }), { flag: 'wx' });
process.env.OLLAMA_NO_CLOUD = '1'; process.env.OLLAMA_HOST = '127.0.0.1:11434';
for (const key of Object.keys(process.env)) if (key.startsWith('SEOHOKIM_LOOP_') || /API_KEY/.test(key)) delete process.env[key];
const stop = new AbortController();
const cancelFile = path.join(directory, 'STOP');
const cancel = () => stop.abort(); process.once('SIGINT', cancel); process.once('SIGTERM', cancel);
const run = promisify(execFile); const samples = [];
let monitorIssue; let sampling;
async function collect() {
  try {
    if (await readFile(cancelFile).then(() => true, () => false)) { monitorIssue = 'USER_CANCELLED'; stop.abort(); return; }
    const [memory, gpu] = await Promise.all([
      run('powershell.exe', ['-NoProfile', '-Command', '(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory'], { windowsHide: true, timeout: 10000 }),
      run('nvidia-smi', ['--query-gpu=memory.used,memory.free,utilization.gpu', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 5000 }),
    ]);
    const availableRamGiB = Number(memory.stdout.trim()) / 1048576;
    const [usedMiB, freeMiB, gpuPercent] = gpu.stdout.trim().split(/,\s*/).map(Number);
    if (![availableRamGiB, usedMiB, freeMiB, gpuPercent].every(Number.isFinite)) throw Error();
    samples.push({ at: new Date().toISOString(), availableRamGiB, usedMiB, freeMiB, gpuPercent });
    if (availableRamGiB < 8 || freeMiB < 512 || (samples.length === 1 && freeMiB < 4096)) { monitorIssue = 'MEMORY_LIMIT'; stop.abort(); }
  } catch { monitorIssue = 'RESOURCE_MEASUREMENT_UNAVAILABLE'; stop.abort(); }
}
function sample() {
  if (!sampling) sampling = collect().finally(() => { sampling = undefined; });
  return sampling;
}
const indent = (value) => String(value ?? '(출력 없음)').split('\n').map((line) => `    ${line}`).join('\n');
async function save(report) {
  const result = { ...report, memorySamples: [...samples], monitorIssue };
  const temporary = path.join(directory, 'report.json.tmp');
  await writeFile(temporary, JSON.stringify(result, null, 2)); await rename(temporary, path.join(directory, 'report.json'));
  const sections = report.items.map((item) => `## ${item.id}. ${item.title}\n\n상태: ${item.phase}; 정상 완료: ${item.completed}; 응답 시간: ${item.elapsedMs ?? '미측정'} ms\n\n사람 검토: pending (점수 미부여)\n\nPrompt:\n\n${indent(item.prompt)}\n\nOutput 원문:\n\n${indent(item.output)}\n\n자동 검사:\n\n${item.automatic.map((check) => `- ${check.passed ? '통과' : '실패'}: ${check.name}`).join('\n') || '- 미실행'}\n\n문제: ${item.issue ?? '자동 검사 외 의미·문체는 사람 검토 필요'}\n`);
  await writeFile(path.join(directory, 'review.md'), `# Qwen 한국어 작성 평가\n\n대상: ${report.target.modelId}\n\nDigest: ${report.target.digest}\n\n요청 시도: ${report.requests}/6; Quality: ${report.qualityState}; Auto: 비활성\n\n이 보고서는 가상 공개 평가 자료이며 사용자 Loop History가 아닙니다. 자동 검사 통과는 사실 충실도나 문장 품질의 합격을 뜻하지 않습니다. 각 과제의 지시 준수·사실 충실도·논리적 흐름·한국어 자연스러움·완성도를 사용자가 각각 0~2점으로 평가해주세요. 항목별 8/10 이상, 중대한 위반 없음, 명시적 결과 승인 전에는 verified로 처리하지 않습니다.\n\n${sections.join('\n')}`);
}
await sample();
const monitoring = setInterval(() => { void sample(); }, 5000);
try {
  const evaluate = createWritingEvaluator({ fetch: fetchLocalOllama, source: 'local_execution', installed: ollamaInstalled,
    save, beforeRequest: async () => { await sample(); if (stop.signal.aborted) throw Error('RESOURCE_OR_CANCELLATION_STOP'); } });
  const report = await evaluate(true, stop.signal);
  console.log(JSON.stringify({ phase: report.phase, requests: report.requests, completed: report.items.filter((item) => item.completed).length,
    qualityState: report.qualityState, humanReview: 'pending', issue: report.issue, monitorIssue, directory }));
} finally {
  clearInterval(monitoring); await sampling;
  process.removeListener('SIGINT', cancel); process.removeListener('SIGTERM', cancel);
}
