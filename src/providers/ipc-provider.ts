import type { AIProvider, ProviderRequest, ProviderResponse } from './ai-provider.ts';
import type { ProviderBridge } from './provider-ipc.ts';
import type { ProviderConnection } from './provider-registry.ts';
import { ProviderError } from './provider-error.ts';

// Renderer-side adapter contains public identity and a narrow bridge, never credentials.
export class IpcProvider implements AIProvider {
  readonly id: string;
  readonly displayName: string;
  private readonly bridge: ProviderBridge;

  constructor(connection: ProviderConnection, bridge: ProviderBridge) {
    this.id = connection.id;
    this.displayName = connection.displayName;
    this.bridge = bridge;
  }

  async execute(request: ProviderRequest): Promise<ProviderResponse> {
    let reply;
    try { reply = await this.bridge.executeProvider({ providerId: this.id, request }); }
    catch { throw new ProviderError('IPC_UNAVAILABLE'); }
    if (!reply.ok) throw new ProviderError(reply.error.code, reply.error.httpStatus);
    return reply.value;
  }
}
