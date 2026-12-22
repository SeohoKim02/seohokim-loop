import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { AccountState, AgentAnswerInput, AgentBridge, AgentProject, AgentReply, AgentReplyCode, AgentStartInput } from '../src/application/agent-ipc.ts';
import { AGENT_COMMANDS_MAX, AGENT_ROUNDS_MAX, AGENT_TEXT, decisionSchema, parseSettings, validCommand } from '../src/domain/agent-loop.ts';
import type { AgentRun, AgentStatus, AgentUsage, DirectorKind, ModelChoice } from '../src/domain/agent-loop.ts';
import { directorRules } from './agent-prompts.ts';
import { agentFailure, AgentLoop } from './agent-loop.ts';
import { readGitState, resolveProject } from './agent-project.ts';
import type { GitState } from './agent-project.ts';
import type { ClaudeCode } from './claude-code.ts';

export interface AgentServiceOptions {
  selectFolder: () => Promise<string | undefined>;
  claude: Pick<ClaudeCode, 'direct' | 'execute' | 'account' | 'login'>;
  codex: { decide(input: string, schema: object, choice: ModelChoice, signal: AbortSignal): Promise<{ output: string; usage?: AgentUsage }>;
    account(): Promise<void>; login(signal: AbortSignal): Promise<void> };
  save: (run: AgentRun) => Promise<void>;
  onStatus?: (status: AgentStatus) => void;
  retryDelayMs?: number;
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
  #loop?: AgentLoop;
  #busy = false;
  #closed = false;
  #login?: { controller: AbortController; done: Promise<unknown> };
  constructor(options: AgentServiceOptions) { this.#options = options; this.#gitState = options.gitState ?? readGitState; }
  get pending(): boolean { return !!this.#login || !!this.#loop && (this.#loop.active || this.#loop.snapshot.historySave === 'saving'); }

  async getAgentState(): Promise<AgentReply<{ run?: AgentRun }>> {
    return { ok: true, value: this.#loop ? { run: this.#loop.snapshot } : {} };
  }
  private async account(kind: DirectorKind): Promise<AccountState> {
    try { await this.#options[kind].account(AbortSignal.timeout(120_000)); return 'ready'; }
    catch (cause) {
      const failure = agentFailure(cause, 'director');
      return failure === 'login_required' || failure === 'not_installed' || failure === 'unsupported' ? failure : 'failed';
    }
  }
  getAgentAccounts(): Promise<AgentReply<Record<DirectorKind, AccountState>>> {
    return this.exclusive(async () => {
      const [codex, claude] = await Promise.all([this.account('codex'), this.account('claude')]);
      return { ok: true, value: { codex, claude } };
    });
  }
  loginAgent(kind: DirectorKind): Promise<AgentReply<AccountState>> {
    if (kind !== 'codex' && kind !== 'claude') return Promise.resolve(refuse('invalid'));
    return this.exclusive(async () => {
      const controller = new AbortController();
      // The exit code is not trusted: the account check below decides.
      const done = this.#options[kind].login(controller.signal).catch(() => {});
      this.#login = { controller, done };
      try { await done; } finally { this.#login = undefined; }
      return { ok: true, value: await this.account(kind) };
    });
  }
  async cancelAgentLogin(): Promise<AgentReply<null>> { this.#login?.controller.abort(); await this.#login?.done; return { ok: true, value: null }; }
  private async exclusive<T>(work: () => Promise<AgentReply<T>>): Promise<AgentReply<T>> {
    if (this.#closed) return refuse('closed');
    // A process whose exit is unconfirmed may still be editing: never start another one beside it.
    if (this.#busy || this.#loop?.active || this.#loop?.snapshot.failure === 'termination_failed') return refuse('busy');
    this.#busy = true;
    try { return await work(); } catch { return refuse('unavailable'); } finally { this.#busy = false; }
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
      if (!directory) return refuse('invalid');
      const project = { id: randomUUID(), directory };
      const described = await this.describe(project);
      this.#project = project;
      return { ok: true, value: described };
    });
  }
  startAgent(input: AgentStartInput): Promise<AgentReply<AgentRun>> {
    return this.exclusive(async () => {
      if (!fields(input, ['projectId', 'director', 'settings', 'goal', 'criteria', 'maxRounds', 'commands', 'acceptWarnings'])
        || (input.director !== 'codex' && input.director !== 'claude') || !parseSettings(input.director, input.settings) || !text(input.goal, AGENT_TEXT.goal) || !text(input.criteria, AGENT_TEXT.criteria)
        || !Number.isInteger(input.maxRounds) || input.maxRounds < 1 || input.maxRounds > AGENT_ROUNDS_MAX
        || !commandList(input.commands) || typeof input.acceptWarnings !== 'boolean'
        || !this.#project || input.projectId !== this.#project.id) return refuse('invalid');
      const { directory } = this.#project; const { director } = input; const settings = parseSettings(director, input.settings)!;
      const request = { director, settings, goal: input.goal, criteria: input.criteria, maxRounds: input.maxRounds, commands: [...input.commands] };
      const accepted = input.acceptWarnings;
      // Re-read at start: the folder may have changed since it was selected.
      const project = await this.describe(this.#project);
      if (project.warnings.length && !accepted) return { ok: false, code: 'warning', project };
      // Both sign-ins are verified before anything is spent.
      const states = await Promise.all((director === 'codex' ? ['claude', 'codex'] as const : ['claude'] as const).map((kind) => this.account(kind)));
      if (states.some((state) => state !== 'ready')) return refuse('account');
      if (this.#closed) return refuse('closed');
      const { claude, codex, save, onStatus, retryDelayMs } = this.#options;
      const choice = { model: settings.directorModel, effort: settings.directorEffort };
      this.#loop = new AgentLoop({ ...request, projectName: project.name }, {
        direct: async (prompt, signal) => director === 'claude' ? claude.direct(prompt, choice, signal)
          : codex.decide(`${directorRules}\n\n${prompt}`, decisionSchema, choice, signal).then(({ output, usage }) => ({ answer: output, usage })),
        execute: (prompt, commands, signal) => claude.execute(directory, prompt, { model: settings.executorModel, effort: settings.executorEffort, minutes: settings.minutes }, commands, signal),
        evidence: async (signal) => (await this.#gitState(directory, signal)).status || '(변경 없음 또는 확인 불가)',
        save, status: onStatus,
      }, retryDelayMs);
      return { ok: true, value: this.#loop.snapshot };
    });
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
  async close(): Promise<void> { this.#closed = true; await this.cancelAgentLogin(); if (this.#loop?.active) await this.#loop.stop(); else await this.#loop?.settled(); }
}
