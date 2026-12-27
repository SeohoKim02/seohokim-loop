import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { AGENT_TEXT, agentActive, needsApproval, normalizeText, parseDecision, roundLimit } from '../src/domain/agent-loop.ts';
import type { AgentDecision, AgentEndStatus, AgentFailure, AgentSettings, AgentRound, AgentRun, AgentStatus, AgentUsage, AskSource, DirectorKind, Language, RemovalItem, Worker } from '../src/domain/agent-loop.ts';
import { ProviderError } from '../src/providers/provider-error.ts';
import { agentTexts, directorPrompt, executorPrompt } from './agent-prompts.ts';
import { UsageLimitError } from './usage-limit.ts';

/** `commands`: what a worker without a command list (Codex) actually ran, for the app's own check. */
export interface ExecutionResult { report: string; denials: string[]; commands?: string[]; usage?: AgentUsage }
/** Both calls read the director, the workers and the models from the run at call time: they can change while it runs. */
export interface AgentPorts {
  /** Returns the raw structured answer; this engine alone validates it. */
  direct(run: Readonly<AgentRun>, prompt: string, signal: AbortSignal): Promise<{ answer: unknown; usage?: AgentUsage }>;
  /** Every call is a new session: nothing from an earlier round remains except what the prompt carries. */
  execute(run: Readonly<AgentRun>, worker: Worker, prompt: string, signal: AbortSignal): Promise<ExecutionResult>;
  /** Whether this run may propose files to remove: only in a folder the user chose. */
  removable(): boolean;
  /** What the folder holds, collected by the app. Empty when there is nothing to tell. */
  overview(signal: AbortSignal): Promise<string>;
  /** Checks and measures what the director proposes to remove. Removes nothing. */
  offer(paths: readonly string[], signal: AbortSignal): Promise<RemovalItem[]>;
  /** Independent observation of changed files, collected by the app rather than claimed by a worker. */
  evidence(signal: AbortSignal): Promise<string>;
  save(run: AgentRun): Promise<void>;
  /** Told about every status change, for notifications. Must not affect the run. */
  status?(status: AgentStatus, language: Language): void;
}
export interface AgentLoopInput {
  director: DirectorKind; settings: AgentSettings; language: Language; projectName: string; goal: string; criteria: string; maxRounds: number; commands: string[];
}
export type AgentChange = Pick<AgentLoopInput, 'director' | 'settings' | 'maxRounds'>;
export interface AgentTiming {
  /** Pause before the single second attempt after a temporary error. */
  retryDelayMs: number;
  /** Added to a stated reset time: the run resumes this long after it. */
  limitMarginMs: number;
  /** A limit that has not ended after this long stops the run. */
  limitMaxMs: number;
  tickMs: number;
  /** The length of a minute of the user's "every N minutes", used when the CLI states no reset time. Tests shorten it. */
  minuteMs: number;
}
const timing: AgentTiming = { retryDelayMs: 3_000, limitMarginMs: 60_000, limitMaxMs: 8 * 24 * 3_600_000, tickMs: 30_000, minuteMs: 60_000 };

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

/** Usually temporary: a dropped connection, an overloaded server, one malformed answer. */
const retryable = (failure: AgentFailure) => failure === 'director_error' || failure === 'executor_error' || failure === 'invalid_json';
const now = () => new Date().toISOString();

