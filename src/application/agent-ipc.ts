import type { AgentRun, AgentSettings, DirectorKind, Language } from '../domain/agent-loop.ts';

export type ProjectWarning = 'not_git' | 'dirty' | 'git_unavailable';
/** The absolute path stays in main; the renderer only sees the folder name and an opaque ID. */
export interface AgentProject { id: string; name: string; changedFiles: number; warnings: ProjectWarning[] }
export interface AgentStartInput {
  /** null: no folder was chosen. Main makes a new, empty one for this run. */
  projectId: string | null; director: DirectorKind; settings: AgentSettings; language: Language; goal: string; criteria: string; maxRounds: number;
  commands: string[]; acceptWarnings: boolean;
}
/** Moves a waiting run to the folder chosen last, and continues there. `answer` may be empty. */
export interface AgentMoveInput { runId: string; projectId: string; answer: string; acceptWarnings: boolean }
/** `paths`: what the user ticked in the list of a waiting run. */
export interface AgentRemoveInput { runId: string; paths: string[] }
export interface AgentAnswerInput { runId: string; answer: string; commands: string[] }
/** Applies from the next step of a run in progress. */
export interface AgentUpdateInput { runId: string; director: DirectorKind; settings: AgentSettings; maxRounds: number }
export type AgentReplyCode = 'closed' | 'invalid' | 'busy' | 'forbidden' | 'warning' | 'folder' | 'account' | 'unavailable';
export type AgentReply<T> = { ok: true; value: T } | { ok: false; code: AgentReplyCode; project?: AgentProject };
export type AccountState = 'ready' | 'login_required' | 'not_installed' | 'unsupported' | 'failed';
export interface AgentBridge {
  /** Metadata checks only; never a model call. */
  getAgentAccounts(): Promise<AgentReply<Record<DirectorKind, AccountState>>>;
  /** Connects an account: installs or updates the official CLI when needed, then opens its browser sign-in. */
  loginAgent(kind: DirectorKind): Promise<AgentReply<AccountState>>;
  cancelAgentLogin(): Promise<AgentReply<null>>;
  /** `project`: the folder chosen in this session, as last described. `hasFolder`: the folder of `run` exists and can be opened. `runProjectId`: the chosen folder `run` works in. */
  getAgentState(): Promise<AgentReply<{ run?: AgentRun; project?: AgentProject; hasFolder?: boolean; runProjectId?: string }>>;
  selectAgentProject(): Promise<AgentReply<AgentProject | null>>;
  /** Forgets the chosen folder: the next run gets a new one. */
  clearAgentProject(): Promise<AgentReply<null>>;
  /** Shows the folder of this run in Explorer. */
  openAgentFolder(runId: string): Promise<AgentReply<null>>;
  startAgent(input: AgentStartInput): Promise<AgentReply<AgentRun>>;
  answerAgent(input: AgentAnswerInput): Promise<AgentReply<AgentRun>>;
  moveAgent(input: AgentMoveInput): Promise<AgentReply<AgentRun>>;
  /** Moves the ticked files and folders to the recycle bin, then continues. */
  removeAgentFiles(input: AgentRemoveInput): Promise<AgentReply<AgentRun>>;
  updateAgent(input: AgentUpdateInput): Promise<AgentReply<AgentRun>>;
  /** Tries again now instead of waiting for the usage limit to reset. */
  resumeAgent(runId: string): Promise<AgentReply<null>>;
  stopAgent(runId: string): Promise<AgentReply<null>>;
  retryAgentSave(runId: string): Promise<AgentReply<null>>;
}
