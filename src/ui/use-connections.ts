import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProviderConnection } from '../providers/provider-registry.ts';
import { connectionCheckFailure } from '../providers/connection-check.ts';
import type { ConnectionCheckResult } from '../providers/connection-check.ts';
import { ProviderError } from '../providers/provider-error.ts';

export interface ConnectionCheckState {
  checking: boolean;
  result?: ConnectionCheckResult;
}

export function useConnections() {
  const [providers, setProviders] = useState<ProviderConnection[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string>();
  const requestVersion = useRef(0);
  const [checks, setChecks] = useState<Record<string, ConnectionCheckState>>({});
  const checking = useRef(new Set<string>());

  // Explicit action only. The ref closes the gap before React renders disabled buttons.
  const testConnection = useCallback(async (providerId: string): Promise<void> => {
    if (checking.current.has(providerId)) return;
    checking.current.add(providerId);
    setChecks((current) => ({ ...current, [providerId]: { checking: true } }));
    let result: ConnectionCheckResult;
    try {
      if (!window.seohoKimLoop) throw new Error();
      result = await window.seohoKimLoop.testConnection(providerId);
    } catch {
      result = connectionCheckFailure(new ProviderError('IPC_UNAVAILABLE'));
    } finally {
      checking.current.delete(providerId);
    }
    setChecks((current) => ({ ...current, [providerId]: { checking: false, result } }));
  }, []);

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

  return { providers, isLoading, error, refresh, checks, testConnection };
}
