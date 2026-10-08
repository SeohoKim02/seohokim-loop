import type { ProviderRequest, ProviderResponse } from '../src/providers/ai-provider.ts';
import type { ProviderBridge, ProviderExecution, ProviderReply } from '../src/providers/provider-ipc.ts';
import type { ProviderRegistry } from '../src/providers/provider-registry.ts';
import { ProviderError, toProviderFailure } from '../src/providers/provider-error.ts';
import { connectionCheckFailure } from '../src/providers/connection-check.ts';
import type { ProviderRuntime } from './provider-runtime.ts';
import type { ConnectionConfiguration } from '../src/providers/connection-configuration.ts';

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function text(value: unknown, limit: number): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= limit;
}

export function validateExecution(value: unknown): ProviderExecution {
  if (!record(value) || !exactKeys(value, ['providerId', 'request']) || !text(value.providerId, 100)
    || !record(value.request)) throw new ProviderError('INVALID_REQUEST');
  const request = value.request;
  if (!exactKeys(request, ['userRequest', 'stepTitle', 'previousOutputs', 'isFinalStep', ...(Object.hasOwn(request, 'objective') ? ['objective'] : [])])
    || (Object.hasOwn(request, 'objective') && !text(request.objective, 2_000))
    || !text(request.userRequest, 20_000) || !text(request.stepTitle, 200)
    || typeof request.isFinalStep !== 'boolean' || !Array.isArray(request.previousOutputs)
    || request.previousOutputs.length > 20
    || !request.previousOutputs.every((output: unknown) => text(output, 100_000))
    || request.previousOutputs.join('').length > 200_000) throw new ProviderError('INVALID_REQUEST');
  return {
    providerId: value.providerId,
    request: {
      userRequest: request.userRequest, stepTitle: request.stepTitle,
      previousOutputs: [...request.previousOutputs] as ProviderRequest['previousOutputs'],
      isFinalStep: request.isFinalStep,
      ...(Object.hasOwn(request, 'objective') ? { objective: request.objective as string } : {}),
    },
  };
}

// Transport-independent handler so hostile payloads and error sanitization are testable.
export function createProviderGateway(registry: ProviderRegistry, runtime?: Pick<ProviderRuntime, 'getConfiguration' | 'saveConfiguration' | 'removeConfiguration'>): ProviderBridge {
  let busy = false;
  let configuring = false;
  // Health checks never acquire or change the Loop execution lock.
  const checking = new Set<string>();
  async function change(action: () => Promise<ConnectionConfiguration>): Promise<ProviderReply<ConnectionConfiguration>> {
    if (busy || checking.size || configuring) return { ok: false, error: toProviderFailure(new ProviderError('CONFIG_BUSY')) };
    configuring = true;
    try { return { ok: true, value: await action() }; }
    catch (cause) { return { ok: false, error: toProviderFailure(cause) }; }
    finally { configuring = false; }
  }
  function configurationRuntime() {
    if (!runtime) throw new ProviderError('IPC_UNAVAILABLE');
    return runtime;
  }
  return {
    async getConfiguration(providerId) {
      try { return { ok: true, value: configurationRuntime().getConfiguration(providerId) }; }
      catch (cause) { return { ok: false, error: toProviderFailure(cause) }; }
    },
    saveConfiguration: (input) => change(() => configurationRuntime().saveConfiguration(input)),
    removeConfiguration: (providerId) => change(() => configurationRuntime().removeConfiguration(providerId)),
    async listProviders() {
      try { return { ok: true, value: registry.list() }; }
      catch (cause) { return { ok: false, error: toProviderFailure(cause) }; }
    },
    async testConnection(providerId: unknown) {
      let acquired: string | undefined;
      try {
        if (!text(providerId, 100) || providerId !== providerId.trim()) throw new ProviderError('INVALID_REQUEST');
        if (configuring) throw new ProviderError('BUSY');
        if (checking.has(providerId)) throw new ProviderError('BUSY');
        const provider = registry.get(providerId);
        if (!provider.testConnection) throw new ProviderError('CHECK_UNSUPPORTED');
        checking.add(providerId);
        acquired = providerId;
        await provider.testConnection();
        return { ok: true, checkedAt: new Date().toISOString() };
      } catch (cause) {
        return connectionCheckFailure(cause);
      } finally {
        if (acquired !== undefined) checking.delete(acquired);
      }
    },
    async executeProvider(value: unknown): Promise<ProviderReply<ProviderResponse>> {
      let acquired = false;
      try {
        const { providerId, request } = validateExecution(value);
        if (busy || configuring) throw new ProviderError('BUSY');
        const provider = registry.get(providerId);
        busy = true;
        acquired = true;
        const response = await provider.execute(request);
        if (!response || !text(response.output, 200_000)) throw new ProviderError('EXECUTION_FAILED');
        return { ok: true, value: { output: response.output } };
      } catch (cause) {
        return { ok: false, error: toProviderFailure(cause) };
      } finally {
        if (acquired) busy = false;
      }
    },
  };
}
