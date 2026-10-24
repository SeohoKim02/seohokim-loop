import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inspectWritingConstraints, measureWritingText } from '../src/application/writing-constraints.ts';
import type { WritingConstraints } from '../src/application/writing-constraints.ts';
import { checkWritingOutput, WRITING_TASKS, WRITING_TARGET, writingPromptHash } from '../scripts/writing-evaluation.ts';
import type { WritingReport } from '../scripts/writing-evaluation.ts';
import { modelQualityState } from '../src/application/model-quality.ts';
import { modelRoles } from '../src/providers/model-capability.ts';
import { roleEligibility } from '../src/application/role-eligibility.ts';
import { autoProviderPool, selectAlternativeProvider } from '../src/application/auto-router.ts';
import type { ProviderConnection } from '../src/providers/provider-registry.ts';

// Byte-for-byte copy of the already completed 26th-stage run. No model replay.
const bytes = readFileSync(new URL('./fixtures/qwen-writing-v1.json', import.meta.url));
const record: WritingReport = JSON.parse(bytes.toString('utf8'));
function rules(task: typeof WRITING_TASKS[number]): WritingConstraints {
  return { minLength: task.min, maxLength: task.max, requiredLiterals: task.keywords,
    format: { paragraphs: task.paragraphs, sentencePeriods: task.sentences,
      ...(task.id === 'B' ? { title: '자료실 운영 보고' } : {}),
      ...(task.id === 'C' ? { ending: '부탁드립니다.' } : {}),
      ...(task.id === 'D' ? { bulletLines: 3 } : {}),
      ...(task.id === 'E' ? { periodsPerParagraph: 2 } : {}) } };
}

test('archived actual evidence preserves every byte, identity, time, prompts and pending review', () => {
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'ff1d62e7c80420dacefaa337fdbe1700768e97bed569c8ad7f7d335a70e3a9f3');
  assert.equal(record.createdAt, '2026-10-23T19:18:01.716Z');
  assert.deepEqual(record.target, WRITING_TARGET);
  assert.equal(record.model!.identity.digest, WRITING_TARGET.digest);
  assert.equal(record.promptHash, writingPromptHash());
  assert.equal(record.requests, 6); // Historical count, not calls made by these tests.
  assert.equal(record.source, 'local_execution');
  assert.equal(record.qualityState, 'failed');
  assert.equal(record.humanApproval, false); assert.equal(record.autoEnabled, false);
  for (const [index, item] of record.items.entries()) {
    assert.equal(item.prompt, WRITING_TASKS[index]!.prompt);
    assert.equal(item.completed, true);
    assert.deepEqual(item.humanReview, { status: 'pending', scores: null });
  }
});

test('frozen v1 criteria still reproduce exactly 41/46 and A,D only; no new quality claim', () => {
  const checks = record.items.map((item, index) => checkWritingOutput(WRITING_TASKS[index]!, item.output!));
  assert.deepEqual(checks, record.items.map(item => item.automatic));
  assert.equal(checks.flat().length, 46);
  assert.equal(checks.flat().filter(check => check.passed).length, 41);
  assert.deepEqual(record.items.filter((_, index) => checks[index]!.every(check => check.passed)).map(item => item.id), ['A', 'D']);
});

const lengths = [72, 79, 41, 84, 98, 38];
for (const [index, task] of WRITING_TASKS.entries()) test(`${task.id}: saved raw output and length remain exact under extracted counting`, () => {
  const item = record.items[index]!;
  const before = JSON.stringify(item);
  const result = inspectWritingConstraints(item.output!, rules(task));
  assert.equal(result.length, lengths[index]);
  assert.equal(result.length, item.outputLength);
  assert.equal(result.humanReview, 'pending');
  assert.equal(JSON.stringify(item), before);
});

test('B,E,F remain under minimum by exactly 1,2,12 with no tolerance or padding', () => {
  for (const [index, shortfall] of [[1, 1], [4, 2], [5, 12]] as const) {
    const result = inspectWritingConstraints(record.items[index]!.output!, rules(WRITING_TASKS[index]!));
    assert.deepEqual(result.objectiveIssues.map(issue => issue.code), ['LENGTH_UNDER_MINIMUM']);
    const issue = result.objectiveIssues[0]!;
    assert.equal(issue.code, 'LENGTH_UNDER_MINIMUM');
    if (issue.code === 'LENGTH_UNDER_MINIMUM') assert.equal(issue.shortfall, shortfall);
  }
});

test('C exposes literal and punctuation failures without claiming its whole meaning is missing', () => {
  const result = inspectWritingConstraints(record.items[2]!.output!, rules(WRITING_TASKS[2]!));
  assert.deepEqual(result.objectiveIssues.map(issue => issue.code), ['REQUIRED_CONTENT_MISSING', 'FORMAT_VIOLATION']);
  assert.match(result.objectiveIssues[0]!.message, /같은 의미의 다른 표현/);
  assert.ok(result.objectiveIssues.some(issue => issue.code === 'FORMAT_VIOLATION' && issue.rule === 'sentence_periods'));
  // The suffix can pass despite the nonsensical "끝을 부탁드립니다." sentence.
  assert.ok(!result.objectiveIssues.some(issue => issue.code === 'FORMAT_VIOLATION' && issue.rule === 'ending'));
});

test('A and D objective passes never certify meaning, style or user approval', () => {
  for (const index of [0, 3]) {
    const result = inspectWritingConstraints(record.items[index]!.output!, rules(WRITING_TASKS[index]!));
    assert.deepEqual(result.objectiveIssues, []);
    assert.equal(result.humanReview, 'pending');
    assert.deepEqual(Object.keys(result).sort(), ['humanReview', 'length', 'objectiveIssues', 'rawLength']);
  }
});

