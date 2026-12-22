import type { AgentRun, AgentSettings, DirectorKind } from '../domain/agent-loop.ts';

export type ProjectWarning = 'not_git' | 'dirty' | 'git_unavailable';
/** The absolute path stays in main; the renderer only sees the folder name and an opaque ID. */
export interface AgentProject { id: string; name: string; changedFiles: number; warnings: ProjectWarning[] }
export interface AgentStartInput {
  projectId: string; director: DirectorKind; settings: AgentSettings; goal: string; criteria: string; maxRounds: number;
  commands: string[]; acceptWarnings: boolean;
}
export interface AgentAnswerInput { runId: string; answer: string; commands: string[] }
export type AgentReplyCode = 'closed' | 'invalid' | 'busy' | 'forbidden' | 'warning' | 'account' | 'unavailable';
export type AgentReply<T> = { ok: true; value: T } | { ok: false; code: AgentReplyCode; project?: AgentProject };
export type AccountState = 'ready' | 'login_required' | 'not_installed' | 'unsupported' | 'failed';
export interface AgentBridge {
  /** Metadata checks only; never a model call. */
  getAgentAccounts(): Promise<AgentReply<Record<DirectorKind, AccountState>>>;
  loginAgent(kind: DirectorKind): Promise<AgentReply<AccountState>>;
  cancelAgentLogin(): Promise<AgentReply<null>>;
  getAgentState(): Promise<AgentReply<{ run?: AgentRun }>>;
  selectAgentProject(): Promise<AgentReply<AgentProject | null>>;
  startAgent(input: AgentStartInput): Promise<AgentReply<AgentRun>>;
  answerAgent(input: AgentAnswerInput): Promise<AgentReply<AgentRun>>;
  stopAgent(runId: string): Promise<AgentReply<null>>;
  retryAgentSave(runId: string): Promise<AgentReply<null>>;
}
