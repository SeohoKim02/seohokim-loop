import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { AccountState, AgentAnswerInput, AgentBridge, AgentProject, AgentReply, AgentReplyCode, AgentStartInput, AgentUpdateInput } from '../src/application/agent-ipc.ts';
import { AGENT_COMMANDS_MAX, AGENT_TEXT, decisionSchema, kindsUsed, parseSettings, validCommand, validRounds } from '../src/domain/agent-loop.ts';
import type { AgentRun, AgentStatus, AgentUsage, DirectorKind, Language, ModelChoice } from '../src/domain/agent-loop.ts';
import type { CodexCliProvider } from './providers/codex-cli.ts';
import { agentTexts, directorRules, workerCommands } from './agent-prompts.ts';
import { agentFailure, AgentLoop } from './agent-loop.ts';
import type { AgentTiming } from './agent-loop.ts';
import { createWorkFolder, isFolder, listWork, readGitState, removeIfEmpty, resolveProject } from './agent-project.ts';
import type { GitState } from './agent-project.ts';
import type { ClaudeCode } from './claude-code.ts';

export interface AgentServiceOptions {
  selectFolder: () => Promise<string | undefined>;
  /** Where the folders of runs without a chosen folder are made. */
  workRoot: () => string;
  openFolder: (directory: string) => Promise<void>;
  claude: Pick<ClaudeCode, 'direct' | 'execute' | 'account' | 'login'>;
  codex: { decide(input: string, schema: object, choice: ModelChoice, signal: AbortSignal): Promise<{ output: string; usage?: AgentUsage }>;
    work: CodexCliProvider['work']; account(): Promise<void>; login(signal: AbortSignal): Promise<void> };
  /** Runs the official installer. Whether it worked is decided by the account check, never by this. */
  install?: (kind: DirectorKind, signal: AbortSignal) => Promise<void>;
  save: (run: AgentRun) => Promise<void>;
  onStatus?: (status: AgentStatus, language: Language) => void;
  timing?: Partial<AgentTiming>;
  gitState?: (project: string, signal?: AbortSignal) => Promise<GitState>;
}
const refuse = (code: AgentReplyCode) => ({ ok: false, code }) as const;

function fields(value: unknown, names: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === names.length && names.every((name) => Object.hasOwn(value, name));
}
const text = (value: unknown, max: number): value is string => typeof value === 'string' && !!value.trim() && value.length <= max && value.isWellFormed();
const commandList = (value: unknown): value is string[] => Array.isArray(value) && value.length <= AGENT_COMMANDS_MAX && value.every(validCommand);

