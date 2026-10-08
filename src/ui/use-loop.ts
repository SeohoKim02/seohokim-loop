import { useRef, useState } from 'react';
import { LoopService } from '../application/loop-service.ts';
import { MockPlanner } from '../application/mock-planner.ts';
import { DraftReviewImprove } from '../application/draft-review-improve.ts';
import { AutoLoopService } from '../application/auto-loop-service.ts';
import { ProviderRegistry } from '../providers/provider-registry.ts';
import { IpcProvider } from '../providers/ipc-provider.ts';
import { ProviderError } from '../providers/provider-error.ts';
import type { ProviderConnection } from '../providers/provider-registry.ts';
import type { Loop } from '../domain/loop.ts';

export function useLoop(providers: readonly ProviderConnection[]) {
  const [providerId, setProviderId] = useState('mock');
  const [executionMode, setExecutionMode] = useState<'auto' | 'single' | 'collaboration'>('auto');
  const [reviewerId, setReviewerId] = useState('');
  const [loop, setLoop] = useState<Loop>();
  const [error, setError] = useState<string>();
  const [isRunning, setIsRunning] = useState(false);
  const busy = useRef(false);

  async function start(userRequest: string): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setError(undefined);
    try {
      if (!window.seohoKimLoop) throw new ProviderError('IPC_UNAVAILABLE');
      // This registry contains only public identities and IPC adapters, never credentials.
      const registry = new ProviderRegistry();
      for (const summary of providers) registry.register(new IpcProvider(summary, window.seohoKimLoop), summary);
      if (executionMode === 'auto') {
        setIsRunning(true);
        await new AutoLoopService(registry).run(userRequest, setLoop);
        return;
      }
      const connection = providers.find((provider) => provider.id === providerId);
      if (!connection) throw new ProviderError('PROVIDER_NOT_FOUND');
      if (!connection.configured) throw new ProviderError(connection.unavailableReason ?? 'CONFIG_MISSING');
      const service = executionMode === 'collaboration'
        ? new LoopService(new DraftReviewImprove(providerId, reviewerId), registry)
        : new LoopService(new MockPlanner(connection.type === 'mock' ? 'demo' : 'single-work'), registry.get(providerId));
      const created = service.create(userRequest, 'manual');
      setLoop(created);
      setIsRunning(true);
      await service.run(created, setLoop);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Loop를 시작하지 못했습니다. 다시 시도해주세요.');
    } finally {
      busy.current = false;
      setIsRunning(false);
    }
  }

  return { loop, error, isRunning, start, providerId, setProviderId, reviewerId, setReviewerId, executionMode, setExecutionMode };
}
