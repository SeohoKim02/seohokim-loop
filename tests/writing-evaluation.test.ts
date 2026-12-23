import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWritingEvaluator, checkWritingOutput, matchesWritingTarget, WRITING_TARGET, WRITING_TASKS, writingPromptHash } from '../scripts/writing-evaluation.ts';
import type { WritingReport } from '../scripts/writing-evaluation.ts';
import { modelQualityState } from '../src/application/model-quality.ts';

const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
const goodOutputs = [
  '바람도서관을 찾아주신 방문자께서는 젖은 우산을 입구 우산꽂이에 보관해 주시기 바랍니다. 비 오는 날에는 안내에 따라 우산을 보관해 주시면 감사하겠습니다.',
  '자료실 운영 보고\n\n소나무자료실의 이번 회차 예약은 12건이며, 이 가운데 실제 이용은 9건이고 취소는 3건으로 확인되었습니다. 취소 이유는 별도로 조사하지 않아 미확인 상태이므로 구체적인 원인을 설명하기는 어렵습니다.',
  '회의 전에 자료를 검토하신 뒤 검토 의견을 보내주시기를 부탁드립니다.',
  '- 물결공방 체험에는 10명이 신청했으며, 그중 8명이 참석하고 2명은 불참했습니다.\n- 후속 체험 일정은 아직 미정입니다.\n- 만족도 조사는 진행하지 않아 관련 결과는 없습니다.',
  '새봄센터 작은쉼터는 조용히 쉬어 갈 수 있는 공간입니다. 함께 쉬는 이용자들을 위해 대화 소리를 작게 해 주시기 바랍니다.\n\n이용을 마친 뒤에는 사용한 자리를 정리해 주시기 바랍니다. 작은 배려로 서로 편안하게 쉴 수 있도록 안내에 협조해 주시면 감사하겠습니다.',
  '다온전시는 현재 준비 중이며, 개최일과 참가비는 아직 미정입니다. 제공된 정보만으로는 구체적인 개최일이나 참가비를 안내할 수 없습니다.',
];
function fixture(options: { approved?: boolean; failure?: 'http' | 'empty' | 'truncated' | 'invalid' | 'timeout'; digest?: string; signal?: AbortSignal; beforeRequest?: () => Promise<void>; changeAtChat?: boolean; source?: WritingReport['source']; outputTransform?: (value: string) => string } = {}) {
  let chatCalls = 0; let metadataCalls = 0; const prompts: string[] = []; const saved: WritingReport[] = [];
  const fetcher: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input)); assert.equal(url.origin, 'http://127.0.0.1:11434');
    assert.deepEqual(init.headers, { 'Content-Type': 'application/json' });
    if (url.pathname === '/api/version') return json({ version: WRITING_TARGET.runtimeVersion });
    if (url.pathname === '/api/tags') { metadataCalls++; return json({ models: [{ name: WRITING_TARGET.modelId, model: WRITING_TARGET.modelId,
      digest: options.changeAtChat && metadataCalls > 1 ? 'b'.repeat(64) : options.digest ?? WRITING_TARGET.digest, size: 1000, details: { format: 'gguf' } }] }); }
    if (url.pathname === '/api/show') return json({ details: { format: 'gguf', quantization_level: WRITING_TARGET.quantization }, model_info: { architecture: 'test' }, capabilities: ['completion'] });
    assert.equal(url.pathname, '/api/chat'); chatCalls++;
    const body = JSON.parse(String(init.body)); const request = JSON.parse(body.messages[1].content);
    assert.equal(body.model, WRITING_TARGET.modelId); assert.deepEqual(request.context, []);
    assert.equal(request.request, WRITING_TASKS[chatCalls - 1]!.prompt); prompts.push(request.request);
    if (options.failure === 'timeout') return new Promise((_resolve, reject) => { init.signal?.addEventListener('abort', () => reject(Error('private-secret')), { once: true }); });
    if (options.failure === 'http') return new Response('private-secret', { status: 503 });
    if (options.failure === 'invalid') return new Response('{', { headers: { 'content-type': 'application/json' } });
    return json({ model: WRITING_TARGET.modelId, done: true, done_reason: options.failure === 'truncated' ? 'length' : 'stop',
      message: { role: 'assistant', content: options.failure === 'empty' ? '' : options.outputTransform?.(goodOutputs[chatCalls - 1]!) ?? goodOutputs[chatCalls - 1] }, eval_count: 42, eval_duration: 5000000 });
  };
  const evaluate = createWritingEvaluator({ fetch: fetcher, installed: async () => true, source: options.source ?? 'fake', timeoutMs: options.failure === 'timeout' ? 30 : 1000,
    save: async (report) => { saved.push(report); }, beforeRequest: options.beforeRequest });
  return { evaluate, run: () => evaluate(options.approved ?? true, options.signal), saved, count: () => chatCalls, prompts };
}
test('six independent prompts and model digest are fixed before approval', () => {
  assert.equal(WRITING_TASKS.length, 6); assert.deepEqual(WRITING_TASKS.map((task) => task.id), ['A', 'B', 'C', 'D', 'E', 'F']);
  assert.equal(writingPromptHash(), 'ed50a0cdc5a7168af30f5cea2f977d90660d6886301e0797c9e614d46e5a8f86');
  assert.ok(Object.isFrozen(WRITING_TASKS)); assert.ok(WRITING_TASKS.every(Object.isFrozen));
});
for (let index = 0; index < 6; index++) test(`objective fixture ${index + 1} passes without claiming human review`, () => {
  const checks = checkWritingOutput(WRITING_TASKS[index]!, goodOutputs[index]!);
  assert.deepEqual(checks.filter((check) => !check.passed), []);
});
test('automatic checks reject wrong numeric facts, lengths, paragraphs, forbidden phrases and title', () => {
  assert.ok(checkWritingOutput(WRITING_TASKS[1]!, goodOutputs[1]!.replace('9건', '99건')).some((check) => !check.passed));
  assert.ok(checkWritingOutput(WRITING_TASKS[0]!, '짧음').some((check) => !check.passed));
  assert.ok(checkWritingOutput(WRITING_TASKS[4]!, goodOutputs[4]!.replace('\n\n', '')).some((check) => !check.passed));
  assert.ok(checkWritingOutput(WRITING_TASKS[5]!, 'ZEBRA').some((check) => !check.passed));
  assert.ok(checkWritingOutput(WRITING_TASKS[1]!, goodOutputs[1]!.replace('자료실 운영 보고', '제목')).some((check) => !check.passed));
});
test('approval absence sends no metadata or generation and writes no results', async () => {
  const setup = fixture({ approved: false }); await assert.rejects(setup.run(), /APPROVAL_REQUIRED/);
  assert.equal(setup.count(), 0); assert.equal(setup.saved.length, 0);
});
test('six fake Single work executions preserve raw results, pending human review and unchanged quality', async () => {
  const setup = fixture(); const report = await setup.run();
  assert.equal(setup.count(), 6); assert.equal(report.requests, 6); assert.equal(report.phase, 'finished');
  assert.equal(report.qualityState, 'not_evaluated'); assert.equal(report.humanApproval, false); assert.equal(report.autoEnabled, false);
  assert.equal(report.externalAiRequests, 0); assert.deepEqual(report.items.map((item) => item.output), goodOutputs);
  assert.ok(report.items.every((item) => item.completed && item.humanReview.status === 'pending' && item.humanReview.scores === null));
  assert.ok(report.items.every((item) => item.automatic.every((check) => check.passed)));
  assert.equal(report.items[0]!.metrics?.eval_count, 42); assert.equal(report.items[0]!.metrics?.load_duration, undefined);
  assert.equal(modelQualityState(report.model, 'write', []), 'not_evaluated');
  await assert.rejects(setup.run(), /ALREADY_USED/); assert.equal(setup.count(), 6);
  assert.equal(setup.saved.filter((snapshot) => snapshot.phase === 'evaluating' && snapshot.requests === 1)[0]!.items[0]!.output, undefined);
});
for (const digest of ['', 'b'.repeat(64)]) test(`wrong or absent digest consumes zero generation attempts (${digest.slice(0, 1)})`, async () => {
  const setup = fixture({ digest }); const report = await setup.run();
  assert.equal(setup.count(), 0); assert.equal(report.requests, 0); assert.equal(report.qualityState, 'stale');
});
test('digest changed between preflight and execution is blocked before chat', async () => {
  const setup = fixture({ changeAtChat: true }); const report = await setup.run();
  assert.equal(setup.count(), 0); assert.equal(report.qualityState, 'stale');
});
for (const failure of ['http', 'empty', 'truncated', 'invalid', 'timeout'] as const) test(`execution ${failure} stops without retry or fallback`, async () => {
  const setup = fixture({ failure }); const report = await setup.run();
  assert.equal(setup.count(), 1); assert.equal(report.items[0]!.completed, false);
  assert.equal(report.items[0]!.phase, 'failed'); assert.ok(report.items.slice(1).every((item) => item.phase === 'not_evaluated'));
  assert.doesNotMatch(JSON.stringify(report), /private-secret/);
});
test('pre-cancellation and memory protection never start generation', async () => {
  const stop = new AbortController(); stop.abort();
  const cancelled = fixture({ signal: stop.signal }); await cancelled.run(); assert.equal(cancelled.count(), 0);
  const memory = fixture({ beforeRequest: async () => { throw Error('memory'); } }); await memory.run(); assert.equal(memory.count(), 0);
});
test('cancellation interrupts actual in-flight provider path and prevents all later tasks', async () => {
  const stop = new AbortController(); const setup = fixture({ failure: 'timeout', signal: stop.signal });
  const pending = setup.run(); const timer = setTimeout(() => stop.abort(), 10);
  const report = await pending; clearTimeout(timer);
  assert.equal(setup.count(), 1); assert.equal(report.items[0]!.phase, 'cancelled');
  assert.ok(report.items.slice(1).every((item) => item.phase === 'not_evaluated'));
});
test('identity helper never accepts missing model information', () => { assert.equal(matchesWritingTarget(), false); });
test('even real-labelled synthetic success cannot finalize verified without human approval', async () => {
  const report = await fixture({ source: 'local_execution' }).run();
  assert.equal(report.qualityState, 'not_evaluated'); assert.equal(report.humanApproval, false);
  assert.ok(report.items.every((item) => item.humanReview.status === 'pending'));
});
test('real-labelled execution failure is failed, never averaged into a pass', async () => {
  const report = await fixture({ source: 'local_execution', failure: 'truncated' }).run();
  assert.equal(report.qualityState, 'failed'); assert.equal(report.items[0]!.output, goodOutputs[0]);
  assert.equal(report.items[0]!.completed, false); assert.equal(report.requests, 1);
});

test('reported outputLength uses the same normalization as checks while preserving raw output', async () => {
  const transform = (text: string) => ` \r\n${text.replace(/\n/g, '\r\n')}\r\n `;
  const setup = fixture({ outputTransform: transform });
  const report = await setup.run();
  assert.equal(setup.count(), 6); // Injected fake transport only.
  for (const [index, item] of report.items.entries()) {
    assert.equal(item.output, transform(goodOutputs[index]!));
    assert.equal(item.outputLength, [...goodOutputs[index]!].length);
    assert.ok(item.automatic.every(check => check.passed));
  }
});