export class AgentService implements AgentBridge {
  readonly #options: AgentServiceOptions;
  readonly #gitState: NonNullable<AgentServiceOptions['gitState']>;
  #project?: { id: string; directory: string };
  #described?: AgentProject;
  #loop?: AgentLoop;
  /** The folder of `#loop`. */
  #folder?: string;
  #busy = false;
  #updating = false;
  #closed = false;
  readonly #known: Partial<Record<DirectorKind, AccountState>> = {};
  #login?: { controller: AbortController; done: Promise<unknown> };
  readonly #closing = new AbortController();
  #exclusive?: Promise<unknown>;
  #accountCheck?: Promise<AgentReply<Record<DirectorKind, AccountState>>>;
  constructor(options: AgentServiceOptions) { this.#options = options; this.#gitState = options.gitState ?? readGitState; }
  get pending(): boolean { return this.#busy || this.#updating || !!this.#login || !!this.#loop && (this.#loop.active || this.#loop.snapshot.historySave === 'saving'); }

  async getAgentState(): Promise<AgentReply<{ run?: AgentRun; project?: AgentProject; hasFolder?: boolean }>> {
    // The run is read before the folder: an ended run never comes with an outdated answer about its folder.
    const run = this.#loop?.snapshot;
    return { ok: true, value: { ...(run ? { run, hasFolder: !!this.#folder && await isFolder(this.#folder) } : {}), ...(this.#described ? { project: this.#described } : {}) } };
  }
  private async account(kind: DirectorKind): Promise<AccountState> { return this.#known[kind] = await this.check(kind); }
  private async check(kind: DirectorKind): Promise<AccountState> {
    try { await this.#options[kind].account(AbortSignal.any([AbortSignal.timeout(120_000), this.#closing.signal])); return 'ready'; }
    catch (cause) {
      const failure = agentFailure(cause, 'director');
      return failure === 'login_required' || failure === 'not_installed' || failure === 'unsupported' ? failure : 'failed';
    }
  }
  getAgentAccounts(): Promise<AgentReply<Record<DirectorKind, AccountState>>> {
    // A page that reloaded while a check was running (a language change) asks again: it gets that check's answer.
    if (this.#accountCheck) return this.#accountCheck;
    const check = this.exclusive(async () => {
      const [codex, claude] = await Promise.all([this.account('codex'), this.account('claude')]);
      return { ok: true as const, value: { codex, claude } };
    });
    this.#accountCheck = check;
    void check.finally(() => { this.#accountCheck = undefined; });
    return check;
  }
  loginAgent(kind: DirectorKind): Promise<AgentReply<AccountState>> {
    if (kind !== 'codex' && kind !== 'claude') return Promise.resolve(refuse('invalid'));
    return this.exclusive(async () => {
      const controller = new AbortController();
      // One request does what is missing: install or update, then sign in. Exit codes are not trusted: the account check decides.
      const done = this.connect(kind, controller.signal).catch(() => {});
      this.#login = { controller, done };
      try { await done; } finally { this.#login = undefined; }
      return { ok: true, value: await this.account(kind) };
    });
  }
  private async connect(kind: DirectorKind, signal: AbortSignal): Promise<void> {
    const { install } = this.#options;
    let state = this.#known[kind] ?? await this.account(kind);
    if (install && (state === 'not_installed' || state === 'unsupported')) {
      await install(kind, signal).catch(() => {});
      if (signal.aborted) return;
      state = await this.account(kind);
    }
    if (state === 'login_required' && !signal.aborted) await this.#options[kind].login(signal);
  }
  async cancelAgentLogin(): Promise<AgentReply<null>> { this.#login?.controller.abort(); await this.#login?.done; return { ok: true, value: null }; }
  private async exclusive<T>(work: () => Promise<AgentReply<T>>): Promise<AgentReply<T>> {
    if (this.#closed) return refuse('closed');
    // A process whose exit is unconfirmed may still be editing: never start another one beside it.
    if (this.#busy || this.#loop?.active || this.#loop?.snapshot.failure === 'termination_failed') return refuse('busy');
    this.#busy = true;
    const running = work(); this.#exclusive = running.catch(() => {});
    try { return await running; } catch { return refuse('unavailable'); } finally { this.#busy = false; this.#exclusive = undefined; }
  }
  private async describe(project: { id: string; directory: string }): Promise<AgentProject> {
    const { changedFiles, warnings } = await this.#gitState(project.directory);
    return { id: project.id, name: path.basename(project.directory).toWellFormed(), changedFiles, warnings };
  }
  selectAgentProject(): Promise<AgentReply<AgentProject | null>> {
    return this.exclusive(async () => {
      const selected = await this.#options.selectFolder();
      if (!selected) return { ok: true, value: null };
      const directory = await resolveProject(selected);
      if (!directory) return refuse('folder');
      const project = { id: randomUUID(), directory };
      const described = await this.describe(project);
      this.#project = project; this.#described = described;
      return { ok: true, value: described };
    });
  }
  clearAgentProject(): Promise<AgentReply<null>> {
    return this.exclusive(async () => { this.#project = undefined; this.#described = undefined; return { ok: true, value: null }; });
  }
  async openAgentFolder(runId: string): Promise<AgentReply<null>> {
    if (!this.#loop || !this.#folder || this.#loop.snapshot.id !== runId || !await isFolder(this.#folder)) return refuse('invalid');
    await this.#options.openFolder(this.#folder);
    return { ok: true, value: null };
  }
  startAgent(input: AgentStartInput): Promise<AgentReply<AgentRun>> {
    return this.exclusive(async () => {
      if (!fields(input, ['projectId', 'director', 'settings', 'language', 'goal', 'criteria', 'maxRounds', 'commands', 'acceptWarnings'])
        || (input.director !== 'codex' && input.director !== 'claude') || !parseSettings(input.director, input.settings) || (input.language !== 'ko' && input.language !== 'en') || !text(input.goal, AGENT_TEXT.goal) || !text(input.criteria, AGENT_TEXT.criteria)
        || !validRounds(input.maxRounds) || !commandList(input.commands) || typeof input.acceptWarnings !== 'boolean'
        || (input.projectId !== null && input.projectId !== this.#project?.id)) return refuse('invalid');
      const chosen = input.projectId === null ? undefined : this.#project; const { director, language } = input; const settings = parseSettings(director, input.settings)!;
      const request = { director, settings, language, goal: input.goal, criteria: input.criteria, maxRounds: input.maxRounds, commands: [...input.commands] };
      const accepted = input.acceptWarnings;
      // Re-read at start: the folder may have changed since it was selected.
      if (chosen) {
        const project = this.#described = await this.describe(chosen);
        if (project.warnings.length && !accepted) return { ok: false, code: 'warning', project };
      }
      // Every sign-in the run needs is verified before anything is spent.
      const states = await Promise.all(kindsUsed(director, settings).map((kind) => this.account(kind)));
      if (states.some((state) => state !== 'ready')) return refuse('account');
      if (this.#closed) return refuse('closed');
      const { claude, codex, save, onStatus, timing } = this.#options;
      // Made last, so a refused start leaves nothing behind.
      const directory = chosen?.directory ?? await createWorkFolder(this.#options.workRoot());
      this.#folder = directory;
      const noReport = agentTexts[language].noReport;
      this.#loop = new AgentLoop({ ...request, projectName: path.basename(directory).toWellFormed() }, {
        // The director, the workers and their models are read from the run each time: they can be changed while it runs.
        direct: async (run, prompt, signal) => {
          const workers = run.settings.workers.length; const rules = directorRules(language, workers, !chosen); const schema = decisionSchema(workers);
          const choice = { model: run.settings.directorModel, effort: run.settings.directorEffort };
          return run.director === 'claude' ? claude.direct(prompt, rules, schema, choice, signal)
            : codex.decide(`${rules}\n\n${prompt}`, schema, choice, signal).then(({ output, usage }) => ({ answer: output, usage }));
        },
        execute: (run, worker, prompt, signal) => {
          const choice = { model: worker.model, effort: worker.effort, permission: worker.permission, minutes: run.settings.minutes };
          return worker.kind === 'claude' ? claude.execute(directory, prompt, noReport, choice, workerCommands(run, worker), signal)
            : codex.work(directory, prompt, noReport, choice, signal);
        },
        evidence: async (signal) => (chosen ? (await this.#gitState(directory, signal)).status : await listWork(directory, signal)) || agentTexts[language].noEvidence,
        // A task that needed no file leaves no empty folder behind.
        save: async (run) => { if (!chosen) await removeIfEmpty(directory); await save(run); }, status: onStatus,
      }, timing);
      return { ok: true, value: this.#loop.snapshot };
    });
  }
  /** Changes who directs, who works, the models and the round limit of the run in progress. */
  async updateAgent(input: AgentUpdateInput): Promise<AgentReply<AgentRun>> {
    if (this.#closed) return refuse('closed');
    if (!fields(input, ['runId', 'director', 'settings', 'maxRounds']) || (input.director !== 'codex' && input.director !== 'claude')
      || !validRounds(input.maxRounds) || !this.#loop || this.#loop.snapshot.id !== input.runId) return refuse('invalid');
    const settings = parseSettings(input.director, input.settings);
    if (!settings) return refuse('invalid');
    if (this.#updating) return refuse('busy');
    this.#updating = true;
    try {
      // Only a newly added account needs checking: the ones in use are verified before every call anyway.
      const current = this.#loop.snapshot; const known = kindsUsed(current.director, current.settings);
      for (const kind of kindsUsed(input.director, settings)) if (!known.includes(kind) && await this.account(kind) !== 'ready') return refuse('account');
      return this.#loop.update({ director: input.director, settings, maxRounds: input.maxRounds }) ? { ok: true, value: this.#loop.snapshot } : refuse('busy');
    } finally { this.#updating = false; }
  }
  async resumeAgent(runId: string): Promise<AgentReply<null>> {
    if (!this.#loop || this.#loop.snapshot.id !== runId) return refuse('invalid');
    return this.#loop.resume() ? { ok: true, value: null } : refuse('busy');
  }
  async answerAgent(input: AgentAnswerInput): Promise<AgentReply<AgentRun>> {
    if (this.#closed) return refuse('closed');
    if (!fields(input, ['runId', 'answer', 'commands']) || !text(input.answer, AGENT_TEXT.answer) || !commandList(input.commands)
      || !this.#loop || this.#loop.snapshot.id !== input.runId
      || new Set([...this.#loop.snapshot.allowedCommands, ...input.commands]).size > AGENT_COMMANDS_MAX) return refuse('invalid');
    return this.#loop.answer(input.answer, input.commands) ? { ok: true, value: this.#loop.snapshot } : refuse('busy');
  }
  async stopAgent(runId: string): Promise<AgentReply<null>> {
    if (!this.#loop || this.#loop.snapshot.id !== runId) return refuse('invalid');
    await this.#loop.stop();
    return { ok: true, value: null };
  }
  async retryAgentSave(runId: string): Promise<AgentReply<null>> {
    if (!this.#loop || this.#loop.active || this.#loop.snapshot.id !== runId) return refuse('invalid');
    await this.#loop.save();
    return { ok: true, value: null };
  }
  async close(): Promise<void> {
    this.#closed = true; this.#closing.abort(); await this.cancelAgentLogin();
    // An account check or a start in progress is over before this resolves.
    await this.#exclusive;
    if (this.#loop?.active) await this.#loop.stop(); else await this.#loop?.settled();
  }
}
