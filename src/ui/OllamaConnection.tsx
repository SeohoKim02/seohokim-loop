import { useEffect, useState } from 'react';
import type { ProviderConnection } from '../providers/provider-registry.ts';
import { ProviderError } from '../providers/provider-error.ts';

const labels = { not_installed: '설치 확인 필요', stopped: '서버 중지', no_models: '모델 없음', select_model: '모델 선택 필요', ready: '사용 가능', failed: '확인 실패' };

export function OllamaConnection({ provider, disabled, refresh }: { provider: ProviderConnection; disabled: boolean; refresh(): Promise<void> }) {
  const status = provider.ollama;
  const [model, setModel] = useState(status?.selectedModel ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => setModel(status?.selectedModel ?? ''), [status?.selectedModel]);
  async function save() {
    if (saving || disabled || !status?.models.includes(model)) return;
    setSaving(true); setError(undefined);
    try {
      if (!window.seohoKimLoop) throw new Error();
      const result = await window.seohoKimLoop.selectOllamaModel(model);
      if (!result.ok) setError(result.error.message);
      await refresh();
    } catch { setError('로컬 모델 선택을 저장하지 못했습니다. 연결을 다시 확인해주세요.'); }
    finally { setSaving(false); }
  }
  return <article className="card connection-card" aria-label={provider.displayName} data-testid="connection-card"
    data-provider-id={provider.id} data-state={status?.state ?? 'stopped'}>
    <div className="connection-heading">
      <div><p className="connection-kind">내 PC에서 실행 · Single AI 전용</p><h2>{provider.displayName}</h2></div>
      <span className={`connection-status connection-${provider.configured ? 'ready' : 'unavailable'}`}>{labels[status?.state ?? 'stopped']}</span>
    </div>
    <p className="connection-description">설치된 로컬 텍스트 모델만 사용합니다. API 키나 별도 API 요금 없이 PC의 CPU/GPU·메모리·전력을 사용합니다.</p>
    <p className="connection-detail">Cloud 모델과 외부 서버는 연결하지 않습니다. 모델별 성능과 라이선스는 다릅니다.</p>
    <p>{status?.installed ? '기본 경로에서 Ollama 설치 파일 확인됨' : '기본 경로의 설치 파일은 확인되지 않았습니다.'}</p>
    {status?.version && <p>로컬 API 버전: {status.version}</p>}
    {provider.unavailableReason && <p role="status">{new ProviderError(provider.unavailableReason).message}</p>}
    <div className="connection-settings">
      <label htmlFor="ollama-model">사용할 로컬 모델</label>
      <select id="ollama-model" value={status?.models.includes(model) ? model : ''} onChange={(event) => setModel(event.target.value)} disabled={disabled || saving || !status?.models.length}>
        <option value="">모델을 선택하세요</option>
        {status?.models.map((name) => <option key={name} value={name}>{name}</option>)}
      </select>
      <p className="connection-check-note">현재 선택: {status?.selectedModel ?? '없음'}</p>
      {error && <p className="error-message" role="alert">{error}</p>}
      <div className="connection-actions">
        <button type="button" className="secondary-button" disabled={disabled || saving || !status?.models.includes(model)} onClick={() => void save()}>{saving ? '저장 중…' : '모델 선택 저장'}</button>
        <button type="button" className="secondary-button" disabled={disabled || saving} onClick={() => void refresh()}>연결 확인</button>
      </div>
    </div>
    <p className="connection-check-note">연결 확인은 서버와 설치 모델만 조회합니다. AI 생성이나 모델 다운로드를 실행하지 않습니다.</p>
    <p className="connection-check-note">Ollama 설치·모델 준비 방법은 README를 참고하세요. 이번 버전은 첨부 없는 단일 AI 텍스트 실행을 지원합니다.</p>
  </article>;
}
