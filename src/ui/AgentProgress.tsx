import { agentStatusLabels, directorNames, effortLabels, failureMessages, verdictLabels } from '../domain/agent-loop.ts';
import type { AgentQuestion, AgentRecord, AgentRound, AgentRun, AgentStatus } from '../domain/agent-loop.ts';

const badge: Record<AgentStatus, string> = { running: 'running', waiting_user: 'pending', completed: 'completed', max_reached: 'pending', cancelled: 'cancelled', failed: 'failed' };
const time = (iso: string) => new Date(iso).toLocaleTimeString('ko-KR', { hour12: false });

function Questions({ items }: { items: AgentQuestion[] }) {
  return items.map((item, index) => <div className="agent-block" key={index} data-testid="agent-question" data-source={item.source}>
    <h4>사용자 확인 요청</h4><p className="step-output">{item.reason}</p>
    {item.answer && <><h4>내 답변</h4><p className="step-output">{item.answer}</p></>}
  </div>);
}
function Round({ round, status, latest }: { round: AgentRound; status: AgentStatus; latest: boolean }) {
  const state = round.completedAt ? '보고 받음' : status === 'running' ? '실행 중' : status === 'cancelled' ? '중지됨' : '실패';
  return <details className="agent-round" open={latest} data-testid="agent-round" data-round={round.index}>
    <summary><strong>{round.index}회차</strong> · {state}{round.review && ` · 판정: ${verdictLabels[round.review.decision]}`} · {time(round.startedAt)}</summary>
    <h4>지시문</h4><p className="step-output">{round.instruction}</p>
    {round.report && <><h4>Claude Code 보고</h4><p className="step-output" data-testid="agent-report">{round.report}</p></>}
    {round.denials.length > 0 && <><h4>거절된 작업</h4><p className="step-error">{round.denials.join('\n')}</p></>}
    {round.review && <><h4>판정: {verdictLabels[round.review.decision]}</h4><p className="step-output" data-testid="agent-review">{round.review.reason}</p></>}
  </details>;
}

export function AgentProgress({ goal, status, record, phase }: { goal: string; status: AgentStatus; record: AgentRecord; phase?: AgentRun['phase'] }) {
  const questions = (round: number) => record.questions.filter((item) => item.afterRound === round);
  return <section className="card progress-card agent-progress" aria-label="에이전트 반복 진행" data-testid="agent-run" data-status={status}>
    <div className="section-heading"><h2>반복 진행</h2>
      <span className={`status status-${badge[status]}`} role="status">{agentStatusLabels[status]}</span></div>
    <p className="request-preview">{goal}</p>
    <p className="provider-name">완료 기준: {record.criteria}</p>
    <p className="provider-name">프로젝트 {record.projectName} · 지시 AI {directorNames[record.director]}, {record.settings.directorModel || 'CLI 기본 모델'}({effortLabels[record.settings.directorEffort].split(' ')[0]}) · 실행 AI Claude Code, {record.settings.executorModel || 'CLI 기본 모델'}({effortLabels[record.settings.executorEffort].split(' ')[0]}) · 허용 명령 {record.allowedCommands.join(', ') || '없음'}</p>
    <div className="progress-meta"><span>{record.rounds.length} / {record.maxRounds}회 실행</span>
      <span data-testid="agent-usage">사용 토큰: 입력 {record.usage.input.toLocaleString('ko-KR')} · 출력 {record.usage.output.toLocaleString('ko-KR')}</span>
      {record.retries > 0 && <span>일시적 오류로 자동 재시도 {record.retries}회</span>}
      {status === 'running' && <span>{phase === 'executing' ? 'Claude Code가 작업하고 있습니다.' : '지시 AI가 검토하고 있습니다.'}</span>}</div>
    <progress aria-label="반복 횟수" max={record.maxRounds} value={record.rounds.length} />
    <Questions items={questions(0)} />
    {record.rounds.map((round, index) => <div key={round.index}>
      <Round round={round} status={status} latest={index === record.rounds.length - 1} />
      <Questions items={questions(round.index)} />
    </div>)}
    {record.failure && <p className="error-message" role="alert">{failureMessages[record.failure]}</p>}
    {status === 'max_reached' && <p className="agent-note">최대 횟수까지 실행했지만 완료 판정을 받지 못했습니다. 바뀐 파일을 확인해주세요.</p>}
    {status === 'cancelled' && <p className="cancellation-message">작업을 중지했습니다. 중지 전에 수정된 파일은 그대로 남아 있습니다.</p>}
  </section>;
}
