import { useState } from 'react';
import type { FormEvent } from 'react';
import { AGENT_COMMANDS_MAX, AGENT_TEXT, agentActive, directorNames, kindsUsed, validCommand } from '../domain/agent-loop.ts';
import type { ProjectWarning } from '../application/agent-ipc.ts';
import { AgentAccounts } from './AgentAccounts.tsx';
import { loadPreferences, savePreferences } from './agent-preferences.ts';
import { AgentProgress } from './AgentProgress.tsx';
import { AgentRemoval } from './AgentRemoval.tsx';
import { AgentSetup } from './AgentSetup.tsx';
import type { AgentPlan } from './AgentSetup.tsx';
import { language, locale, t } from './i18n.ts';
import type { useAgentLoop } from './use-agent-loop.ts';

const warningText = (warning: ProjectWarning, count: number) => warning === 'not_git' ? t('git 저장소가 아닙니다. 에이전트가 바꾼 내용을 git으로 비교하거나 되돌릴 수 없습니다.')
  : warning === 'dirty' ? t('커밋하지 않은 변경이 {0}개 있습니다. 에이전트의 변경과 섞일 수 있습니다.', count) : t('git 상태를 확인하지 못했습니다.');
const clock = (time: string) => new Date(time).toLocaleString(locale, { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
/** Which limit it is, when the CLI told. */
const limitTitle = (window?: string) => window === 'five_hour' ? t('5시간 사용량 한도에 도달했습니다.') : window?.startsWith('seven_day') ? t('주간 사용량 한도에 도달했습니다.') : t('사용량 한도에 도달했습니다.');
const lines = (value: string) => [...new Set(value.split('\n').map((line) => line.trim()).filter(Boolean))];
const commandError = (commands: string[]) => {
  const invalid = commands.find((command) => !validCommand(command));
  return commands.length > AGENT_COMMANDS_MAX ? t('명령은 최대 {0}개입니다.', AGENT_COMMANDS_MAX) : invalid !== undefined ? t('허용할 수 없는 명령입니다: {0}', invalid) : undefined;
};
const listsCommands = (plan: AgentPlan) => plan.settings.workers.some((worker) => worker.kind === 'claude' && worker.permission === 'commands');
const Step = ({ number, children }: { number: number; children: string }) => <h2 className="agent-step"><span aria-hidden="true">{number}</span>{children}</h2>;

export function AgentLoopPage({ accounts, loggingIn, checkAccounts, login, cancelLogin, run, project, hasFolder, runProjectId, busy, error, selectProject, clearProject, openFolder, start, answer, move, removeFiles, update, resume, stop, retrySave }: ReturnType<typeof useAgentLoop>) {
  const [preferences, setPreferences] = useState(loadPreferences);
  const { director, settings, maxRounds, commandText } = preferences;
  const change = (next: Partial<typeof preferences>) => { const merged = { ...preferences, ...next }; setPreferences(merged); savePreferences(merged); };
  const [goal, setGoal] = useState('');
  const [criteria, setCriteria] = useState('');
  const [acceptedFor, setAcceptedFor] = useState<string>();
  const [reply, setReply] = useState('');
  const [extraCommands, setExtraCommands] = useState('');
  // A run in progress has its own copy of the plan; it is edited separately and applied on request.
  const [draft, setDraft] = useState<{ runId: string; plan: AgentPlan; applied?: boolean }>();
  const active = agentActive(run?.status);
  const pending = run?.status === 'waiting_user' ? run.questions.findLast((item) => item.answer === undefined) : undefined;
  const commands = listsCommands(preferences) ? lines(commandText) : []; const extra = lines(extraCommands);
  // Consent covers exactly the warnings shown; a changed state asks again.
  const warningKey = project?.warnings.length ? `${project.id}:${project.changedFiles}:${project.warnings.join()}` : undefined;
  const accepted = !!warningKey && acceptedFor === warningKey;
  // Everything that must be settled before the request can be written.
  const todo = [
    ...(accounts ? kindsUsed(director, settings).filter((kind) => accounts[kind] !== 'ready').map((kind) => t(accounts[kind] === 'login_required' ? '{0} 로그인' : '{0} 연결', directorNames[kind])) : [t('구독 계정 확인')]),
    ...(warningKey && !accepted ? [t('폴더 경고에 체크')] : []), ...(commandError(commands) ? [t('허용할 명령 고치기')] : []),
  ];
  const configured = !todo.length;
  const ready = configured && !!goal.trim() && !!criteria.trim();
  const livePlan = run && draft?.runId === run.id ? draft.plan : run && { director: run.director, settings: run.settings, maxRounds: run.maxRounds };

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || active || !ready) return;
    void start({ projectId: project?.id ?? null, director, settings, language, goal, criteria, maxRounds, commands, acceptWarnings: accepted });
  }
  // A folder chosen while the run waits: the answer then also moves the work there.
  const nextFolder = run?.status === 'waiting_user' && project && project.id !== runProjectId ? project : undefined;
  async function continueInFolder() {
    if (busy || !nextFolder || (warningKey && !accepted)) return;
    if (await move(nextFolder.id, reply.trim(), accepted)) { setReply(''); setExtraCommands(''); }
  }
  async function submitAnswer(event: FormEvent) {
    event.preventDefault();
    if (nextFolder) return void continueInFolder();
    if (busy || !reply.trim() || commandError(extra)) return;
    if (await answer(reply, extra)) { setReply(''); setExtraCommands(''); }
  }
  async function apply() {
    if (!run || !livePlan) return;
    const applied = await update(livePlan);
    setDraft({ runId: run.id, plan: livePlan, applied });
  }

  const warning = project && warningKey && <div className="agent-warning" role="alert" data-testid="agent-warning">
    {project.warnings.map((kind) => <p key={kind}>{warningText(kind, project.changedFiles)}</p>)}
    <label><input type="checkbox" checked={accepted} disabled={busy} onChange={(event) => setAcceptedFor(event.target.checked ? warningKey : undefined)} /> {t('확인했으며 이대로 시작합니다.')}</label>
  </div>;
  return <section aria-labelledby="agent-title" data-testid="agent-page">
    <div className="intro"><h1 id="agent-title">{t('한 번 맡기면, 끝날 때까지 이어갑니다.')}</h1>
      <p>{t('지시하는 곳이 지시문을 쓰고, 작업하는 곳이 실행해 보고합니다. 보고를 검토해 다음 지시를 내리는 일을 자동으로 반복합니다.')}</p></div>
    <AgentAccounts accounts={accounts} loggingIn={loggingIn} disabled={busy || active} onCheck={() => void checkAccounts()} onLogin={(kind) => void login(kind)} onCancel={cancelLogin} />
    {!active && <form className="card request-card agent-form" onSubmit={submit} data-testid="agent-form">
      <Step number={1}>{t('누가 지시하고, 누가 작업할까요?')}</Step>
      <AgentSetup value={preferences} disabled={busy} accounts={accounts} onChange={change} />
      {listsCommands(preferences) && <div className="agent-field"><label htmlFor="agent-commands">{t('Claude Code에 허용할 명령 (한 줄에 하나)')}</label>
        <textarea id="agent-commands" className="agent-commands" rows={2} placeholder="npm test" value={commandText} disabled={busy} onChange={(event) => change({ commandText: event.target.value })} />
        <p className="agent-note">{t('적은 명령만 글자 그대로 실행합니다. 허용한 명령은 에이전트가 고친 스크립트도 실행할 수 있습니다.')}</p>
        {commandError(commands) && <p className="step-error" role="alert">{commandError(commands)}</p>}</div>}

      <Step number={2}>{t('작업할 폴더가 있나요? (선택)')}</Step>
      <div className="agent-project"><button className="secondary-button" type="button" disabled={busy} onClick={() => void selectProject()}>{t('폴더 선택')}</button>
        <span data-testid="agent-project">{project ? project.name : t('고르지 않아도 됩니다. 파일이 필요하면 문서 폴더의 SeohoKim Loop 안에 새 폴더를 만들어 작업합니다.')}</span>
        {project && <button className="secondary-button" type="button" disabled={busy} onClick={() => void clearProject()}>{t('폴더 없이 하기')}</button>}</div>
      {project && <p className="agent-note">{t('작업하는 곳은 이 폴더 안에서만 실행합니다.')}</p>}
      {warning}

      <Step number={3}>{t('{0}에게 맡길 일을 적으세요', directorNames[director])}</Step>
      {!configured && <p className="agent-todo" role="status" data-testid="agent-todo">{t('먼저 마쳐야 할 설정')}: {todo.join(' · ')}</p>}
      <fieldset className="agent-request" disabled={busy || !configured}>
        <div className="agent-field"><label htmlFor="agent-goal">{t('맡길 일')}</label>
          <textarea id="agent-goal" rows={3} maxLength={AGENT_TEXT.goal} placeholder={t('예: 로그인 화면의 오류 안내를 더 알기 쉽게 고치기')} value={goal} onChange={(event) => setGoal(event.target.value)} /></div>
        <div className="agent-field"><label htmlFor="agent-criteria">{t('이렇게 되면 완성')}</label>
          <textarea id="agent-criteria" rows={2} maxLength={AGENT_TEXT.criteria} placeholder={t('예: npm test가 통과하고 안내 문구가 바뀌어 있다')} value={criteria} onChange={(event) => setCriteria(event.target.value)} /></div>
      </fieldset>
      <div className="request-footer">
        <p>{t('구독 사용량을 씁니다. 맡긴 일, 보고, 고른 폴더의 파일 이름과 크기가 지시하는 곳에 전송됩니다.')}</p>
        <button className="primary-button" type="submit" disabled={busy || !ready}>{t('시작')}</button>
      </div>
      {error && <p className="error-message" role="alert">{t(error)}</p>}
    </form>}

    {run && <AgentProgress goal={run.goal} status={run.status} record={run} phase={run.phase}>
      {active && <div className="agent-live" data-testid="agent-live">
        {run.status === 'waiting_limit' && <div className="agent-limit" role="status" data-testid="agent-limit">
          <p><strong>{limitTitle(run.limitWindow)}</strong> {run.resumeAt && (run.resetAt
            ? t('{0}에 초기화됩니다. 1분 뒤인 {1}에 자동으로 이어서 진행합니다.', clock(run.resetAt), clock(run.resumeAt))
            : t('초기화 시각을 알 수 없어 {0}에 다시 시도합니다.', clock(run.resumeAt)))}</p>
          <p className="agent-note">{t('앱과 PC를 켜 두면 초기화된 뒤 이어서 작업합니다. 아래에서 다른 계정이나 모델로 바꾸면 바로 이어갑니다.')}</p>
          <button className="secondary-button" type="button" disabled={busy} onClick={() => void resume()}>{t('지금 다시 시도')}</button>
        </div>}
            {run.status === 'waiting_user' && <form className="agent-ask" onSubmit={(event) => void submitAnswer(event)} data-testid="agent-answer">
              <p><strong>{t('확인이 필요합니다.')}</strong> {t('답변하면 이어서 진행합니다.')}</p>
              {pending && <p className="step-output" data-testid="agent-pending">{run.removal ? pending.reason.split('\n- ')[0] : pending.reason}</p>}
              {run.removal && <AgentRemoval key={run.questions.length} items={run.removal} disabled={busy} onRemove={(paths) => void removeFiles(paths)} />}
              <div><div className="agent-project"><button className="secondary-button" type="button" disabled={busy} onClick={() => void selectProject()}>{t(runProjectId ? '다른 폴더로 바꾸기' : '내 폴더 지정')}</button>
                <span data-testid="agent-next-folder">{nextFolder ? nextFolder.name : runProjectId ? run.projectName : t('내 파일을 다루는 일이면 그 파일이 있는 폴더를 지정하세요. 지금은 새로 만든 빈 폴더만 볼 수 있습니다.')}</span></div>
                {nextFolder && warning}</div>
          <div className="agent-field"><label htmlFor="agent-reply">{t('답변')}</label>
            <textarea id="agent-reply" rows={3} maxLength={AGENT_TEXT.answer} value={reply} disabled={busy} onChange={(event) => setReply(event.target.value)} />
            <p className="agent-note">{t('배포·push·결제·외부 전송은 답변으로 허락해도 앱이 실행하지 않습니다. 직접 처리한 뒤 결과를 적어주세요. 삭제는 목록에서 고른 것만 휴지통으로 옮깁니다.')}</p></div>
          {listsCommands({ director: run.director, settings: run.settings, maxRounds: run.maxRounds }) && <div className="agent-field"><label htmlFor="agent-extra">{t('추가로 허용할 명령 (선택, 한 줄에 하나)')}</label>
            <textarea id="agent-extra" className="agent-commands" rows={2} value={extraCommands} disabled={busy} onChange={(event) => setExtraCommands(event.target.value)} />
            {commandError(extra) && <p className="step-error" role="alert">{commandError(extra)}</p>}</div>}
          <button className="primary-button" type="submit" disabled={busy || (nextFolder ? !!warningKey && !accepted : !reply.trim() || !!commandError(extra))}>{nextFolder ? t('이 폴더에서 계속') : t('답변하고 계속')}</button>
            </form>}
        <div className="execution-actions"><button className="stop-button" type="button" disabled={busy} onClick={() => void stop()}>{t('작업 중지')}</button></div>
        {livePlan && <details className="agent-settings" data-testid="agent-live-settings">
          <summary><strong>{t('실행 중 설정 바꾸기')}</strong><span>{t('모델, 지시·작업하는 곳, 권한, 끝내는 조건')}</span></summary>
          <AgentSetup value={livePlan} disabled={busy} accounts={accounts} onChange={(plan) => setDraft({ runId: run.id, plan })} />
          <div className="request-footer"><p role="status">{draft?.runId === run.id && draft.applied ? t('적용했습니다. 다음 단계부터 바뀐 설정으로 진행합니다.') : t('진행 중인 단계는 그대로 끝나고, 다음 단계부터 적용됩니다.')}</p>
            <button className="primary-button" type="button" data-testid="agent-apply" disabled={busy || draft?.runId !== run.id || draft.applied} onClick={() => void apply()}>{t('적용')}</button></div>
        </details>}
        {error && <p className="error-message" role="alert">{t(error)}</p>}
      </div>}
      {hasFolder && <div className="agent-project agent-folder"><button className="secondary-button" type="button" disabled={busy} onClick={() => void openFolder()}>{t('작업 폴더 열기')}</button><span>{run.projectName}</span></div>}
    </AgentProgress>}
    {run?.historySave && <div className="history-save" data-testid="agent-history" data-phase={run.historySave}>
      <p className={run.historySave === 'failed' ? 'error-message' : 'history-save-notice'} role="status">
        {run.historySave === 'saving' ? t('기록을 보관하는 중…') : run.historySave === 'saved' ? t('기록에 보관되었습니다.') : t('기록을 저장하지 못했습니다. 암호화 지원과 보관 한도를 확인한 뒤 다시 시도할 수 있습니다.')}</p>
      {run.historySave === 'failed' && <button className="secondary-button" type="button" disabled={busy} onClick={() => void retrySave()}>{t('다시 저장')}</button>}
    </div>}
  </section>;
}
