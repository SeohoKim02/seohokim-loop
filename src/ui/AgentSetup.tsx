import { AGENT_ROUNDS_DEFAULT, AGENT_ROUNDS_MAX, AGENT_WORKERS_MAX, defaultModel, defaultWorker, directorNames, effortLabels, efforts, executorMinutes, LIMIT_RETRY_DEFAULT, limitRetries, models, permissionLabels, workerNames } from '../domain/agent-loop.ts';
import type { AgentSettings, AiKind, Effort, Permission, Worker } from '../domain/agent-loop.ts';
import type { AccountState } from '../application/agent-ipc.ts';
import { t } from './i18n.ts';

/** Who directs, who works, with which models, and when to stop. The same editor serves the start form and a run in progress. */
export interface AgentPlan { director: AiKind; settings: AgentSettings; maxRounds: number }
const kinds = ['claude', 'codex'] as const;

function Kinds({ id, names, value, disabled, onChange }: { id: string; names: Record<AiKind, string>; value: AiKind; disabled: boolean; onChange: (kind: AiKind) => void }) {
  return <div className="agent-choice" role="group">{kinds.map((kind) => <button key={kind} type="button" data-testid={`${id}-${kind}`} aria-pressed={value === kind}
    disabled={disabled} onClick={() => { if (value !== kind) onChange(kind); }}>{names[kind]}</button>)}</div>;
}
function Choice({ id, kind, model, effort, disabled, onChange }: { id: string; kind: AiKind; model: string; effort: Effort; disabled: boolean; onChange: (change: { model?: string; effort?: Effort }) => void }) {
  return <>
    <label>{t('모델')}<select data-testid={`${id}-model`} value={model} disabled={disabled} onChange={(event) => onChange({ model: event.target.value })}>
      <option value="">{t('CLI 기본값')}</option>{models[kind].map((name) => <option key={name}>{name}</option>)}</select></label>
    <label>{t('추론 강도')}<select data-testid={`${id}-effort`} value={effort} disabled={disabled} onChange={(event) => onChange({ effort: event.target.value as Effort })}>
      {efforts.map((value) => <option key={value} value={value}>{t(effortLabels[value])}</option>)}</select></label>
  </>;
}

