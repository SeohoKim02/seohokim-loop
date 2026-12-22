import type { IpcMain, WebContents } from 'electron';
import { HistoryError } from '../src/domain/loop-history.ts';
import type { HistoryReply } from '../src/application/history-ipc.ts';
import type { LoopHistoryStore } from './history-store.ts';

export function registerHistoryIpc(ipc: Pick<IpcMain, 'handle' | 'removeHandler'>, contents: WebContents,
  rendererUrl: string, store: LoopHistoryStore): () => void {
  // Agent records are written only by main, from the run it executed itself.
  const saveLoop = (input: unknown) => {
    if (input && typeof input === 'object' && (input as { schemaVersion?: unknown }).schemaVersion === 2) throw new HistoryError('invalid');
    return store.save(input);
  };
  const operations = [
    ['save', 1, saveLoop], ['list', 0, (input: unknown) => store.list(input)],
    ['get', 1, (id: unknown) => store.get(id)], ['delete', 1, (id: unknown) => store.remove(id)],
  ] as const;
  for (const [name, count, action] of operations) {
    ipc.handle(`seohokim-loop:history:${name}`, async (event, ...args: unknown[]): Promise<HistoryReply<unknown>> => {
      if (contents.isDestroyed() || event.sender !== contents || event.senderFrame !== contents.mainFrame
        || event.senderFrame?.url !== rendererUrl || (args.length !== count && !(name === 'list' && args.length === 1))) return { ok: false, code: 'invalid' };
      try { return { ok: true, value: await action(args[0]) }; }
      catch (cause) { return { ok: false, code: cause instanceof HistoryError ? cause.code : 'unavailable' }; }
    });
  }
  return () => { for (const [name] of operations) ipc.removeHandler(`seohokim-loop:history:${name}`); };
}
