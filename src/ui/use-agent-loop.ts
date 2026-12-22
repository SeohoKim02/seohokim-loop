import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentProject, AgentReply, AgentReplyCode, AgentStartInput } from '../application/agent-ipc.ts';
import type { AgentRun } from '../domain/agent-loop.ts';

const messages: Record<AgentReplyCode, string> = {
  disabled: '에이전트 반복은 개발 실행에서만 사용할 수 있습니다.',
  invalid: '입력 또는 선택한 폴더를 확인해주세요. 드라이브 루트와 사용자 홈 폴더는 선택할 수 없습니다.',
  busy: '이미 진행 중인 작업이 있거나 이전 CLI의 종료를 확인하지 못했습니다.',
  forbidden: '허용되지 않은 화면에서 보낸 요청입니다.', warning: '프로젝트 경고를 확인해주세요.', unavailable: '요청을 처리하지 못했습니다. 다시 시도해주세요.',
};

export function useAgentLoop() {
  const [enabled, setEnabled] = useState(false);
  const [run, setRun] = useState<AgentRun>();
  const [project, setProject] = useState<AgentProject>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const lock = useRef(false);
  const active = run?.status === 'running' || run?.historySave === 'saving';

  const refresh = useCallback(async () => {
    const reply = await window.seohoKimLoop?.getAgentState?.().catch(() => undefined);
    if (reply?.ok) { setEnabled(reply.value.enabled); setRun(reply.value.run); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void refresh(), 700);
    return () => clearInterval(timer);
  }, [active, refresh]);

  /** Resolves true only when main accepted the request. */
  async function call<T>(request: () => Promise<AgentReply<T>> | undefined, accept?: (value: T) => void): Promise<boolean> {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError(undefined);
    try {
      const reply = await request();
      if (reply?.ok) { accept?.(reply.value); return true; }
      if (reply?.project) setProject(reply.project);
      setError(messages[reply?.code ?? 'unavailable']);
    } catch { setError(messages.unavailable); }
    finally { lock.current = false; setBusy(false); await refresh(); }
    return false;
  }
  const bridge = window.seohoKimLoop;
  return { enabled, run, project, busy, error,
    selectProject: () => call(() => bridge?.selectAgentProject(), (value) => { if (value) setProject(value); }),
    start: (input: AgentStartInput) => call(() => bridge?.startAgent(input), setRun),
    answer: (answer: string, commands: string[]) => call(() => bridge?.answerAgent({ runId: run!.id, answer, commands }), setRun),
    stop: () => call(() => bridge?.stopAgent(run!.id)),
    retrySave: () => call(() => bridge?.retryAgentSave(run!.id)),
  };
}
