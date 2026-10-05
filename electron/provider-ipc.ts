import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';
import type { ProviderBridge } from '../src/providers/provider-ipc.ts';
import { ProviderError, toProviderFailure } from '../src/providers/provider-error.ts';

export function registerProviderIpc(
  ipc: Pick<IpcMain, 'handle' | 'removeHandler'>,
  contents: WebContents,
  rendererUrl: string,
  gateway: ProviderBridge,
): () => void {
  function trusted(event: IpcMainInvokeEvent): boolean {
    return !contents.isDestroyed() && event.sender === contents
      && event.senderFrame === contents.mainFrame && event.senderFrame?.url === rendererUrl;
  }
  const forbidden = () => ({ ok: false, error: toProviderFailure(new ProviderError('IPC_FORBIDDEN')) });
  ipc.handle('seohokim-loop:providers:list', (event) => trusted(event) ? gateway.listProviders() : forbidden());
  ipc.handle('seohokim-loop:providers:execute', (event, input) => trusted(event) ? gateway.executeProvider(input) : forbidden());
  return () => {
    ipc.removeHandler('seohokim-loop:providers:list');
    ipc.removeHandler('seohokim-loop:providers:execute');
  };
}
