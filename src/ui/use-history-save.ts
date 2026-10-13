import { useEffect, useRef, useState } from 'react';
import type { Loop } from '../domain/loop.ts';
import { saveCompletedHistory } from '../application/save-history.ts';
import { historySaveMessage } from '../application/history-ipc.ts';

export function useHistorySave(loop?: Loop) {
  const attempted = useRef<string | undefined>(undefined);
  const [notice, setNotice] = useState<{ id: string; failed: boolean; message: string }>();
  useEffect(() => {
    if (!loop || loop.status !== 'completed' || attempted.current === loop.id) return;
    attempted.current = loop.id;
    setNotice({ id: loop.id, failed: false, message: '기록을 보관하는 중…' });
    void saveCompletedHistory(loop, window.seohoKimLoop).then((reply) => {
      // A late result from an older Loop must not replace a newer save notice.
      if (attempted.current !== loop.id) return;
      setNotice({ id: loop.id, failed: !reply.ok,
        message: reply.ok ? '기록에 보관되었습니다.' : historySaveMessage(reply.code) });
    });
  }, [loop]);
  return notice?.id === loop?.id ? notice : undefined;
}
