import type { AgentModels, AgentRun, DirectorKind } from '../domain/agent-loop.ts';

export type ProjectWarning = 'not_git' | 'dirty' | 'git_unavailable';
/** The absolute path stays in main; the renderer only sees the folder name and an opaque ID. */
export interface AgentProject { id: string; name: string; changedFiles: number; warnings: ProjectWarning[] }
export interface AgentStartInput {
  projectId: string; director: DirectorKind; models: AgentModels; goal: string; criteria: string; maxRounds: number;
  commands: string[]; acceptWarnings: boolean;
}
export interface AgentAnswerInput { runId: string; answer: string; commands: string[] }
export type AgentReplyCode = 'disabled' | 'invalid' | 'busy' | 'forbidden' | 'warning' | 'unavailable';
export type AgentReply<T> = { ok: true; value: T } | { ok: false; code: AgentReplyCode; project?: AgentProject };
export interface AgentBridge {
  getAgentState(): Promise<AgentReply<{ enabled: boolean; run?: AgentRun }>>;
  selectAgentProject(): Promise<AgentReply<AgentProject | null>>;
  startAgent(input: AgentStartInput): Promise<AgentReply<AgentRun>>;
  answerAgent(input: AgentAnswerInput): Promise<AgentReply<AgentRun>>;
  stopAgent(runId: string): Promise<AgentReply<null>>;
  retryAgentSave(runId: string): Promise<AgentReply<null>>;
}