/** One run. Every stop condition is decided here, never by an AI. */
export class AgentLoop {
  readonly #run: AgentRun;
  readonly #ports: AgentPorts;
  readonly #controller = new AbortController();
  readonly #timing: AgentTiming;
  #work: Promise<void>;
  #limitSince?: number;
  #wake?: AbortController;
  constructor(input: AgentLoopInput, ports: AgentPorts, options: Partial<AgentTiming> = {}) {
    this.#ports = ports; this.#timing = { ...timing, ...options };
    this.#run = { id: randomUUID(), goal: input.goal, criteria: input.criteria, director: input.director, settings: structuredClone(input.settings), language: input.language, usage: { input: 0, output: 0, cached: 0 }, retries: 0, projectName: input.projectName,
      maxRounds: input.maxRounds, allowedCommands: [...input.commands], rounds: [], questions: [],
      status: 'running', phase: 'directing', createdAt: now() };
    this.#work = this.loop();
    this.status('running');
  }
  private status(status: AgentStatus): void {
    this.#run.status = status;
    try { this.#ports.status?.(status, this.#run.language); } catch { /* a notification never stops a run */ }
  }
  private count(usage?: AgentUsage): void {
    if (usage) { this.#run.usage.input += usage.input; this.#run.usage.output += usage.output; this.#run.usage.cached! += usage.cached ?? 0; }
  }
  /**
   * A usage limit is waited out and the same step tried again, as often as needed.
   * Any other temporary failure gets one more attempt. Sign-in problems, time-outs and a stop are never retried.
   */
  private async attempt<T>(side: 'director' | 'executor', work: (again: boolean) => Promise<T>): Promise<T> {
    const { signal } = this.#controller;
    let again = false; let temporary = 0;
    for (;;) {
      try { const result = await work(again); this.#limitSince = undefined; return result; }
      catch (cause) {
        const failure = agentFailure(cause, side);
        if (signal.aborted) throw cause;
        if (failure === 'usage_limit') { if (!await this.waitForReset(cause)) throw cause; }
        else {
          if (!retryable(failure) || temporary++) throw cause;
          this.#run.retries += 1;
          await delay(this.#timing.retryDelayMs, undefined, { signal });
        }
        again = true;
      }
    }
  }
  /** False when the limit has lasted too long to keep waiting. */
  private async waitForReset(cause: unknown): Promise<boolean> {
    const run = this.#run; const { signal } = this.#controller; const { limitMarginMs, limitMaxMs, tickMs, minuteMs } = this.#timing;
    // Read on every limit: the user may have changed it while the run was waiting.
    const { limitRetry } = run.settings;
    if (limitRetry < 0) return false;
    const start = Date.now();
    this.#limitSince ??= start;
    if (start - this.#limitSince > limitMaxMs) return false;
    const stated = cause instanceof UsageLimitError && cause.resetAt !== undefined && cause.resetAt > start ? cause.resetAt : undefined;
    // A known reset time is fixed: one minute after it. The user's interval is for a limit that states no time.
    const at = stated !== undefined ? stated + limitMarginMs : start + limitRetry * minuteMs;
    const { phase } = run; const wake = this.#wake = new AbortController();
    if (stated !== undefined) run.resetAt = new Date(stated).toISOString();
    if (cause instanceof UsageLimitError && cause.window) run.limitWindow = cause.window;
    run.resumeAt = new Date(at).toISOString(); run.phase = 'idle'; this.status('waiting_limit');
    try {
      // Short steps against the wall clock, so a PC that slept neither stretches nor skips the wait.
      while (Date.now() < at) await delay(Math.min(tickMs, at - Date.now()), undefined, { signal: AbortSignal.any([signal, wake.signal]) });
    } catch (stopped) { if (signal.aborted) throw stopped; /* woken: try now */ }
    finally { delete run.resumeAt; delete run.resetAt; delete run.limitWindow; this.#wake = undefined; }
    run.phase = phase; this.status('running');
    return true;
  }
  get snapshot(): AgentRun { return structuredClone(this.#run); }
  get active(): boolean { return agentActive(this.#run.status); }
  /** Settles when the run pauses for the user or has ended and been saved. */
  settled(): Promise<void> { return this.#work; }

  /** `folder`: the name of the folder the work moves to with this answer. */
  answer(text: string, commands: readonly string[], folder?: string): boolean {
    const question = this.#run.questions.at(-1);
    if (this.#run.status !== 'waiting_user' || !question) return false;
    question.answer = text; delete this.#run.removal;
    if (folder) this.#run.projectName = folder;
    this.#run.allowedCommands = [...new Set([...this.#run.allowedCommands, ...commands])];
    this.#work = this.loop();
    this.status('running');
    return true;
  }
  /** Applies to every call that starts afterwards; a call in progress finishes as it began. */
  update(change: AgentChange): boolean {
    if (!this.active) return false;
    Object.assign(this.#run, { director: change.director, settings: structuredClone(change.settings), maxRounds: change.maxRounds });
    // Another account or model may not be limited: try at once.
    this.#wake?.abort();
    return true;
  }
  /** Ends the wait for a usage limit and tries now. */
  resume(): boolean {
    if (this.#run.status !== 'waiting_limit') return false;
    this.#wake?.abort();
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
    this.#run.phase = 'idle'; this.#run.completedAt = now();
    if (failure) this.#run.failure = failure;
    delete this.#run.removal;
    this.status(status);
    await this.save();
  }
  private ask(source: AskSource, reason: string): void {
    this.#run.questions.push({ afterRound: this.#run.rounds.length, source, reason: reason.slice(0, AGENT_TEXT.instruction).toWellFormed() });
    this.#run.phase = 'idle'; this.status('waiting_user');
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
    const run = this.#run; const { signal } = this.#controller; const text = agentTexts[run.language];
    let side: 'director' | 'executor' = 'director';
    try {
      while (true) {
        side = 'director'; run.phase = 'directing';
        const evidence = run.rounds.length ? await this.#ports.evidence(signal) : '';
        const overview = await this.#ports.overview(signal); const removable = this.#ports.removable();
        const decision = await this.attempt('director', async () => {
          const workers = run.settings.workers.length;
          const { answer, usage } = await this.#ports.direct(run, directorPrompt(run, evidence, overview), signal);
          this.count(usage);
          signal.throwIfAborted();
          const parsed = parseDecision(answer, workers, removable);
          // "done" before anything ran cannot have been reviewed. Files the user had removed count as something.
          if (!parsed || (parsed.decision === 'done' && !run.rounds.length && !run.questions.some((item) => item.source === 'removal' && item.answer))) throw new ProviderError('CLI_OUTPUT_INVALID');
          return parsed;
        });
        const last = run.rounds.at(-1);
        const repeated = decision.decision === 'continue' && this.repeated(decision);
        if (last) last.review = { decision: decision.decision, reason: decision.reason };
        if (decision.decision === 'done') return await this.finish('completed');
        if (decision.decision === 'ask_user') return this.ask('director', decision.reason);
        if (decision.decision === 'remove') {
          const items = await this.#ports.offer(decision.paths, signal);
          signal.throwIfAborted();
          if (!items.length) return this.ask('director', `${decision.reason}\n${text.nothingToRemove}`);
          this.ask('removal', `${decision.reason}\n${items.map((item) => `- ${item.path}`).join('\n')}`);
          run.removal = items; return;
        }
        if (repeated) return await this.finish('failed', 'repeated_failure');
        if (run.rounds.length >= roundLimit(run.maxRounds)) return await this.finish('max_reached');
        if (needsApproval(decision.nextInstruction)) return this.ask('risky', `${text.risky}\n${decision.nextInstruction}`);

        const earlier = [...run.rounds];
        // The settings can change before each attempt, so the worker is resolved inside it.
        const assigned = () => { const index = Math.min(decision.worker, run.settings.workers.length) - 1; return { index, worker: run.settings.workers[index]! }; };
        const first = assigned();
        const round: AgentRound = { index: run.rounds.length + 1, instruction: decision.nextInstruction, startedAt: now(), denials: [],
          worker: first.index + 1, kind: first.worker.kind, model: first.worker.model };
        run.rounds.push(round);
        side = 'executor'; run.phase = 'executing';
        const result = await this.attempt('executor', (again) => {
          const { index, worker } = assigned();
          Object.assign(round, { worker: index + 1, kind: worker.kind, model: worker.model });
          const prompt = executorPrompt(run, worker, round.instruction, earlier);
          return this.#ports.execute(run, worker, again ? `${prompt}\n${text.retry}` : prompt, signal);
        });
        this.count(result.usage);
        signal.throwIfAborted();
        round.report = result.report.length > AGENT_TEXT.report
          ? `${result.report.slice(0, AGENT_TEXT.report - 40).toWellFormed()}\n${text.truncated}` : result.report.toWellFormed();
        round.denials = result.denials; round.completedAt = now();
        if (round.denials.length) {
          if (this.repeated()) return await this.finish('failed', 'repeated_failure');
          return this.ask('denied', `${text.denied} ${round.denials.join(', ')}`);
        }
        // A worker without a command list is checked afterwards: its sandbox is the limit, this is the notice.
        const flagged = (result.commands ?? []).filter(needsApproval);
        if (flagged.length) return this.ask('risky', `${text.ran}\n${flagged.slice(0, 10).join('\n')}`);
      }
    } catch (cause) {
      const failure = agentFailure(cause, side);
      if (signal.aborted && failure !== 'termination_failed') return await this.finish('cancelled');
      return await this.finish('failed', failure);
    }
  }
}
