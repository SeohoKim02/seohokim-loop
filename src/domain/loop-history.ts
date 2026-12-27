import type { Loop, LoopStep } from './loop.ts';
import { AGENT_COMMANDS_MAX, AGENT_ROUNDS_MAX, AGENT_TEXT, AGENT_WORKERS_MAX, directorNames, failureMessages, parseSettings, validCommand, workerNames } from './agent-loop.ts';
import type { AgentEndStatus, AgentQuestion, AgentRecord, AgentRound, AgentRun } from './agent-loop.ts';

export const HISTORY_LIMIT = 100;
export const HISTORY_BYTES = 2 * 1024 * 1024;
export type HistoryMode = 'auto' | 'single' | 'manual';
export type HistoryStep = Pick<LoopStep, 'id' | 'title' | 'role' | 'assignedProvider' | 'originalProvider'
  | 'startedAt' | 'completedAt' | 'output' | 'retryCount' | 'fallbackCount'> & { status: 'completed' };
export interface LoopHistory {
  schemaVersion: 1;
  id: string;
  title: string;
  userRequest: string;
  executionMode: HistoryMode;
  createdAt: string;
  startedAt: string;
  completedAt: string;
  status: 'completed';
  finalResult: string;
  steps: HistoryStep[];
}
/** Version 2 exists only for agent loops; version 1 records keep their exact format. */
export interface AgentHistory extends Pick<LoopHistory, 'id' | 'title' | 'userRequest' | 'createdAt' | 'startedAt' | 'completedAt'> {
  schemaVersion: 2; executionMode: 'agent'; status: AgentEndStatus; agent: AgentRecord;
}
export type HistoryRecord = LoopHistory | AgentHistory;
export type HistorySummary = Pick<HistoryRecord, 'id' | 'title' | 'executionMode' | 'completedAt' | 'status'>
  & { stepCount: number; providers: { id: string; displayName: string }[] };
export type HistoryCode = 'invalid' | 'too_large' | 'limit' | 'encryption' | 'unavailable' | 'corrupt' | 'version' | 'missing' | 'conflict';
export class HistoryError extends Error {
  readonly code: HistoryCode;
  constructor(code: HistoryCode) { super('History operation failed.'); this.code = code; }
}
export function isHistoryId(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
}
function object(value: unknown, required: string[], optional: string[] = []): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HistoryError('invalid');
  const data = value as Record<string, unknown>;
  if (required.some((key) => !Object.hasOwn(data, key)) || Object.keys(data).some((key) => !required.includes(key) && !optional.includes(key))) throw new HistoryError('invalid');
  return data;
}
function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\uD800-\uDFFF]/u.test(value)) throw new HistoryError('invalid');
  return value;
}
function id(value: unknown): string { if (!isHistoryId(value)) throw new HistoryError('invalid'); return value; }
function date(value: unknown): string {
  if (typeof value !== 'string' || value.length !== 24 || !Number.isFinite(Date.parse(value))
    || new Date(value).toISOString() !== value) throw new HistoryError('invalid');
  return value;
}
function provider(value: unknown): { id: string; displayName: string } {
  const data = object(value, ['id', 'displayName']);
  const providerId = text(data.id, 100);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(providerId)) throw new HistoryError('invalid');
  return { id: providerId, displayName: text(data.displayName, 200) };
}

function integer(value: unknown, min: number, max: number): number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) throw new HistoryError('invalid');
  return value as number;
}
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new HistoryError('invalid');
  return value;
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (!allowed.includes(value as T)) throw new HistoryError('invalid');
  return value as T;
}
const verdicts = ['continue', 'done', 'ask_user', 'remove'] as const;

