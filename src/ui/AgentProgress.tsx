import type { ReactNode } from 'react';
import { agentStatusLabels, directorNames, effortLabels, failureMessages, permissionLabels, roundLimit, verdictLabels, workerNames } from '../domain/agent-loop.ts';
import type { AgentQuestion, AgentRecord, AgentRound, AgentRun, AgentStatus, Effort } from '../domain/agent-loop.ts';
import { limitRetryLabel, locale, t } from './i18n.ts';

const badge: Record<AgentStatus, string> = { running: 'running', waiting_user: 'pending', waiting_limit: 'pending', completed: 'completed', max_reached: 'pending', cancelled: 'cancelled', failed: 'failed' };
const time = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour12: false });
const count = (value: number) => value.toLocaleString(locale);
const choice = (model: string, effort: Effort) => `${model || t('CLI 기본 모델')} (${t(effortLabels[effort]).split(' (')[0]})`;

function Questions({ items }: { items: AgentQuestion[] }) {
  return items.map((item, index) => <div className="agent-block" key={index} data-testid="agent-question" data-source={item.source}>
    <h4>{t('사용자 확인 요청')}</h4><p className="step-output">{item.reason}</p>
    {item.answer && <><h4>{t('내 답변')}</h4><p className="step-output">{item.answer}</p></>}
  </div>);
}
function Round({ round, status, latest }: { round: AgentRound; status: AgentStatus; latest: boolean }) {
  const state = round.completedAt ? '보고 받음' : status === 'running' ? '작업 중' : status === 'waiting_limit' ? '사용량 초기화 대기' : status === 'cancelled' ? '중지됨' : '실패';
  return <details className="agent-round" open={latest} data-testid="agent-round" data-round={round.index} data-worker={round.worker}>
    <summary><strong>{t('{0}회차', round.index)}</strong> · {workerNames[round.kind]} {round.model} · {t(state)}{round.review && ` · ${t('판정')}: ${t(verdictLabels[round.review.decision])}`} · {time(round.startedAt)}</summary>
    <h4>{t('지시문')}</h4><p className="step-output">{round.instruction}</p>
    {round.report && <><h4>{t('작업 보고')}</h4><p className="step-output" data-testid="agent-report">{round.report}</p></>}
    {round.denials.length > 0 && <><h4>{t('거절된 작업')}</h4><p className="step-error">{round.denials.join('\n')}</p></>}
    {round.review && <><h4>{t('판정')}: {t(verdictLabels[round.review.decision])}</h4><p className="step-output" data-testid="agent-review">{round.review.reason}</p></>}
  </details>;
}

/** `children`: the controls of a run in progress. A stored record has none. */
export function AgentProgress({ goal, status, record, phase, children }: { goal: string; status: AgentStatus; record: AgentRecord; phase?: AgentRun['phase']; children?: ReactNode }) {
  const questions = (round: number) => record.questions.filter((item) => item.afterRound === round);
  const { settings } = record; const limit = roundLimit(record.maxRounds); const current = record.rounds.at(-1);
  return <section className="card progress-card agent-progress" aria-label={t('에이전트 반복 진행')} data-testid="agent-run" data-status={status}>
    <div className="section-heading"><h2>{t('진행 상황')}</h2>
      <span className={`status status-${badge[status]}`} role="status">{t(agentStatusLabels[status])}</span></div>
    <p className="request-preview">{goal}</p>
    <div className="agent-stats">
      <span><strong>{record.rounds.length}</strong> {record.maxRounds ? t('/ {0}회', record.maxRounds) : t('회 · 완성될 때까지')}</span>
      <span data-testid="agent-usage">{record.usage.cached === undefined ? t('사용 토큰: 입력 {0} · 출력 {1}', count(record.usage.input), count(record.usage.output))
        : t('사용 토큰: 새 입력 {0} · 캐시에서 다시 읽음 {1} · 출력 {2}', count(record.usage.input - record.usage.cached), count(record.usage.cached), count(record.usage.output))}</span>
      {record.retries > 0 && <span>{t('자동 재시도 {0}회', record.retries)}</span>}
    </div>
    <progress aria-label={t('반복 횟수')} max={limit} value={record.rounds.length} />
    {status === 'running' && <p className="agent-phase" role="status"><span className="spinner" aria-hidden="true" />
      {phase === 'executing' && current ? t('{0}가 작업하고 있습니다.', workerNames[current.kind]) : t('{0}가 검토하고 다음 지시를 쓰고 있습니다.', directorNames[record.director])}</p>}
    {record.failure && <p className="error-message" role="alert">{t(failureMessages[record.failure])}</p>}
    {status === 'max_reached' && <p className="agent-note">{t('정한 횟수까지 실행했지만 완성 판정을 받지 못했습니다. 바뀐 파일을 확인해주세요.')}</p>}
    {status === 'cancelled' && <p className="cancellation-message">{t('작업을 중지했습니다. 중지 전에 수정된 파일은 그대로 남아 있습니다.')}</p>}
    {children}
    <details className="agent-config" data-testid="agent-config"><summary>{t('실행 조건 보기')}</summary>
      <p>{t('이렇게 되면 완성')}: {record.criteria}</p>
      <p>{t('작업 폴더')}: {record.projectName}</p>
      <p>{t('지시하는 곳')}: {directorNames[record.director]}, {choice(settings.directorModel, settings.directorEffort)}</p>
      {settings.workers.map((worker, index) => <p key={index}>{settings.workers.length > 1 ? t('작업하는 곳 {0}', index + 1) : t('작업하는 곳')}: {workerNames[worker.kind]}, {choice(worker.model, worker.effort)} · {t(permissionLabels[worker.kind][worker.permission] ?? '')}</p>)}
      <p>{t('끝내는 조건')}: {record.maxRounds ? t('{0}회 반복하면 멈춤', record.maxRounds) : t('완성되면 끝')} · {settings.minutes ? t('한 번 작업 {0}분', settings.minutes) : t('한 번 작업 시간 제한 없음')}</p>
      <p>{t('사용량 한도에 걸리면')}: {limitRetryLabel(settings.limitRetry)}</p>
      {record.allowedCommands.length > 0 && <p>{t('허용 명령')}: {record.allowedCommands.join(', ')}</p>}
    </details>
    <Questions items={questions(0)} />
    {record.rounds.map((round, index) => <div key={round.index}>
      <Round round={round} status={status} latest={index === record.rounds.length - 1} />
      <Questions items={questions(round.index)} />
    </div>)}
  </section>;
}
