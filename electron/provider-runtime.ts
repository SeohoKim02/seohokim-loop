import { MockProvider } from '../src/providers/mock-provider.ts';
import { ProviderRegistry } from '../src/providers/provider-registry.ts';
import { OpenAICompatibleProvider } from './providers/openai-compatible.ts';
import type { OpenAICompatibleConfig } from './providers/openai-compatible.ts';
import { configurableProviderId } from '../src/providers/connection-configuration.ts';
import type { ConnectionConfiguration } from '../src/providers/connection-configuration.ts';
import { ProviderError, toProviderFailure } from '../src/providers/provider-error.ts';
import type { ProviderErrorCode } from '../src/providers/provider-error.ts';
import { validateSettings } from './connection-store.ts';
import type { ConnectionStore } from './connection-store.ts';

export function createProviderRegistry(environment: NodeJS.ProcessEnv): ProviderRegistry {
  const registry = new ProviderRegistry();
  registry.register(new MockProvider(), { type: 'mock', configured: true });
  const apiKey = environment.SEOHOKIM_LOOP_OPENAI_API_KEY;
  const baseUrl = environment.SEOHOKIM_LOOP_OPENAI_BASE_URL;
  const model = environment.SEOHOKIM_LOOP_OPENAI_MODEL;
  const provider = new OpenAICompatibleProvider(apiKey || baseUrl || model ? {
    id: 'openai-compatible', displayName: 'OpenAI-compatible', apiKey, baseUrl, model,
  } : undefined);
  const unavailableReason = provider.configurationError;
  registry.register(provider, {
    type: 'openai-compatible', configured: unavailableReason === undefined, unavailableReason,
  });
  return registry;
}

export class ProviderRuntime {
  readonly registry: ProviderRegistry;
  readonly #store: Pick<ConnectionStore, 'read' | 'save' | 'remove'>;
  readonly #environment: OpenAICompatibleConfig | undefined;
  #active: OpenAICompatibleConfig | undefined;
  #source: ConnectionConfiguration['source'] = 'none';
  #storageError?: ProviderErrorCode;

  constructor(environment: NodeJS.ProcessEnv, store: Pick<ConnectionStore, 'read' | 'save' | 'remove'>) {
    this.registry = createProviderRegistry(environment);
    this.#store = store;
    const apiKey = environment.SEOHOKIM_LOOP_OPENAI_API_KEY;
    const baseUrl = environment.SEOHOKIM_LOOP_OPENAI_BASE_URL;
    const model = environment.SEOHOKIM_LOOP_OPENAI_MODEL;
    this.#environment = apiKey || baseUrl || model ? {
      id: configurableProviderId, displayName: 'OpenAI-compatible', apiKey, baseUrl, model,
    } : undefined;
  }

  async initialize(): Promise<void> {
    try {
      const saved = await this.#store.read();
      this.apply(saved ? { ...saved, id: configurableProviderId, displayName: 'OpenAI-compatible' } : this.#environment,
        saved ? 'saved' : this.#environment ? 'environment' : 'none');
    } catch (cause) {
      // A damaged saved connection must not silently send work with different credentials.
      this.apply(undefined, 'unavailable', toProviderFailure(cause).code);
    }
  }

  private apply(config: OpenAICompatibleConfig | undefined, source: ConnectionConfiguration['source'], error?: ProviderErrorCode): void {
    const provider = new OpenAICompatibleProvider(config);
    const unavailableReason = error ?? provider.configurationError;
    this.registry.replace(provider, { type: 'openai-compatible', configured: unavailableReason === undefined, unavailableReason });
    this.#active = config;
    this.#source = source;
    this.#storageError = error;
  }

  getConfiguration(providerId: unknown): ConnectionConfiguration {
    this.requireId(providerId);
    // Environment metadata may contain credentials in a malformed URL/model. Never echo it.
    let baseUrl = '';
    let model = '';
    try {
      const valid = validateSettings({ baseUrl: this.#active?.baseUrl ?? '', model: this.#active?.model ?? '', apiKey: this.#active?.apiKey ?? '' });
      baseUrl = valid.baseUrl;
      model = valid.model;
    } catch { /* Empty editable fields are safer than disclosing invalid metadata. */ }
    return { id: configurableProviderId, baseUrl, model, hasApiKey: !!this.#active?.apiKey?.trim(),
      source: this.#source, hasSavedConfiguration: this.#source === 'saved' || this.#source === 'unavailable',
      ...(this.#storageError ? { storageError: this.#storageError } : {}) };
  }

  private requireId(providerId: unknown): void {
    if (providerId !== configurableProviderId) throw new ProviderError('INVALID_REQUEST');
  }

  async saveConfiguration(value: unknown): Promise<ConnectionConfiguration> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ProviderError('INVALID_REQUEST');
    const input = value as Record<string, unknown>;
    this.requireId(input.providerId);
    if (Object.keys(input).some((key) => !['providerId', 'baseUrl', 'model', 'apiKey'].includes(key))
      || typeof input.baseUrl !== 'string' || typeof input.model !== 'string'
      || (input.apiKey !== undefined && typeof input.apiKey !== 'string')) throw new ProviderError('INVALID_REQUEST');
    const apiKey = (input.apiKey as string | undefined)?.trim() || this.#active?.apiKey || '';
    const settings = validateSettings({ baseUrl: input.baseUrl, model: input.model, apiKey });
    for (const knownKey of [this.#active?.apiKey?.trim(), this.#environment?.apiKey?.trim()]) {
      if (knownKey && (settings.baseUrl.includes(knownKey) || decodeURIComponent(settings.baseUrl).includes(knownKey)
        || settings.model.includes(knownKey))) throw new ProviderError('CONFIG_INVALID');
    }
    await this.#store.save(settings);
    // Publish only after the atomic file replacement succeeded.
    this.apply({ ...settings, id: configurableProviderId, displayName: 'OpenAI-compatible' }, 'saved');
    return this.getConfiguration(configurableProviderId);
  }

  async removeConfiguration(providerId: unknown): Promise<ConnectionConfiguration> {
    this.requireId(providerId);
    await this.#store.remove();
    this.apply(this.#environment, this.#environment ? 'environment' : 'none');
    return this.getConfiguration(configurableProviderId);
  }
}