function validateAgent(value: unknown): AgentHistory {
  const data = object(value, ['schemaVersion', 'id', 'title', 'userRequest', 'executionMode', 'createdAt', 'startedAt', 'completedAt', 'status', 'agent']);
  oneOf(data.executionMode, ['agent']);
  const agent = object(data.agent, ['director', 'settings', 'language', 'usage', 'retries', 'projectName', 'criteria', 'maxRounds', 'allowedCommands', 'rounds', 'questions'], ['failure']);
  const director = oneOf(agent.director, ['codex', 'claude'] as const);
  const settings = parseSettings(director, agent.settings);
  if (!settings) throw new HistoryError('invalid');
  const usage = object(agent.usage, ['input', 'output'], ['cached']);
  const maxRounds = integer(agent.maxRounds, 0, AGENT_ROUNDS_MAX);
  // The limit can be lowered while a run is in progress, so it does not bound the rounds already made.
  const rounds = list(agent.rounds, AGENT_ROUNDS_MAX).map((value, index): AgentRound => {
    const round = object(value, ['index', 'instruction', 'startedAt', 'denials', 'worker', 'kind', 'model'], ['completedAt', 'report', 'review']);
    const review = round.review === undefined ? undefined : object(round.review, ['decision', 'reason']);
    return { index: integer(round.index, index + 1, index + 1), instruction: text(round.instruction, AGENT_TEXT.instruction), startedAt: date(round.startedAt),
      worker: integer(round.worker, 1, AGENT_WORKERS_MAX), kind: oneOf(round.kind, ['codex', 'claude'] as const), model: round.model === '' ? '' : text(round.model, 100),
      ...(round.completedAt !== undefined ? { completedAt: date(round.completedAt) } : {}),
      ...(round.report !== undefined ? { report: text(round.report, AGENT_TEXT.report) } : {}),
      denials: list(round.denials, 20).map((item) => text(item, 300)),
      ...(review ? { review: { decision: oneOf(review.decision, verdicts), reason: text(review.reason, AGENT_TEXT.reason) } } : {}) };
  });
  const questions = list(agent.questions, 100).map((value): AgentQuestion => {
    const question = object(value, ['afterRound', 'source', 'reason'], ['answer']);
    return { afterRound: integer(question.afterRound, 0, rounds.length), source: oneOf(question.source, ['director', 'denied', 'risky', 'removal'] as const),
      reason: text(question.reason, AGENT_TEXT.instruction), ...(question.answer !== undefined ? { answer: text(question.answer, AGENT_TEXT.answer) } : {}) };
  });
  const allowedCommands = list(agent.allowedCommands, AGENT_COMMANDS_MAX);
  if (!allowedCommands.every(validCommand)) throw new HistoryError('invalid');
  const status = oneOf(data.status, ['completed', 'max_reached', 'cancelled', 'failed'] as const);
  if ((status === 'failed') !== (agent.failure !== undefined)) throw new HistoryError('invalid');
  const result: AgentHistory = { schemaVersion: 2, id: id(data.id), title: text(data.title, 120), userRequest: text(data.userRequest, AGENT_TEXT.goal),
    executionMode: 'agent', createdAt: date(data.createdAt), startedAt: date(data.startedAt), completedAt: date(data.completedAt), status,
    agent: { director, settings, language: oneOf(agent.language, ['ko', 'en'] as const), usage: { input: integer(usage.input, 0, Number.MAX_SAFE_INTEGER), output: integer(usage.output, 0, Number.MAX_SAFE_INTEGER), ...(usage.cached !== undefined ? { cached: integer(usage.cached, 0, Number.MAX_SAFE_INTEGER) } : {}) }, retries: integer(agent.retries, 0, 100), projectName: text(agent.projectName, 255), criteria: text(agent.criteria, AGENT_TEXT.criteria),
      maxRounds, allowedCommands, rounds, questions,
      ...(agent.failure !== undefined ? { failure: oneOf(agent.failure, Object.keys(failureMessages) as (keyof typeof failureMessages)[]) } : {}) } };
  if (result.createdAt > result.startedAt || result.startedAt > result.completedAt) throw new HistoryError('invalid');
  if (new TextEncoder().encode(JSON.stringify(result)).length > HISTORY_BYTES) throw new HistoryError('too_large');
  return result;
}
export function agentHistory(run: AgentRun): HistoryRecord {
  const { id, goal, createdAt, completedAt, status, phase: _phase, historySave: _save, resumeAt: _resume, resetAt: _reset, limitWindow: _window, removal: _removal, ...agent } = run;
  return validateHistory({ schemaVersion: 2, id, title: titleOf(goal), userRequest: goal, executionMode: 'agent',
    createdAt, startedAt: createdAt, completedAt, status, agent });
}
const titleOf = (request: string) => Array.from(request.replace(/\s+/g, ' ').trim()).slice(0, 60).join('');

