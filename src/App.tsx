import { useState } from 'react';
import type { FormEvent } from 'react';
import { LoopProgress } from './ui/LoopProgress.tsx';
import { useLoop } from './ui/use-loop.ts';
import { Connections } from './ui/Connections.tsx';
import { useConnections } from './ui/use-connections.ts';
import { connectionStatus } from './ui/connection-status.ts';

export function App() {
  const [request, setRequest] = useState('');
  const [page, setPage] = useState<'loop' | 'connections'>('loop');
  const connections = useConnections();
  const { providers } = connections;
  const { loop, error, isRunning, start, providerId, setProviderId } = useLoop(providers);
  const selectedProvider = providers.find((provider) => provider.id === providerId);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (connections.isSaving) return;
    void start(request);
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <svg className="brand-mark" viewBox="0 0 40 40" fill="none" aria-hidden="true">
            <rect width="40" height="40" rx="12" fill="currentColor" />
            <path d="M22 12h-5a7 7 0 0 0 0 14h2m-1-12h5a7 7 0 0 1 0 14h-5" stroke="white" strokeWidth="2.6" strokeLinecap="round" />
          </svg>
          <span>SeohoKim <strong>Loop</strong></span>
        </div>
        <span className="version-badge">v0.1 <span aria-hidden="true">·</span> 미리보기</span>
      </header>

      <nav className="app-navigation" aria-label="주 메뉴">
        <button type="button" aria-current={page === 'loop' ? 'page' : undefined} onClick={() => setPage('loop')}>Loop</button>
        <button type="button" aria-current={page === 'connections' ? 'page' : undefined} onClick={() => setPage('connections')}>Connections</button>
      </nav>

      <main>
        <div hidden={page !== 'loop'}>
        <section className="intro" aria-labelledby="page-title">
          <p className="eyebrow">나의 AI 작업 공간</p>
          <h1 id="page-title">할 일을 적으면, Loop가 이어갑니다.</h1>
          <p>요청부터 최종 정리까지, 여러 AI가 함께할 작업 공간입니다.</p>
        </section>

        <form className="card request-card" onSubmit={handleSubmit}>
          <div className="section-heading">
            <label htmlFor="request">새 작업</label>
            <span className="mode-badge"><span aria-hidden="true" /> Auto Mode</span>
          </div>
          <textarea
            id="request"
            value={request}
            onChange={(event) => setRequest(event.target.value)}
            placeholder="무엇을 함께 해결할까요?"
            aria-describedby="request-help"
            disabled={isRunning}
            rows={4}
          />
          <div className="provider-choice">
            <label htmlFor="provider">사용할 AI</label>
            <select id="provider" value={providerId} onChange={(event) => setProviderId(event.target.value)}
              disabled={isRunning || connections.isLoading || connections.isSaving || providers.length === 0} aria-describedby="request-help">
              {providers.map((provider) => (
                <option key={provider.id} value={provider.id} disabled={!provider.configured}>
                  {provider.displayName}{provider.type === 'mock' ? ' · 테스트용' : ''}{provider.configured ? '' : ` · ${connectionStatus(provider).detail}`}
                </option>
              ))}
            </select>
          </div>
          <div className="request-footer">
            <p id="request-help">{connections.error ? 'Connections에서 AI 연결 상태를 다시 확인해주세요.'
              : !selectedProvider ? 'AI 연결 상태를 확인하고 있습니다.' : selectedProvider.type === 'mock'
                ? <>기본 <strong>Mock AI</strong>로 5단계 예시를 체험합니다.<br />Connections에서 사용할 AI를 확인하세요.</>
                : <>선택한 AI로 초안을 생성합니다.<br />요청을 외부 API에 한 번 전송하며 사용 요금이 발생할 수 있습니다.</>}</p>
            <button className="primary-button" type="submit" disabled={isRunning || connections.isLoading || connections.isSaving || !request.trim() || !selectedProvider?.configured}>
              {isRunning ? 'Loop 진행 중' : 'Start Loop'}
              {isRunning ? <span className="spinner" aria-hidden="true" /> : <span aria-hidden="true">→</span>}
            </button>
          </div>
          {error && <p className="error-message" role="alert">{error}</p>}
          {connections.error && <p className="error-message" role="alert">{connections.error}</p>}
        </form>

        {loop ? <LoopProgress loop={loop} /> : (
          <section className="empty-state" aria-labelledby="empty-title">
            <span className="empty-mark" aria-hidden="true">↗</span>
            <div>
              <h2 id="empty-title">첫 번째 Loop를 시작해보세요</h2>
              <p>조사, 글쓰기, 아이디어, 코딩까지. 원하는 작업을 자유롭게 적어주세요.</p>
            </div>
          </section>
        )}
        </div>
        {page === 'connections' && <Connections {...connections} isLoopRunning={isRunning} />}
      </main>
      <footer className="app-footer">하나의 요청, 차근차근 완성되는 결과.</footer>
    </div>
  );
}