export function AgentSetup({ value, disabled, accounts, onChange }: { value: AgentPlan; disabled: boolean; accounts?: Record<AiKind, AccountState>; onChange: (next: AgentPlan) => void }) {
  const { director, settings, maxRounds } = value; const { workers } = settings;
  const set = (change: Partial<AgentSettings>) => onChange({ ...value, settings: { ...settings, ...change } });
  const setWorker = (index: number, change: Partial<Worker>) => set({ workers: workers.map((worker, position) => position === index ? { ...worker, ...change } : worker) });
  const offline = (kind: AiKind) => accounts && accounts[kind] !== 'ready' && <p className="agent-role-warning" role="status">
    {t(accounts[kind] === 'login_required' ? '{0} 로그인이 필요합니다.' : '{0} 연결이 필요합니다. 맨 위 계정 줄을 확인해주세요.', directorNames[kind])}</p>;
  return <div className="agent-setup">
    <div className="agent-roles">
      <div className="agent-role" data-testid="agent-director">
        <h3>{t('지시하는 곳')}</h3>
        <Kinds id="agent-director" names={directorNames} value={director} disabled={disabled}
          onChange={(kind) => onChange({ ...value, director: kind, settings: { ...settings, directorModel: defaultModel[kind] } })} />
        <Choice id="agent-director" kind={director} model={settings.directorModel} effort={settings.directorEffort} disabled={disabled}
          onChange={(change) => set({ ...(change.model !== undefined ? { directorModel: change.model } : {}), ...(change.effort ? { directorEffort: change.effort } : {}) })} />
        <p className="agent-note">{t('지시문을 쓰고 보고를 검토합니다. 파일을 읽거나 바꾸지 못합니다.')}</p>
        {offline(director)}
      </div>
      <div className="agent-arrow" aria-hidden="true">→</div>
      <div className="agent-workers">
        {workers.map((worker, index) => <div className="agent-role" key={index} data-testid="agent-worker" data-worker={index + 1}>
          <h3>{workers.length > 1 ? t('작업하는 곳 {0}', index + 1) : t('작업하는 곳')}
            {workers.length > 1 && <button type="button" className="agent-remove" disabled={disabled} aria-label={t('작업하는 곳 {0} 빼기', index + 1)}
              onClick={() => set({ workers: workers.filter((_, position) => position !== index) })}>✕</button>}</h3>
          <Kinds id={`agent-worker-${index + 1}`} names={workerNames} value={worker.kind} disabled={disabled}
            onChange={(kind) => setWorker(index, { kind, model: defaultModel[kind], permission: Object.hasOwn(permissionLabels[kind], worker.permission) ? worker.permission : 'edit' })} />
          <Choice id={`agent-worker-${index + 1}`} kind={worker.kind} model={worker.model} effort={worker.effort} disabled={disabled} onChange={(change) => setWorker(index, change)} />
          <label>{t('권한')}<select data-testid={`agent-worker-${index + 1}-permission`} value={worker.permission} disabled={disabled} onChange={(event) => setWorker(index, { permission: event.target.value as Permission })}>
            {Object.entries(permissionLabels[worker.kind]).map(([permission, label]) => <option key={permission} value={permission}>{t(label)}</option>)}</select></label>
          {offline(worker.kind)}
        </div>)}
        {workers.length < AGENT_WORKERS_MAX && <button type="button" className="secondary-button agent-add" data-testid="agent-add-worker" disabled={disabled}
          onClick={() => set({ workers: [...workers, defaultWorker()] })}>{t('+ 작업하는 곳 추가')}</button>}
      </div>
    </div>
    {workers.length > 1 && <p className="agent-note">{t('지시하는 곳이 단계마다 알맞은 작업하는 곳을 고릅니다. 같은 폴더를 다루므로 한 번에 한 곳만 작업합니다.')}</p>}
    {workers.some((worker) => worker.kind === 'codex' && worker.permission !== 'read')
      && <p className="agent-note agent-caution">{t('Codex는 명령 목록 대신 자체 샌드박스로 제한됩니다. 프로젝트 폴더 안에서 파일을 바꾸고 명령을 실행하며, 네트워크는 쓰지 않습니다.')}</p>}
    <div className="agent-ending">
      <fieldset disabled={disabled}><legend>{t('끝내는 조건')}</legend>
        <label><input type="radio" data-testid="agent-until-done" checked={maxRounds === 0} onChange={() => onChange({ ...value, maxRounds: 0 })} /> {t('완성되면 끝')}
          <small>{t('(안전 상한 {0}회)', AGENT_ROUNDS_MAX)}</small></label>
        <label><input type="radio" data-testid="agent-limited" checked={maxRounds > 0} onChange={() => onChange({ ...value, maxRounds: AGENT_ROUNDS_DEFAULT })} />
          <select data-testid="agent-rounds" aria-label={t('최대 반복 횟수')} value={maxRounds || AGENT_ROUNDS_DEFAULT} onChange={(event) => onChange({ ...value, maxRounds: Number(event.target.value) })}>
            {Array.from({ length: AGENT_ROUNDS_MAX }, (_, index) => <option key={index} value={index + 1}>{index + 1}</option>)}</select>
          {t('회 반복하면 멈춤 (그 전에 완성되면 끝)')}</label>
      </fieldset>
      <label>{t('한 번 작업의 제한 시간')}<select data-testid="agent-minutes" value={settings.minutes} disabled={disabled} onChange={(event) => set({ minutes: Number(event.target.value) })}>
        {executorMinutes.map((minutes) => <option key={minutes} value={minutes}>{minutes ? t('{0}분', minutes) : t('제한 없음')}</option>)}</select></label>
      <label>{t('사용량 한도에 걸리면')}<select data-testid="agent-limit-wait" value={settings.limitRetry < 0 ? 'stop' : 'wait'} disabled={disabled}
        onChange={(event) => set({ limitRetry: event.target.value === 'stop' ? -1 : LIMIT_RETRY_DEFAULT })}>
        <option value="wait">{t('초기화 1분 뒤에 이어서 진행')}</option><option value="stop">{t('기다리지 않고 멈춤')}</option></select></label>
      {settings.limitRetry > 0 && <label>{t('초기화 시각을 모르면')}<select data-testid="agent-limit-retry" value={settings.limitRetry} disabled={disabled} onChange={(event) => set({ limitRetry: Number(event.target.value) })}>
        {limitRetries.filter((minutes) => minutes > 0).map((minutes) => <option key={minutes} value={minutes}>{t('{0}분마다 다시 시도', minutes)}</option>)}</select></label>}
    </div>
  </div>;
}
