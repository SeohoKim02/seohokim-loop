import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';
import type { ProviderBridge } from '../src/providers/provider-ipc.ts';
import { ProviderError, toProviderFailure } from '../src/providers/provider-error.ts';
import { connectionCheckFailure } from '../src/providers/connection-check.ts';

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
  ipc.handle('seohokim-loop:providers:test-connection', (event, providerId) => trusted(event)
    ? gateway.testConnection(providerId) : connectionCheckFailure(new ProviderError('IPC_FORBIDDEN')));
  return () => {
    ipc.removeHandler('seohokim-loop:providers:list');
    ipc.removeHandler('seohokim-loop:providers:execute');
    ipc.removeHandler('seohokim-loop:providers:test-connection');
  };
}
