import type { AccountState } from '../application/agent-ipc.ts';
import type { DirectorKind } from '../domain/agent-loop.ts';

const names: Record<DirectorKind, string> = { claude: 'Claude (Claude Code)', codex: 'ChatGPT (Codex)' };
const labels: Record<AccountState, string> = { ready: '연결됨', login_required: '로그인 필요', not_installed: '설치 필요', unsupported: '업데이트 필요', failed: '확인 실패' };
const install: Record<DirectorKind, string> = { claude: 'irm https://claude.ai/install.ps1 | iex', codex: 'npm install -g @openai/codex' };

export function AgentAccounts({ accounts, loggingIn, disabled, onCheck, onLogin, onCancel }: {
  accounts?: Record<DirectorKind, AccountState>; loggingIn?: DirectorKind; disabled: boolean;
  onCheck: () => void; onLogin: (kind: DirectorKind) => void; onCancel: () => void;
}) {
  return <section className="card request-card agent-accounts" aria-labelledby="agent-accounts-title" data-testid="agent-accounts">
    <div className="section-heading"><h2 id="agent-accounts-title">구독 계정</h2>
      <button className="secondary-button" type="button" disabled={disabled} onClick={onCheck}>다시 확인</button></div>
    {(['claude', 'codex'] as const).map((kind) => {
      const state = accounts?.[kind];
      return <div className="agent-account" key={kind} data-account={kind} data-state={state ?? 'checking'}>
        <strong>{names[kind]}</strong>
        <span role="status">{loggingIn === kind ? '브라우저에서 로그인을 마쳐주세요.' : state ? labels[state] : '확인 중… (처음에는 1분쯤 걸릴 수 있습니다)'}</span>
        {loggingIn === kind ? <button className="secondary-button" type="button" onClick={onCancel}>로그인 취소</button>
          : state === 'login_required' && <button className="secondary-button" type="button" disabled={disabled} onClick={() => onLogin(kind)}>로그인</button>}
        {(state === 'not_installed' || state === 'unsupported') && <p className="agent-note">PowerShell에서 실행한 뒤 다시 확인을 눌러주세요: <code>{install[kind]}</code></p>}
      </div>;
    })}
    <p className="agent-note">로그인은 공식 CLI가 브라우저에서 처리하며, 이 앱은 비밀번호나 토큰을 읽거나 저장하지 않습니다. Claude 연결은 항상 필요하고, ChatGPT 연결은 지시 AI로 Codex를 고를 때만 필요합니다.</p>
  </section>;
}
