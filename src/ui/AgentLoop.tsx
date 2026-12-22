import { useState } from 'react';
import type { FormEvent } from 'react';
import { AGENT_COMMANDS_MAX, AGENT_ROUNDS_MAX, AGENT_TEXT, claudeModels, directorModels, directorNames, effortLabels, efforts, executorMinutes, validCommand } from '../domain/agent-loop.ts';
import type { AgentSettings, DirectorKind } from '../domain/agent-loop.ts';
import type { ProjectWarning } from '../application/agent-ipc.ts';
import { AgentAccounts } from './AgentAccounts.tsx';
import { loadPreferences, savePreferences } from './agent-preferences.ts';
import { AgentProgress } from './AgentProgress.tsx';
import type { useAgentLoop } from './use-agent-loop.ts';

const warningText = (warning: ProjectWarning, count: number) => warning === 'not_git' ? 'git 저장소가 아닙니다. 에이전트가 바꾼 내용을 git으로 비교하거나 되돌릴 수 없습니다.'
  : warning === 'dirty' ? `커밋하지 않은 변경이 ${count}개 있습니다. 에이전트의 변경과 섞일 수 있습니다.` : 'git 상태를 확인하지 못했습니다.';
const lines = (value: string) => [...new Set(value.split('\n').map((line) => line.trim()).filter(Boolean))];
const commandError = (commands: string[]) => commands.length > AGENT_COMMANDS_MAX ? `명령은 최대 ${AGENT_COMMANDS_MAX}개입니다.`
  : commands.find((command) => !validCommand(command)) !== undefined
    ? `허용할 수 없는 명령입니다: ${commands.find((command) => !validCommand(command))}` : undefined;

const Efforts = () => efforts.map((effort) => <option key={effort} value={effort}>{effortLabels[effort]}</option>);
const Models = ({ names }: { names: readonly string[] }) => <><option value="">CLI 기본값</option>{names.map((name) => <option key={name}>{name}</option>)}</>;

