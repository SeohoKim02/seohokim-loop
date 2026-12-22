import { randomUUID } from 'node:crypto';
import { AGENT_TEXT, needsApproval, normalizeText, parseDecision } from '../src/domain/agent-loop.ts';
import type { AgentDecision, AgentEndStatus, AgentFailure, AgentSettings, AgentRound, AgentRun, AskSource, DirectorKind } from '../src/domain/agent-loop.ts';
import { ProviderError } from '../src/providers/provider-error.ts';
import { directorPrompt, executorPrompt } from './agent-prompts.ts';

export interface ExecutionResult { report: string; denials: string[] }
export interface AgentPorts {
  /** Returns the raw structured answer; this engine alone validates it. */
  direct(prompt: string, signal: AbortSignal): Promise<unknown>;
  /** Every call is a new session: nothing from an earlier round remains except what the prompt carries. */
  execute(prompt: string, commands: readonly string[], signal: AbortSignal): Promise<ExecutionResult>;
  /** Independent observation of changed files, collected by the app rather than claimed by the executor. */
  evidence(signal: AbortSignal): Promise<string>;
  save(run: AgentRun): Promise<void>;
}
export interface AgentLoopInput {
  director: DirectorKind; settings: AgentSettings; projectName: string; goal: string; criteria: string; maxRounds: number; commands: string[];
}

export function agentFailure(cause: unknown, side: 'director' | 'executor'): AgentFailure {
  switch (cause instanceof ProviderError ? cause.code : undefined) {
    case 'TIMEOUT': return 'timeout';
    case 'CLI_USAGE_LIMIT': return 'usage_limit';
    case 'CLI_MODEL_UNAVAILABLE': return 'model_unavailable';
    case 'CLI_OUTPUT_INVALID': return 'invalid_json';
    case 'CLI_LOGIN_REQUIRED': case 'CLI_AUTH_FAILED': case 'CLI_API_AUTH': return 'login_required';
    case 'CLI_NOT_INSTALLED': case 'CLI_UNTRUSTED': return 'not_installed';
    case 'CLI_UNSUPPORTED': case 'CLI_OPTIONS_INVALID': case 'CLI_CONFIG_INVALID': return 'unsupported';
    case 'CLI_TERMINATION_FAILED': return 'termination_failed';
    default: return side === 'director' ? 'director_error' : 'executor_error';
  }
}

const now = () => new Date().toISOString();