// Reconstruct every permitted field at both the IPC and decrypted-file boundaries.
export function validateHistory(value: unknown): HistoryRecord {
  if (value && typeof value === 'object' && (value as { schemaVersion?: unknown }).schemaVersion === 2) return validateAgent(value);
  const data = object(value, ['schemaVersion', 'id', 'title', 'userRequest', 'executionMode', 'createdAt', 'startedAt', 'completedAt', 'status', 'finalResult', 'steps']);
  if (data.schemaVersion !== 1) throw new HistoryError('version');
  if (data.status !== 'completed' || !['auto', 'single', 'manual'].includes(data.executionMode as string)
    || !Array.isArray(data.steps) || data.steps.length < 1 || data.steps.length > 5) throw new HistoryError('invalid');
  const steps: HistoryStep[] = data.steps.map((value) => {
    const step = object(value, ['id', 'title', 'assignedProvider', 'startedAt', 'completedAt', 'status', 'output', 'retryCount'], ['role', 'originalProvider', 'fallbackCount']);
    if (step.status !== 'completed' || (step.retryCount !== 0 && step.retryCount !== 1)
      || (step.fallbackCount !== undefined && step.fallbackCount !== 0 && step.fallbackCount !== 1)
      || (step.role !== undefined && !['primary', 'reviewer', 'analyze', 'write', 'review', 'improve', 'deliver'].includes(step.role as string))) throw new HistoryError('invalid');
    const result: HistoryStep = { id: id(step.id), title: text(step.title, 200), assignedProvider: provider(step.assignedProvider),
      startedAt: date(step.startedAt), completedAt: date(step.completedAt), status: 'completed', output: text(step.output, 200_000), retryCount: step.retryCount,
      ...(step.role !== undefined ? { role: step.role as HistoryStep['role'] } : {}),
      ...(step.originalProvider !== undefined ? { originalProvider: provider(step.originalProvider) } : {}),
      ...(step.fallbackCount !== undefined ? { fallbackCount: step.fallbackCount as 0 | 1 } : {}) };
    if (result.startedAt! > result.completedAt!) throw new HistoryError('invalid');
    return result;
  });
  const result: LoopHistory = { schemaVersion: 1, id: id(data.id), title: text(data.title, 120), userRequest: text(data.userRequest, 20_000),
    executionMode: data.executionMode as HistoryMode, createdAt: date(data.createdAt), startedAt: date(data.startedAt), completedAt: date(data.completedAt),
    status: 'completed', finalResult: text(data.finalResult, 200_000), steps };
  if (new Set(steps.map((step) => step.id)).size !== steps.length || result.createdAt > result.startedAt || result.startedAt > result.completedAt
    || steps.some((step) => step.startedAt! < result.startedAt || step.completedAt! > result.completedAt)
    || steps.at(-1)!.output !== result.finalResult) throw new HistoryError('invalid');
  if (new TextEncoder().encode(JSON.stringify(result)).length > HISTORY_BYTES) throw new HistoryError('too_large');
  return result;
}

export function historySnapshot(loop: Loop): LoopHistory {
  if (loop.status !== 'completed') throw new HistoryError('invalid');
  return validateHistory({ schemaVersion: 1, id: loop.id,
    title: loop.auto?.title ?? titleOf(loop.userRequest),
    userRequest: loop.userRequest, executionMode: loop.mode === 'auto' ? 'auto' : loop.collaboration ? 'manual' : 'single',
    createdAt: loop.createdAt, startedAt: loop.startedAt, completedAt: loop.completedAt, status: loop.status, finalResult: loop.finalResult,
    steps: loop.steps.map((step) => ({ id: step.id, title: step.title, status: step.status,
      assignedProvider: { id: step.assignedProvider.id, displayName: step.assignedProvider.displayName },
      ...(step.originalProvider ? { originalProvider: { id: step.originalProvider.id, displayName: step.originalProvider.displayName } } : {}),
      ...(step.role !== undefined ? { role: step.role } : {}), ...(step.fallbackCount !== undefined ? { fallbackCount: step.fallbackCount } : {}),
      startedAt: step.startedAt, completedAt: step.completedAt, output: step.output, retryCount: step.retryCount })) }) as LoopHistory;
}
export function historySummary(record: HistoryRecord): HistorySummary {
  if (record.executionMode === 'agent') return { id: record.id, title: record.title, executionMode: 'agent', completedAt: record.completedAt,
    status: record.status, stepCount: record.agent.rounds.length,
    providers: [{ id: `agent-director-${record.agent.director}`, displayName: directorNames[record.agent.director] }, ...[...new Set(record.agent.rounds.map((round) => round.kind))].map((kind) => ({ id: `agent-worker-${kind}`, displayName: workerNames[kind] }))] };
  const providers = [...new Map(record.steps.map((step) => [step.assignedProvider.id, { ...step.assignedProvider }])).values()];
  return { id: record.id, title: record.title, executionMode: record.executionMode, completedAt: record.completedAt,
    status: 'completed', stepCount: record.steps.length, providers };
}
export function historyLoop(record: LoopHistory): Loop {
  return { id: record.id, userRequest: record.userRequest, mode: record.executionMode === 'auto' ? 'auto' : 'manual',
    createdAt: record.createdAt, startedAt: record.startedAt, completedAt: record.completedAt,
    status: 'completed', finalResult: record.finalResult, steps: record.steps };
}