export function AgentLoopPage({ accounts, loggingIn, checkAccounts, login, cancelLogin, run, project, busy, error, selectProject, start, answer, stop, retrySave }: ReturnType<typeof useAgentLoop>) {
  const [preferences, setPreferences] = useState(loadPreferences);
  const { director, maxRounds, commandText } = preferences; const settings = preferences.settings[director];
  const change = (update: Partial<typeof preferences>) => { const next = { ...preferences, ...update }; setPreferences(next); savePreferences(next); };
  const set = (update: Partial<AgentSettings>) => change({ settings: { ...preferences.settings, [director]: { ...settings, ...update } } });
  const [goal, setGoal] = useState('');
  const [criteria, setCriteria] = useState('');
  const [acceptedFor, setAcceptedFor] = useState<string>();
  const [reply, setReply] = useState('');
  const [extraCommands, setExtraCommands] = useState('');
  const active = run?.status === 'running' || run?.status === 'waiting_user';
  const disabled = busy || active;
  const commands = lines(commandText); const extra = lines(extraCommands);
  // Consent covers exactly the warnings shown; a changed state asks again.
  const warningKey = project?.warnings.length ? `${project.id}:${project.changedFiles}:${project.warnings.join()}` : undefined;
  const accepted = !!warningKey && acceptedFor === warningKey;
  const connected = !accounts || (accounts[director] === 'ready' && accounts.claude === 'ready');
  const ready = connected && !!project && !!goal.trim() && !!criteria.trim() && !commandError(commands) && (!warningKey || accepted);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || !ready) return;
    void start({ projectId: project.id, director, settings, goal, criteria, maxRounds, commands, acceptWarnings: accepted });
  }
  async function submitAnswer(event: FormEvent) {
    event.preventDefault();
    if (busy || !reply.trim() || commandError(extra)) return;
    if (await answer(reply, extra)) { setReply(''); setExtraCommands(''); }
  }

  return <section aria-labelledby="agent-title" data-testid="agent-page">
    <div className="intro"><p className="eyebrow">구독 AI 자동화</p><h1 id="agent-title">목표를 정하면, 끝날 때까지 이어갑니다.</h1>
      <p>지시 AI가 지시문을 쓰고 Claude Code가 실행합니다. 보고를 검토해 다음 지시로 이어갑니다. 지시마다 이전 내용을 요약하고 새 세션에서 시작합니다.</p></div>
    <AgentAccounts accounts={accounts} loggingIn={loggingIn} disabled={disabled} onCheck={checkAccounts} onLogin={login} onCancel={cancelLogin} />
    <form className="card request-card agent-form" onSubmit={submit}>
      <div className="agent-field"><span>프로젝트 폴더</span>
        <div className="execution-actions"><button className="secondary-button" type="button" disabled={disabled} onClick={() => void selectProject()}>폴더 선택</button>
          <span data-testid="agent-project">{project ? project.name : '선택한 폴더에서만 실행합니다.'}</span></div></div>
      {project && warningKey && <div className="agent-warning" role="alert" data-testid="agent-warning">
        {project.warnings.map((warning) => <p key={warning}>{warningText(warning, project.changedFiles)}</p>)}
        <label><input type="checkbox" checked={accepted} disabled={disabled} onChange={(event) => setAcceptedFor(event.target.checked ? warningKey : undefined)} /> 확인했으며 이대로 시작합니다.</label>
      </div>}
      <div className="agent-field"><label htmlFor="agent-goal">목표</label>
        <textarea id="agent-goal" rows={3} maxLength={AGENT_TEXT.goal} value={goal} disabled={disabled} onChange={(event) => setGoal(event.target.value)} /></div>
      <div className="agent-field"><label htmlFor="agent-criteria">완료 기준</label>
        <textarea id="agent-criteria" rows={3} maxLength={AGENT_TEXT.criteria} value={criteria} disabled={disabled} onChange={(event) => setCriteria(event.target.value)} /></div>
      <div className="provider-choice"><label htmlFor="agent-director">지시 AI</label>
        <select id="agent-director" value={director} disabled={disabled} onChange={(event) => change({ director: event.target.value as DirectorKind })}>
          {Object.entries(directorNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        <label htmlFor="agent-director-model">지시 모델</label>
        <select id="agent-director-model" value={settings.directorModel} disabled={disabled} onChange={(event) => set({ directorModel: event.target.value })}>
          <Models names={directorModels[director]} /></select>
        <label htmlFor="agent-director-effort">추론 강도</label>
        <select id="agent-director-effort" value={settings.directorEffort} disabled={disabled} onChange={(event) => set({ directorEffort: event.target.value as AgentSettings['directorEffort'] })}><Efforts /></select></div>
      <div className="provider-choice"><label htmlFor="agent-executor-model">실행 모델 (Claude Code)</label>
        <select id="agent-executor-model" value={settings.executorModel} disabled={disabled} onChange={(event) => set({ executorModel: event.target.value })}>
          <Models names={claudeModels} /></select>
        <label htmlFor="agent-executor-effort">추론 강도</label>
        <select id="agent-executor-effort" value={settings.executorEffort} disabled={disabled} onChange={(event) => set({ executorEffort: event.target.value as AgentSettings['executorEffort'] })}><Efforts /></select></div>
      <div className="provider-choice"><label htmlFor="agent-minutes">회차당 제한 시간</label>
        <select id="agent-minutes" value={settings.minutes} disabled={disabled} onChange={(event) => set({ minutes: Number(event.target.value) })}>
          {executorMinutes.map((minutes) => <option key={minutes} value={minutes}>{minutes}분</option>)}</select>
        <label htmlFor="agent-rounds">최대 반복 횟수</label>
        <select id="agent-rounds" value={maxRounds} disabled={disabled} onChange={(event) => change({ maxRounds: Number(event.target.value) })}>
          {Array.from({ length: AGENT_ROUNDS_MAX }, (_, index) => <option key={index} value={index + 1}>{index + 1}회</option>)}</select></div>
      <div className="agent-field"><label htmlFor="agent-commands">허용할 명령 (선택, 한 줄에 하나)</label>
        <textarea id="agent-commands" className="agent-commands" rows={2} placeholder="npm test" value={commandText} disabled={disabled} onChange={(event) => change({ commandText: event.target.value })} />
        <p className="agent-note">비워두면 파일 읽기와 수정만 합니다. 적은 명령은 글자 그대로만 허용합니다. 명령을 하나라도 허용하면 Claude Code가 자체적으로 안전하다고 보는 읽기 전용 명령(ls 등)도 실행할 수 있습니다. 에이전트가 수정한 스크립트를 허용한 명령이 실행할 수 있으니 주의하세요.</p>
        {commandError(commands) && <p className="step-error" role="alert">{commandError(commands)}</p>}</div>
      <div className="request-footer">
        <p>구독 사용량을 소비합니다. 추론 강도가 높을수록 더 많이 씁니다. 설정은 이 PC에 저장됩니다.<br />목표, 보고, 바뀐 파일 이름이 선택한 지시 AI에 전송됩니다.</p>
        <div className="execution-actions"><button className="primary-button" type="submit" disabled={disabled || !ready}>반복 시작</button>
          {active && <button className="stop-button" type="button" disabled={busy} onClick={() => void stop()}>작업 중지</button>}</div>
      </div>
      {error && <p className="error-message" role="alert">{error}</p>}
    </form>
    {run && <AgentProgress goal={run.goal} status={run.status} record={run} phase={run.phase} />}
    {run?.status === 'waiting_user' && <form className="card request-card agent-form" onSubmit={(event) => void submitAnswer(event)} data-testid="agent-answer">
      <div className="agent-field"><label htmlFor="agent-reply">답변</label>
        <textarea id="agent-reply" rows={3} maxLength={AGENT_TEXT.answer} value={reply} disabled={busy} onChange={(event) => setReply(event.target.value)} />
        <p className="agent-note">삭제·배포·push·결제·외부 전송은 답변으로 허락해도 앱이 실행하지 않습니다. 직접 처리한 뒤 결과를 적어주세요.</p></div>
      <div className="agent-field"><label htmlFor="agent-extra">추가로 허용할 명령 (선택, 한 줄에 하나)</label>
        <textarea id="agent-extra" className="agent-commands" rows={2} value={extraCommands} disabled={busy} onChange={(event) => setExtraCommands(event.target.value)} />
        {commandError(extra) && <p className="step-error" role="alert">{commandError(extra)}</p>}</div>
      <button className="primary-button" type="submit" disabled={busy || !reply.trim() || !!commandError(extra)}>답변하고 계속</button>
    </form>}
    {run?.historySave && <div className="history-save" data-testid="agent-history" data-phase={run.historySave}>
      <p className={run.historySave === 'failed' ? 'error-message' : 'history-save-notice'} role="status">
        {run.historySave === 'saving' ? '기록을 보관하는 중…' : run.historySave === 'saved' ? '기록에 보관되었습니다.' : '기록을 저장하지 못했습니다. 암호화 지원과 보관 한도를 확인한 뒤 다시 시도할 수 있습니다.'}</p>
      {run.historySave === 'failed' && <button className="secondary-button" type="button" disabled={busy} onClick={() => void retrySave()}>다시 저장</button>}
    </div>}
  </section>;
}
