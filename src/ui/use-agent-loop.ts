import { useCallback, useEffect, useRef, useState } from 'react';
import type { AccountState, AgentProject, AgentReply, AgentReplyCode, AgentStartInput } from '../application/agent-ipc.ts';
import type { AgentRun, DirectorKind } from '../domain/agent-loop.ts';
import type { AgentPlan } from './AgentSetup.tsx';
import { t } from './i18n.ts';

const messages: Record<AgentReplyCode, string> = {
  closed: t('앱을 종료하는 중입니다.'),
  invalid: t('입력한 내용을 확인해주세요.'),
  folder: t('드라이브 전체(C:)와 사용자 폴더 전체는 고를 수 없습니다. 바탕화면처럼 그 안의 폴더를 고르거나, 폴더 없이 시작해주세요.'),
  busy: t('이미 진행 중인 작업이 있거나 이전 CLI의 종료를 확인하지 못했습니다.'),
  account: t('구독 계정 연결을 확인해주세요. 위의 구독 계정에서 로그인할 수 있습니다.'),
  forbidden: t('허용되지 않은 화면에서 보낸 요청입니다.'), warning: t('프로젝트 경고를 확인해주세요.'), unavailable: t('요청을 처리하지 못했습니다. 다시 시도해주세요.'),
};

export function useAgentLoop() {
  const [run, setRun] = useState<AgentRun>();
  const [accounts, setAccounts] = useState<Record<DirectorKind, AccountState>>();
  const [loggingIn, setLoggingIn] = useState<DirectorKind>();
  const [project, setProject] = useState<AgentProject>();
  const [hasFolder, setHasFolder] = useState(false);
  const [runProjectId, setRunProjectId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const lock = useRef(false);
  const cancelled = useRef(false);
  const refused = useRef<AgentReplyCode | undefined>(undefined);
  const watching = run?.status === 'running' || run?.status === 'waiting_limit' || run?.historySave === 'saving';
  // A wait for a usage limit can last days: look less often.
  const interval = run?.status === 'waiting_limit' ? 5_000 : 700;

  const refresh = useCallback(async () => {
    const reply = await window.seohoKimLoop?.getAgentState?.().catch(() => undefined);
    if (!reply?.ok) return;
    setRun(reply.value.run); setHasFolder(!!reply.value.hasFolder); setRunProjectId(reply.value.runProjectId);
    // After a reload (a language change) the folder chosen earlier is still selected in main.
    setProject((current) => current ?? reply.value.project);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(() => void refresh(), interval);
    return () => clearInterval(timer);
  }, [watching, interval, refresh]);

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
  return { accounts, loggingIn, run, project, hasFolder, runProjectId, busy, error,
    checkAccounts: () => call(() => bridge?.getAgentAccounts(), setAccounts),
    login: async (kind: DirectorKind) => {
      setLoggingIn(kind); cancelled.current = false;
      let result: AccountState | undefined;
      await call(() => bridge?.loginAgent(kind), (state) => { result = state; setAccounts((current) => ({ codex: 'failed', claude: 'failed', ...current, [kind]: state })); });
      if (!cancelled.current && (result === 'not_installed' || result === 'unsupported')) setError(t('자동 설치를 마치지 못했습니다. 인터넷 연결을 확인하고 다시 누르거나, 계정 줄의 안내대로 직접 설치해주세요.'));
      setLoggingIn(undefined);
    },
    // Deliberately outside the lock: the sign-in being cancelled is what holds it.
    cancelLogin: () => { cancelled.current = true; void bridge?.cancelAgentLogin(); },
    selectProject: () => call(() => bridge?.selectAgentProject(), (value) => { if (value) setProject(value); }),
    clearProject: () => call(() => bridge?.clearAgentProject(), () => setProject(undefined)),
    openFolder: () => call(() => bridge?.openAgentFolder(run!.id)),
    start: async (input: AgentStartInput) => {
      if (await call(() => bridge?.startAgent(input), setRun) || refused.current !== 'account') return;
      // Show which account is not connected.
      await call(() => bridge?.getAgentAccounts(), setAccounts);
      setError(messages.account);
    },
    answer: (answer: string, commands: string[]) => call(() => bridge?.answerAgent({ runId: run!.id, answer, commands }), setRun),
    move: (projectId: string, answer: string, acceptWarnings: boolean) => call(() => bridge?.moveAgent({ runId: run!.id, projectId, answer, acceptWarnings }), setRun),
    removeFiles: (paths: string[]) => call(() => bridge?.removeAgentFiles({ runId: run!.id, paths }), setRun),
    update: (plan: AgentPlan) => call(() => bridge?.updateAgent({ runId: run!.id, ...plan }), setRun),
    resume: () => call(() => bridge?.resumeAgent(run!.id)),
    stop: () => call(() => bridge?.stopAgent(run!.id)),
    retrySave: () => call(() => bridge?.retryAgentSave(run!.id)),
  };
}
