import type { ProviderConnection } from '../providers/provider-registry.ts';
import { connectionStatus } from './connection-status.ts';

interface ConnectionsProps {
  providers: readonly ProviderConnection[];
  isLoading: boolean;
  error?: string;
  refresh(): Promise<void>;
}

export function Connections({ providers, isLoading, error, refresh }: ConnectionsProps) {
  return (
    <section aria-labelledby="connections-title">
      <div className="intro">
        <p className="eyebrow">CONNECTIONS</p>
        <h1 id="connections-title">AI 연결</h1>
        <p>SeohoKim Loop에서 사용할 AI를 확인하세요.</p>
      </div>
      <div className="connections-toolbar">
        <p>새로고침은 현재 앱의 설정 상태를 다시 확인합니다.</p>
        <button className="secondary-button" type="button" onClick={() => void refresh()} disabled={isLoading}>
          {isLoading ? '확인 중…' : '새로고침'}
        </button>
      </div>
      {error && <p className="error-message" role="alert">{error}</p>}
      {isLoading && <p className="connection-loading" role="status">AI 연결 상태를 불러오고 있습니다.</p>}
      <div className="connections-grid" aria-busy={isLoading}>
        {providers.map((provider) => {
          const status = connectionStatus(provider);
          const isMock = provider.type === 'mock';
          return (
            <article className="card connection-card" key={provider.id} aria-label={provider.displayName}
              data-testid="connection-card" data-provider-id={provider.id} data-state={status.state}>
              <div className="connection-heading">
                <div>
                  <p className="connection-kind">{isMock ? '테스트용 AI' : '외부 AI 서비스'}</p>
                  <h2>{provider.displayName}</h2>
                </div>
                <span className={`connection-status connection-${status.state}`}>{status.label}</span>
              </div>
              <p className="connection-description">{isMock
                ? '개발·테스트를 위한 예시 결과를 만듭니다. 실제 AI를 호출하지 않습니다.'
                : '설정한 AI 서비스로 작업을 보내고 생성된 결과를 받습니다.'}</p>
              <p className="connection-detail">{status.detail}</p>
              {!provider.configured && <p className="connection-unavailable">지금은 Loop에서 선택할 수 없습니다.</p>}
              {!isMock && (
                <div className="connection-help">
                  <p>현재 개발 버전에서는 환경 변수로 연결합니다.</p>
                  <p>설정 방법은 README를 참고하세요. 변경한 환경 변수는 앱을 다시 시작해야 반영됩니다.</p>
                </div>
              )}
            </article>
          );
        })}
      </div>
      {!isLoading && !error && providers.length === 0 && (
        <p className="connection-loading">등록된 AI 연결이 없습니다.</p>
      )}
    </section>
  );
}
