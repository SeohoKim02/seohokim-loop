import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProviderConnection } from '../providers/provider-registry.ts';

export function useConnections() {
  const [providers, setProviders] = useState<ProviderConnection[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string>();
  const requestVersion = useRef(0);

  const refresh = useCallback(async (): Promise<void> => {
    const version = ++requestVersion.current;
    setIsLoading(true);
    setError(undefined);
    try {
      if (!window.seohoKimLoop) throw new Error();
      const reply = await window.seohoKimLoop.listProviders();
      if (!reply.ok) throw new Error();
      if (version === requestVersion.current) setProviders(reply.value);
    } catch {
      if (version === requestVersion.current) {
        // Do not advertise a stale connection as usable after a failed lookup.
        setProviders([]);
        setError('AI 연결 상태를 불러오지 못했습니다. 새로고침으로 다시 확인해주세요.');
      }
    } finally {
      if (version === requestVersion.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => { requestVersion.current += 1; };
  }, [refresh]);

  return { providers, isLoading, error, refresh };
}
