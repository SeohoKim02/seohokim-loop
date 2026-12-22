import { useCallback, useEffect, useRef, useState } from 'react';
import type { AccountState, AgentProject, AgentReply, AgentReplyCode, AgentStartInput } from '../application/agent-ipc.ts';
import type { AgentRun, DirectorKind } from '../domain/agent-loop.ts';

const messages: Record<AgentReplyCode, string> = {
  closed: '앱을 종료하는 중입니다.',
  invalid: '입력 또는 선택한 폴더를 확인해주세요. 드라이브 루트와 사용자 홈 폴더는 선택할 수 없습니다.',
  busy: '이미 진행 중인 작업이 있거나 이전 CLI의 종료를 확인하지 못했습니다.',
  account: '구독 계정 연결을 확인해주세요. 위의 구독 계정에서 로그인할 수 있습니다.',
  forbidden: '허용되지 않은 화면에서 보낸 요청입니다.', warning: '프로젝트 경고를 확인해주세요.', unavailable: '요청을 처리하지 못했습니다. 다시 시도해주세요.',
};

export function useAgentLoop() {
  const [run, setRun] = useState<AgentRun>();
  const [accounts, setAccounts] = useState<Record<DirectorKind, AccountState>>();
  const [loggingIn, setLoggingIn] = useState<DirectorKind>();
  const [project, setProject] = useState<AgentProject>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const lock = useRef(false);
  const refused = useRef<AgentReplyCode | undefined>(undefined);
  const active = run?.status === 'running' || run?.historySave === 'saving';

  const refresh = useCallback(async () => {
    const reply = await window.seohoKimLoop?.getAgentState?.().catch(() => undefined);
    if (reply?.ok) setRun(reply.value.run);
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
    lock.current = true; refused.current = undefined; setBusy(true); setError(undefined);
    try {
      const reply = await request();
      if (reply?.ok) { accept?.(reply.value); return true; }
      if (reply?.project) setProject(reply.project);
      refused.current = reply?.code;
      setError(messages[reply?.code ?? 'unavailable']);
    } catch { setError(messages.unavailable); }
    finally { lock.current = false; setBusy(false); await refresh(); }
    return false;
  }
  const bridge = window.seohoKimLoop;
  return { accounts, loggingIn, run, project, busy, error,
    checkAccounts: () => call(() => bridge?.getAgentAccounts(), setAccounts),
    login: async (kind: DirectorKind) => {
      setLoggingIn(kind);
      await call(() => bridge?.loginAgent(kind), (state) => setAccounts((current) => ({ codex: 'failed', claude: 'failed', ...current, [kind]: state })));
      setLoggingIn(undefined);
    },
    // Deliberately outside the lock: the sign-in being cancelled is what holds it.
    cancelLogin: () => { void bridge?.cancelAgentLogin(); },
    selectProject: () => call(() => bridge?.selectAgentProject(), (value) => { if (value) setProject(value); }),
    start: async (input: AgentStartInput) => {
      if (await call(() => bridge?.startAgent(input), setRun) || refused.current !== 'account') return;
      // Show which account is not connected.
      await call(() => bridge?.getAgentAccounts(), setAccounts);
      setError(messages.account);
    },
    answer: (answer: string, commands: string[]) => call(() => bridge?.answerAgent({ runId: run!.id, answer, commands }), setRun),
    stop: () => call(() => bridge?.stopAgent(run!.id)),
    retrySave: () => call(() => bridge?.retryAgentSave(run!.id)),
  };
}
