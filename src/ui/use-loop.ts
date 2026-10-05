import { useEffect, useRef, useState } from 'react';
import { LoopService } from '../application/loop-service.ts';
import { MockPlanner } from '../application/mock-planner.ts';
import { IpcProvider } from '../providers/ipc-provider.ts';
import { ProviderError } from '../providers/provider-error.ts';
import type { ProviderConnection } from '../providers/provider-registry.ts';
import type { Loop } from '../domain/loop.ts';

export function useLoop() {
  const [providers, setProviders] = useState<ProviderConnection[]>([]);
  const [providerId, setProviderId] = useState('mock');
  const [loop, setLoop] = useState<Loop>();
  const [error, setError] = useState<string>();
  const [isRunning, setIsRunning] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    let disposed = false;
    async function load() {
      try {
        if (!window.seohoKimLoop) throw new ProviderError('IPC_UNAVAILABLE');
        const reply = await window.seohoKimLoop.listProviders();
        if (!reply.ok) throw new ProviderError(reply.error.code);
        if (!disposed) setProviders(reply.value);
      } catch {
        if (!disposed) setError(new ProviderError('IPC_UNAVAILABLE').message);
      }
    }
    void load();
    return () => { disposed = true; };
  }, []);

  async function start(userRequest: string): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setError(undefined);
    try {
      const connection = providers.find((provider) => provider.id === providerId);
      if (!connection) throw new ProviderError('PROVIDER_NOT_FOUND');
      if (!connection.configured) throw new ProviderError(connection.unavailableReason ?? 'CONFIG_MISSING');
      if (!window.seohoKimLoop) throw new ProviderError('IPC_UNAVAILABLE');
      const service = new LoopService(
        new MockPlanner(connection.type === 'mock' ? 'demo' : 'single-work'),
        new IpcProvider(connection, window.seohoKimLoop),
      );
      const created = service.create(userRequest);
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

  return { loop, error, isRunning, start, providers, providerId, setProviderId };
}