/** One run. Every stop condition is decided here, never by either AI. */
export class AgentLoop {
  readonly #run: AgentRun;
  readonly #ports: AgentPorts;
  readonly #controller = new AbortController();
  #work: Promise<void>;
  constructor(input: AgentLoopInput, ports: AgentPorts) {
    this.#ports = ports;
    this.#run = { id: randomUUID(), goal: input.goal, criteria: input.criteria, director: input.director, settings: { ...input.settings }, projectName: input.projectName,
      maxRounds: input.maxRounds, allowedCommands: [...input.commands], rounds: [], questions: [],
      status: 'running', phase: 'directing', createdAt: now() };
    this.#work = this.loop();
  }
  get snapshot(): AgentRun { return structuredClone(this.#run); }
  get active(): boolean { return this.#run.status === 'running' || this.#run.status === 'waiting_user'; }
  /** Settles when the run pauses for the user or has ended and been saved. */
  settled(): Promise<void> { return this.#work; }

  answer(text: string, commands: readonly string[]): boolean {
    const question = this.#run.questions.at(-1);
    if (this.#run.status !== 'waiting_user' || !question) return false;
    question.answer = text;
    this.#run.allowedCommands = [...new Set([...this.#run.allowedCommands, ...commands])];
    this.#run.status = 'running';
    this.#work = this.loop();
    return true;
  }
  async stop(): Promise<void> {
    if (this.#run.status === 'waiting_user') this.#work = this.finish('cancelled');
    else this.#controller.abort();
    await this.#work;
  }
  async save(): Promise<void> {
    if (this.active || this.#run.historySave === 'saving' || this.#run.historySave === 'saved') return;
    this.#run.historySave = 'saving';
    try { await this.#ports.save(this.snapshot); this.#run.historySave = 'saved'; }
    catch { this.#run.historySave = 'failed'; }
  }

  private async finish(status: AgentEndStatus, failure?: AgentFailure): Promise<void> {
    this.#run.status = status; this.#run.phase = 'idle'; this.#run.completedAt = now();
    if (failure) this.#run.failure = failure;
    await this.save();
  }
  private ask(source: AskSource, reason: string): void {
    this.#run.questions.push({ afterRound: this.#run.rounds.length, source, reason });
    this.#run.status = 'waiting_user'; this.#run.phase = 'idle';
  }
  /** Same denied actions, or the same unresolved reason/instruction, after two consecutive rounds. */
  private repeated(decision?: AgentDecision): boolean {
    const [previous, current] = this.#run.rounds.slice(-2);
    if (!previous || !current) return false;
    if (!decision) return current.denials.length > 0 && JSON.stringify(current.denials) === JSON.stringify(previous.denials);
    return normalizeText(current.instruction) === normalizeText(decision.nextInstruction)
      || (previous.review?.decision === 'continue' && normalizeText(previous.review.reason) === normalizeText(decision.reason));
  }

  private async loop(): Promise<void> {
    const run = this.#run; const { signal } = this.#controller;
    let side: 'director' | 'executor' = 'director';
    try {
      while (true) {
        side = 'director'; run.phase = 'directing';
        const evidence = run.rounds.length ? await this.#ports.evidence(signal) : '';
        const answer = await this.#ports.direct(directorPrompt(run, evidence), signal);
        signal.throwIfAborted();
        const decision = parseDecision(answer);
        // "done" before anything ran cannot have been reviewed.
        if (!decision || (decision.decision === 'done' && !run.rounds.length)) return await this.finish('failed', 'invalid_json');
        const last = run.rounds.at(-1);
        const repeated = decision.decision === 'continue' && this.repeated(decision);
        if (last) last.review = { decision: decision.decision, reason: decision.reason };
        if (decision.decision === 'done') return await this.finish('completed');
        if (decision.decision === 'ask_user') return this.ask('director', decision.reason);
        if (repeated) return await this.finish('failed', 'repeated_failure');
        if (run.rounds.length >= run.maxRounds) return await this.finish('max_reached');
        if (needsApproval(decision.nextInstruction)) return this.ask('risky',
          `삭제·배포·push·결제·외부 전송으로 보이는 지시라서 실행하지 않았습니다.\n${decision.nextInstruction}`.slice(0, AGENT_TEXT.instruction).toWellFormed());

        const round: AgentRound = { index: run.rounds.length + 1, instruction: decision.nextInstruction, startedAt: now(), denials: [] };
        const prompt = executorPrompt(run, round.instruction);
        run.rounds.push(round);
        side = 'executor'; run.phase = 'executing';
        const result = await this.#ports.execute(prompt, run.allowedCommands, signal);
        signal.throwIfAborted();
        round.report = result.report.length > AGENT_TEXT.report
          ? `${result.report.slice(0, AGENT_TEXT.report - 40).toWellFormed()}\n[보고가 길어 이후 내용을 생략했습니다]` : result.report.toWellFormed();
        round.denials = result.denials; round.completedAt = now();
        if (round.denials.length) {
          if (this.repeated()) return await this.finish('failed', 'repeated_failure');
          return this.ask('denied', `허용되지 않은 작업이 거절되었습니다: ${round.denials.join(', ')}`.slice(0, AGENT_TEXT.instruction).toWellFormed());
        }
      }
    } catch (cause) {
      const failure = agentFailure(cause, side);
      if (signal.aborted && failure !== 'termination_failed') return await this.finish('cancelled');
      return await this.finish('failed', failure);
    }
  }
}
