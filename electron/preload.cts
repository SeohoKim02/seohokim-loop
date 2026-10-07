import { contextBridge, ipcRenderer } from 'electron';
import type { ProviderBridge } from '../src/providers/provider-ipc.ts';

// Sandboxed preload has no local runtime imports. Only these three fixed channels exist.
const bridge: ProviderBridge = {
  listProviders: () => ipcRenderer.invoke('seohokim-loop:providers:list'),
  executeProvider: (input) => ipcRenderer.invoke('seohokim-loop:providers:execute', input),
  testConnection: (providerId) => ipcRenderer.invoke('seohokim-loop:providers:test-connection', providerId),
};
contextBridge.exposeInMainWorld('seohoKimLoop', Object.freeze(bridge));