test('length uses Unicode code points, not UTF-16 units, graphemes or bytes', () => {
  for (const [text, count] of [['한글', 2], ['가😀', 2], ['가'.normalize('NFD'), 2], ['👨‍👩‍👧‍👦', 7]] as const) {
    assert.equal(measureWritingText(text).length, count);
  }
  assert.equal('가😀'.length, 3); // Distinguish JS string.length from this contract.
});

test('only CRLF and outer whitespace normalize; inner spaces and Markdown characters count', () => {
  const raw = ' \t\r\n가  나\r\n- 다.  \r\n\n';
  const measured = measureWritingText(raw);
  assert.equal(measured.text, '가  나\n- 다.');
  assert.equal(measured.length, 9);
  assert.equal(measureWritingText('**가**').length, 5);
  assert.equal(measureWritingText('가  \n나').length, 5);
  assert.equal(measureWritingText('\t \r\n').length, 0);
  assert.equal(measureWritingText('가\r나').length, 3); // Lone CR is not silently rewritten.
  assert.equal(measureWritingText('가\n\n나').length, 4);
});

test('literal absence is a proxy: a synonym can preserve meaning while missing the required string', () => {
  const result = inspectWritingConstraints('자료를 살펴보고 의견을 보내주세요.', { minLength: 1, maxLength: 100, requiredLiterals: ['검토'] });
  assert.equal(result.objectiveIssues[0]!.code, 'REQUIRED_CONTENT_MISSING');
  assert.equal(result.humanReview, 'pending');
  // Conversely, keyword presence cannot detect a negated factual claim.
  const negated = inspectWritingConstraints('만족도 조사는 하지 않은 것이 아닙니다.', { minLength: 1, maxLength: 100, requiredLiterals: ['만족도', '조사'] });
  assert.deepEqual(negated.objectiveIssues, []);
  assert.equal(negated.humanReview, 'pending');
});

test('diagnostic messages never echo raw output, required text or arbitrary error content', () => {
  const secret = 'fake-credential-for-test';
  const result = inspectWritingConstraints(secret, { minLength: 50, maxLength: 80, requiredLiterals: [`${secret}-missing`],
    format: { paragraphs: 2, sentencePeriods: 2, title: secret, ending: secret } });
  assert.doesNotMatch(JSON.stringify(result), /fake-credential/);
  assert.throws(() => inspectWritingConstraints(secret, { minLength: 100, maxLength: 0 }), /^Error: INVALID_WRITING_CONSTRAINTS$/);
});

test('boundary counts and format constraints report issues without changing the output', () => {
  assert.deepEqual(inspectWritingConstraints('가나', { minLength: 2, maxLength: 2 }).objectiveIssues, []);
  assert.equal(inspectWritingConstraints('가나다', { minLength: 2, maxLength: 2 }).objectiveIssues[0]!.code, 'LENGTH_OVER_MAXIMUM');
  const c: WritingConstraints = { minLength: 0, maxLength: 100, format: { paragraphs: 2, sentencePeriods: 2,
    title: '제목', ending: '드립니다.', bulletLines: 3, periodsPerParagraph: 2 } };
  const before = JSON.stringify(c);
  const result = inspectWritingConstraints('다른 제목\n\n한 문장.', c);
  assert.deepEqual(result.objectiveIssues.filter(issue => issue.code === 'FORMAT_VIOLATION').map(issue => issue.rule),
    ['sentence_periods', 'title', 'ending', 'bullet_lines', 'periods_per_paragraph']);
  assert.equal(JSON.stringify(c), before);
  assert.ok(inspectWritingConstraints('한 문장.', c).objectiveIssues.some(issue => issue.code === 'FORMAT_VIOLATION' && issue.rule === 'paragraphs'));
});

test('invalid numeric conditions fail closed rather than relaxing the request', () => {
  for (const value of [NaN, Infinity, -1, 1.5]) {
    assert.throws(() => inspectWritingConstraints('가', { minLength: value, maxLength: 10 }), /INVALID_WRITING_CONSTRAINTS/);
  }
  assert.throws(() => inspectWritingConstraints('가', { minLength: 1, maxLength: 10, requiredLiterals: [''] }), /INVALID_WRITING_CONSTRAINTS/);
  assert.throws(() => inspectWritingConstraints('가', { minLength: 1, maxLength: 10, format: { paragraphs: 0, sentencePeriods: 1 } }), /INVALID_WRITING_CONSTRAINTS/);
});

test('saved model remains unverified and excluded from Auto and fallback after diagnostics', () => {
  const connection: ProviderConnection = { id: 'ollama-local', displayName: 'Local model', type: 'ollama', configured: true,
    singleOnly: true, supportsConnectionCheck: false,
    modelPolicy: { model: record.model, installed: true, serverAvailable: true, permitted: false, costAllowed: true,
      concurrencyAllowed: true, evaluations: [] } };
  const registry = { list: () => [connection], get: () => { throw Error('Must not resolve a provider'); } };
  for (const role of modelRoles) {
    assert.equal(modelQualityState(record.model, role, []), 'not_evaluated');
    assert.deepEqual(roleEligibility(connection, role), { eligible: false, reason: 'single_only' });
  }
  assert.throws(() => autoProviderPool(registry));
  assert.equal(selectAlternativeProvider(registry, 'other', { role: 'write' }), undefined);
  assert.deepEqual(connection.modelPolicy!.evaluations, []);
});
