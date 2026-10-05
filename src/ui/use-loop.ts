import { useRef, useState } from 'react';
import { LoopService } from '../application/loop-service.ts';
import { MockPlanner } from '../application/mock-planner.ts';
import { MockProvider } from '../providers/mock-provider.ts';
import type { Loop } from '../domain/loop.ts';

export function useLoop() {
  const [service] = useState(() => new LoopService(new MockPlanner(), new MockProvider()));
  const [loop, setLoop] = useState<Loop>();
  const [error, setError] = useState<string>();
  const [isRunning, setIsRunning] = useState(false);
  const busy = useRef(false);

  async function start(userRequest: string): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setError(undefined);
    try {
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

  return { loop, error, isRunning, start };
}
