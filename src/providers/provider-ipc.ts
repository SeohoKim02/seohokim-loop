import type { ProviderRequest, ProviderResponse } from './ai-provider.ts';
import type { ProviderConnection } from './provider-registry.ts';
import type { ProviderFailure } from './provider-error.ts';

export type ProviderReply<T> = { ok: true; value: T } | { ok: false; error: ProviderFailure };

export interface ProviderExecution {
  providerId: string;
  request: ProviderRequest;
}

export interface ProviderBridge {
  listProviders(): Promise<ProviderReply<ProviderConnection[]>>;
  executeProvider(input: ProviderExecution): Promise<ProviderReply<ProviderResponse>>;
}

declare global {
  interface Window {
    readonly seohoKimLoop?: ProviderBridge;
  }
}
