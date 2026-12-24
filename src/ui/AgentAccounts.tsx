import type { AccountState } from '../application/agent-ipc.ts';
import type { DirectorKind } from '../domain/agent-loop.ts';
import { t } from './i18n.ts';

const names: Record<DirectorKind, string> = { claude: 'Claude · Claude Code', codex: 'ChatGPT · Codex' };
const labels: Record<AccountState, string> = { ready: '연결됨', login_required: '로그인 필요', not_installed: '설치 필요', unsupported: '업데이트 필요', failed: '확인 실패' };
const install: Record<DirectorKind, string> = { claude: 'irm https://claude.ai/install.ps1 | iex', codex: 'irm https://chatgpt.com/codex/install.ps1 | iex' };
const actions: Partial<Record<AccountState, string>> = { login_required: '로그인', not_installed: '설치하고 연결', unsupported: '업데이트' };
const kinds = ['claude', 'codex'] as const;

export function AgentAccounts({ accounts, loggingIn, disabled, onCheck, onLogin, onCancel }: {
  accounts?: Record<DirectorKind, AccountState>; loggingIn?: DirectorKind; disabled: boolean;
  onCheck: () => void; onLogin: (kind: DirectorKind) => void; onCancel: () => void;
}) {
  const missing = kinds.filter((kind) => accounts?.[kind] === 'not_installed' || accounts?.[kind] === 'unsupported');
  return <section className="card agent-accounts" aria-label={t('구독 계정')} data-testid="agent-accounts">
    <div className="agent-account-row">
      {kinds.map((kind) => {
        const state = accounts?.[kind]; const action = state && actions[state];
        const installing = state === 'not_installed' || state === 'unsupported';
        return <div className="agent-account" key={kind} data-account={kind} data-state={state ?? 'checking'}>
          <span className="agent-dot" aria-hidden="true" /><strong>{names[kind]}</strong>
          <span role="status">{loggingIn === kind ? t(installing ? '설치하고 있습니다. 몇 분 걸릴 수 있으며, 로그인이 필요하면 브라우저가 열립니다.' : '브라우저에서 로그인을 마쳐주세요.') : state ? t(labels[state]) : t('확인 중…')}</span>
          {loggingIn === kind ? <button className="secondary-button" type="button" onClick={onCancel}>{t(installing ? '취소' : '로그인 취소')}</button>
            : action && <button className="secondary-button" type="button" disabled={disabled} onClick={() => onLogin(kind)}>{t(action)}</button>}
        </div>;
      })}
      <button className="secondary-button agent-recheck" type="button" disabled={disabled} onClick={onCheck}>{t('다시 확인')}</button>
    </div>
    {missing.length > 0 && <details className="agent-note"><summary>{t('버튼으로 설치되지 않을 때')}</summary>
      {missing.map((kind) => <p key={kind}>{t('{0}: PowerShell에서 실행한 뒤 다시 확인을 눌러주세요.', names[kind])} <code>{install[kind]}</code></p>)}</details>}
    {accounts && kinds.some((kind) => accounts[kind] !== 'ready')
      && <p className="agent-note">{t('로그인은 공식 CLI가 브라우저에서 처리하며, 이 앱은 비밀번호나 토큰을 읽거나 저장하지 않습니다. 쓰려는 곳의 계정만 로그인하면 됩니다.')}</p>}
  </section>;
}
