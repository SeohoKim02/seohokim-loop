import type { IpcMain, WebContents } from 'electron';
import type { AgentAnswerInput, AgentBridge, AgentMoveInput, AgentRemoveInput, AgentReply, AgentStartInput, AgentUpdateInput } from '../src/application/agent-ipc.ts';
import type { DirectorKind } from '../src/domain/agent-loop.ts';

export function registerAgentIpc(ipc: Pick<IpcMain, 'handle' | 'removeHandler'>, contents: WebContents,
  rendererUrl: string, service: AgentBridge): () => void {
  const operations = [
    ['state', 0, () => service.getAgentState()], ['select-project', 0, () => service.selectAgentProject()],
    ['clear-project', 0, () => service.clearAgentProject()], ['open-folder', 1, (id: unknown) => service.openAgentFolder(id as string)],
    ['accounts', 0, () => service.getAgentAccounts()], ['login', 1, (kind: unknown) => service.loginAgent(kind as DirectorKind)],
    ['cancel-login', 0, () => service.cancelAgentLogin()],
    ['start', 1, (input: unknown) => service.startAgent(input as AgentStartInput)],
    ['answer', 1, (input: unknown) => service.answerAgent(input as AgentAnswerInput)],
    ['move', 1, (input: unknown) => service.moveAgent(input as AgentMoveInput)], ['remove-files', 1, (input: unknown) => service.removeAgentFiles(input as AgentRemoveInput)],
    ['update', 1, (input: unknown) => service.updateAgent(input as AgentUpdateInput)], ['resume', 1, (id: unknown) => service.resumeAgent(id as string)],
    ['stop', 1, (id: unknown) => service.stopAgent(id as string)], ['retry-save', 1, (id: unknown) => service.retryAgentSave(id as string)],
  ] as const;
  for (const [name, count, action] of operations) {
    ipc.handle(`seohokim-loop:agent:${name}`, async (event, ...args: unknown[]): Promise<AgentReply<unknown>> => {
      if (contents.isDestroyed() || event.sender !== contents || event.senderFrame !== contents.mainFrame
        || event.senderFrame?.url !== rendererUrl) return { ok: false, code: 'forbidden' };
      if (args.length !== count) return { ok: false, code: 'invalid' };
      try { return await action(args[0]); } catch { return { ok: false, code: 'unavailable' }; }
    });
  }
  return () => { for (const [name] of operations) ipc.removeHandler(`seohokim-loop:agent:${name}`); };
}
