import { MockProvider } from '../src/providers/mock-provider.ts';
import { ProviderRegistry } from '../src/providers/provider-registry.ts';
import { OpenAICompatibleProvider } from './providers/openai-compatible.ts';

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
