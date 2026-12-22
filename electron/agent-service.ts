import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { AgentAnswerInput, AgentBridge, AgentProject, AgentReply, AgentReplyCode, AgentStartInput } from '../src/application/agent-ipc.ts';
import { AGENT_COMMANDS_MAX, AGENT_ROUNDS_MAX, AGENT_TEXT, decisionSchema, validCommand, validModels } from '../src/domain/agent-loop.ts';
import type { AgentRun } from '../src/domain/agent-loop.ts';
import { directorRules } from './agent-prompts.ts';
import { AgentLoop } from './agent-loop.ts';
import { readGitState, resolveProject } from './agent-project.ts';
import type { GitState } from './agent-project.ts';
import type { ClaudeCode } from './claude-code.ts';

export interface AgentServiceOptions {
  enabled: boolean;
  selectFolder: () => Promise<string | undefined>;
  claude: Pick<ClaudeCode, 'direct' | 'execute'>;
  codex: { decide(input: string, schema: object, model: string, signal: AbortSignal): Promise<{ output: string }> };
  save: (run: AgentRun) => Promise<void>;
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
  constructor(options: AgentServiceOptions) { this.#options = options; this.#gitState = options.gitState ?? readGitState; }
  get pending(): boolean { return !!this.#loop && (this.#loop.active || this.#loop.snapshot.historySave === 'saving'); }

  async getAgentState(): Promise<AgentReply<{ enabled: boolean; run?: AgentRun }>> {
    return { ok: true, value: { enabled: this.#options.enabled, ...(this.#loop ? { run: this.#loop.snapshot } : {}) } };
  }
  private async exclusive<T>(work: () => Promise<AgentReply<T>>): Promise<AgentReply<T>> {
    if (!this.#options.enabled || this.#closed) return refuse('disabled');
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
      if (!fields(input, ['projectId', 'director', 'models', 'goal', 'criteria', 'maxRounds', 'commands', 'acceptWarnings'])
        || (input.director !== 'codex' && input.director !== 'claude') || !validModels(input.director, input.models) || !text(input.goal, AGENT_TEXT.goal) || !text(input.criteria, AGENT_TEXT.criteria)
        || !Number.isInteger(input.maxRounds) || input.maxRounds < 1 || input.maxRounds > AGENT_ROUNDS_MAX
        || !commandList(input.commands) || typeof input.acceptWarnings !== 'boolean'
        || !this.#project || input.projectId !== this.#project.id) return refuse('invalid');
      const { directory } = this.#project; const { director } = input; const models = { director: input.models.director, executor: input.models.executor };
      const request = { director, models, goal: input.goal, criteria: input.criteria, maxRounds: input.maxRounds, commands: [...input.commands] };
      const accepted = input.acceptWarnings;
      // Re-read at start: the folder may have changed since it was selected.
      const project = await this.describe(this.#project);
      if (project.warnings.length && !accepted) return { ok: false, code: 'warning', project };
      if (this.#closed) return refuse('disabled');
      const { claude, codex, save } = this.#options;
      this.#loop = new AgentLoop({ ...request, projectName: project.name }, {
        direct: async (prompt, signal) => director === 'claude' ? claude.direct(prompt, models.director, signal)
          : (await codex.decide(`${directorRules}\n\n${prompt}`, decisionSchema, models.director, signal)).output,
        execute: (prompt, commands, signal) => claude.execute(directory, prompt, models.executor, commands, signal),
        evidence: async (signal) => (await this.#gitState(directory, signal)).status || '(변경 없음 또는 확인 불가)',
        save,
      });
      return { ok: true, value: this.#loop.snapshot };
    });
  }
  async answerAgent(input: AgentAnswerInput): Promise<AgentReply<AgentRun>> {
    if (!this.#options.enabled || this.#closed) return refuse('disabled');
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
  async close(): Promise<void> { this.#closed = true; if (this.#loop?.active) await this.#loop.stop(); else await this.#loop?.settled(); }
}
