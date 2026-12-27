export const AGENT_ROUNDS_DEFAULT = 5;
/** Highest round limit. `maxRounds` 0 means "until done" and stops here at the latest. */
export const AGENT_ROUNDS_MAX = 30;
export const AGENT_WORKERS_MAX = 3;
export const AGENT_TEXT = { goal: 8_000, criteria: 8_000, instruction: 8_000, reason: 2_000, report: 30_000, answer: 4_000 } as const;
export const AGENT_COMMANDS_MAX = 10;

/** A subscription and its official CLI: Claude through Claude Code, ChatGPT through Codex. */
export type AiKind = 'codex' | 'claude';
export type DirectorKind = AiKind;
/** Language of the screen and of everything the AIs write in a run. */
export type Language = 'ko' | 'en';
/** The same two CLIs under the names people know: the chat model directs, the coding agent works. */
export const directorNames: Record<AiKind, string> = { claude: 'Claude', codex: 'ChatGPT' };
export const workerNames: Record<AiKind, string> = { claude: 'Claude Code', codex: 'Codex' };
export const efforts = ['low', 'medium', 'high', 'xhigh'] as const;
export const effortLabels: Record<Effort, string> = { low: '낮음 (토큰 절약)', medium: '보통', high: '높음', xhigh: '매우 높음' };
export type Effort = typeof efforts[number];
export interface ModelChoice { model: string; effort: Effort }
/** Time limit of one task. 0: no limit, the task runs until it reports or the user stops it. */
export const executorMinutes = [10, 20, 40, 60, 0] as const;
/** For the CLI runner: `Infinity` sets no timer. */
export const taskTimeoutMs = (minutes: number): number => minutes > 0 ? minutes * 60_000 : Infinity;
/** read: look only. edit: change files. commands: also run the commands the user listed (Claude Code only). */
export type Permission = 'read' | 'edit' | 'commands';
/** Codex has no command list: it runs commands inside its own sandbox, so "edit" there includes sandboxed commands. */
export const permissionLabels: Record<AiKind, Partial<Record<Permission, string>>> = {
  claude: { read: '읽기만', edit: '파일 수정', commands: '파일 수정 + 허용한 명령' },
  codex: { read: '읽기만', edit: '폴더 안 수정과 명령 (네트워크 차단)' },
};
export interface Worker { kind: AiKind; model: string; effort: Effort; permission: Permission }
/**
 * What a run does at a usage limit.
 * A reset time the CLI reports is never the user's choice: the run resumes one minute after it.
 * The choice is for a limit without a reported reset time: try again every that many minutes, or -1 to stop without waiting.
 */
export const limitRetries = [5, 10, 30, 60, -1] as const;
export const LIMIT_RETRY_DEFAULT = 10;
/** An empty model means the CLI's own default. Codex names come from the catalog bundled with the verified CLI version. */
export interface AgentSettings { directorModel: string; directorEffort: Effort; workers: Worker[]; minutes: number; limitRetry: number }
export const claudeModels = ['haiku', 'sonnet', 'opus', 'fable'] as const;
export const codexModels = ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna',
  'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.5'] as const;
export const models: Record<AiKind, readonly string[]> = { codex: codexModels, claude: claudeModels };
export const defaultModel: Record<AiKind, string> = { codex: '', claude: 'sonnet' };
export const defaultWorker = (kind: AiKind = 'claude'): Worker => ({ kind, model: defaultModel[kind], effort: 'low', permission: 'edit' });
export const defaultSettings = (director: AiKind): AgentSettings => ({ directorModel: defaultModel[director], directorEffort: 'low', workers: [defaultWorker()], minutes: 20, limitRetry: LIMIT_RETRY_DEFAULT });
const kinds: readonly unknown[] = ['codex', 'claude'];
function parseWorker(value: unknown): Worker | undefined {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 4) return undefined;
  const { kind, model, effort, permission } = value as Worker;
  return kinds.includes(kind) && (model === '' || models[kind].includes(model)) && efforts.includes(effort) && Object.hasOwn(permissionLabels[kind], permission)
    ? { kind, model, effort, permission } : undefined;
}
/** Rebuilds the permitted fields, or returns undefined. Settings stored before `limitRetry` existed get the default. */
export function parseSettings(director: AiKind, value: unknown): AgentSettings | undefined {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== (Object.hasOwn(value, 'limitRetry') ? 5 : 4)) return undefined;
  const { directorModel, directorEffort, workers, minutes, limitRetry = LIMIT_RETRY_DEFAULT } = value as AgentSettings;
  if (!(limitRetries as readonly unknown[]).includes(limitRetry)) return undefined;
  if (!Array.isArray(workers) || workers.length < 1 || workers.length > AGENT_WORKERS_MAX) return undefined;
  const parsed = workers.map(parseWorker);
  return (directorModel === '' || models[director].includes(directorModel)) && efforts.includes(directorEffort)
    && (executorMinutes as readonly number[]).includes(minutes) && parsed.every((worker) => worker)
    ? { directorModel, directorEffort, workers: parsed as Worker[], minutes, limitRetry } : undefined;
}
/** The subscriptions a run needs to be signed in to. */
export const kindsUsed = (director: AiKind, settings: AgentSettings): AiKind[] => [...new Set([director, ...settings.workers.map((worker) => worker.kind)])];
/** 0 means "until done". */
export const validRounds = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= AGENT_ROUNDS_MAX;
export const roundLimit = (maxRounds: number) => maxRounds || AGENT_ROUNDS_MAX;
/** remove: the director proposes files to remove. Only the user can pick them, and only the app moves them, to the recycle bin. */
export type AgentVerdict = 'continue' | 'done' | 'ask_user' | 'remove';
export const REMOVAL_MAX = 60;
/** `unsaved`: holds git work that exists nowhere else, or could not be checked completely. `partial`: bigger than measured. */
export interface RemovalItem { path: string; directory: boolean; bytes: number; partial: boolean; unsaved: boolean }
/** `worker` is the 1-based number of the worker that receives nextInstruction. */
export interface AgentDecision { decision: AgentVerdict; reason: string; nextInstruction: string; worker: number; paths: string[] }
/** waiting_limit: a usage limit was reached; the run continues by itself after the reset. */
export type AgentStatus = 'running' | 'waiting_user' | 'waiting_limit' | 'completed' | 'max_reached' | 'cancelled' | 'failed';
export type AgentEndStatus = Exclude<AgentStatus, 'running' | 'waiting_user' | 'waiting_limit'>;
export const agentActive = (status?: AgentStatus) => status === 'running' || status === 'waiting_user' || status === 'waiting_limit';
export type AgentFailure = 'director_error' | 'executor_error' | 'timeout' | 'usage_limit' | 'invalid_json' | 'repeated_failure'
  | 'model_unavailable' | 'login_required' | 'not_installed' | 'unsupported' | 'termination_failed';
export type AskSource = 'director' | 'denied' | 'risky' | 'removal';

export interface AgentRound {
  index: number; instruction: string; startedAt: string; completedAt?: string;
  /** Who did it: settings can change during a run. */
  worker: number; kind: AiKind; model: string;
  report?: string; denials: string[]; review?: Pick<AgentDecision, 'decision' | 'reason'>;
}
/** `afterRound` 0 means the director asked before the first execution. */
export interface AgentQuestion { afterRound: number; source: AskSource; reason: string; answer?: string }
/** Tokens of every call in the run, both AIs together. Input includes cached input; `cached` is that part, missing in older records. */
export interface AgentUsage { input: number; output: number; cached?: number }
export interface AgentRecord {
  director: DirectorKind; settings: AgentSettings; language: Language; usage: AgentUsage;
  /** Automatic second attempts after a temporary error. */
  retries: number; projectName: string; criteria: string;
  /** 0 means until done. */
  maxRounds: number; allowedCommands: string[];
  rounds: AgentRound[]; questions: AgentQuestion[]; failure?: AgentFailure;
}
export interface AgentRun extends AgentRecord {
  id: string; goal: string; status: AgentStatus; phase: 'directing' | 'executing' | 'idle';
  createdAt: string; completedAt?: string; historySave?: 'saving' | 'saved' | 'failed';
  /** While waiting_limit: when the next automatic attempt is made. */
  resumeAt?: string;
  /** While waiting_limit, when the CLI told: when the limit resets, and which one it is (`five_hour`, `seven_day`, ...). */
  resetAt?: string;
  limitWindow?: string;
  /** While waiting_user: what the director proposes to remove, as checked and measured by the app. */
  removal?: RemovalItem[];
}

export const agentStatusLabels: Record<AgentStatus, string> = {
  running: '진행 중', waiting_user: '사용자 확인 필요', waiting_limit: '사용량 초기화 대기', completed: '완료', max_reached: '최대 횟수 도달', cancelled: '중지됨', failed: '실패',
};
export const verdictLabels: Record<AgentVerdict, string> = { continue: '계속', done: '완료', ask_user: '사용자 확인', remove: '정리할 항목 확인' };
export const failureMessages: Record<AgentFailure, string> = {
  director_error: '지시 AI 실행 중 오류가 발생했습니다.',
  executor_error: '작업 AI 실행 중 오류가 발생했습니다.',
  timeout: '제한 시간을 초과해 중단했습니다.',
  usage_limit: '구독 사용량 한도 때문에 중단했습니다. API 과금으로 전환하지 않습니다.',
  invalid_json: 'AI 응답을 약속된 JSON 형식으로 해석하지 못했습니다.',
  repeated_failure: '같은 실패가 2회 연속 발생해 중단했습니다.',
  model_unavailable: '현재 계정 또는 CLI에서 선택한 모델을 사용할 수 없습니다. 다른 모델을 선택해주세요.',
  login_required: '구독 계정 로그인을 확인하지 못했습니다. 공식 CLI에서 로그인한 뒤 다시 시작해주세요.',
  not_installed: '지원하는 공식 CLI 설치를 찾거나 서명을 확인하지 못했습니다.',
  unsupported: '설치된 CLI 버전이 필요한 옵션을 지원하지 않습니다.',
  termination_failed: '실행 중인 CLI의 종료를 확인하지 못했습니다. 앱을 종료한 뒤 확인해주세요.',
};

/** With one worker the answer has no `worker` field, and without a folder of the user no `paths`, so nothing is spent on them. */
export const decisionSchema = (workers = 1, removable = false) => ({
  type: 'object', additionalProperties: false, required: ['decision', 'reason', 'nextInstruction', ...(workers > 1 ? ['worker'] : []), ...(removable ? ['paths'] : [])],
  properties: {
    decision: { type: 'string', enum: ['continue', 'done', 'ask_user', ...(removable ? ['remove'] : [])] },
    reason: { type: 'string' },
    nextInstruction: { type: 'string', description: 'Required for continue. Empty string otherwise.' },
    ...(workers > 1 ? { worker: { type: 'integer', enum: Array.from({ length: workers }, (_, index) => index + 1), description: 'Worker for nextInstruction.' } } : {}),
    ...(removable ? { paths: { type: 'array', items: { type: 'string' }, description: `Required for remove: at most ${REMOVAL_MAX} paths relative to the project folder. Empty otherwise.` } } : {}),
  },
}) as const;

/** Exact shape only: no repair, no prose extraction. Undefined means "not a valid decision". */
export function parseDecision(value: unknown, workers = 1, removable = false): AgentDecision | undefined {
  let data = value;
  if (typeof data === 'string') { try { data = JSON.parse(data); } catch { return undefined; } }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const { decision, reason, nextInstruction, worker = 1, paths = [], ...rest } = data as Record<string, unknown>;
  if (Object.keys(rest).length || (decision !== 'continue' && decision !== 'done' && decision !== 'ask_user' && decision !== 'remove')
    || typeof reason !== 'string' || !reason.trim() || reason.length > AGENT_TEXT.reason
    || typeof nextInstruction !== 'string' || nextInstruction.length > AGENT_TEXT.instruction
    || (workers > 1) !== Object.hasOwn(data, 'worker') || !Number.isInteger(worker) || (worker as number) < 1 || (worker as number) > workers
    || (!removable && Object.hasOwn(data, 'paths')) || !Array.isArray(paths) || paths.length > 1_000 || !paths.every((item) => typeof item === 'string')
    || (decision === 'remove') !== paths.length > 0 || (decision === 'continue' && !nextInstruction.trim())) return undefined;
  return { decision, reason: reason.trim().toWellFormed(), nextInstruction: nextInstruction.trim().toWellFormed(), worker: worker as number, paths: paths as string[] };
}

const risky = [
  /\bgit\s+push\b|force[- ]push|푸시/i,
  /\b(npm|pnpm|yarn|cargo|docker|gh)\s+(publish|push|release)\b|\bdeploy|배포/i,
  /(^|[\s`'"])(rm|rmdir|rd|del|erase|unlink)\s+[-/\w.*]|Remove-Item|git\s+(clean|reset\s+--hard)|\bDROP\s+(TABLE|DATABASE)\b/i,
  /(파일|폴더|디렉터리|디렉토리|브랜치|데이터베이스|테이블|저장소)[^\n]{0,20}(삭제|제거|지우|지워)/,
  /\b(delete|remove)\b[^\n]{0,40}\b(files?|folders?|director(y|ies)|branch(es)?|databases?|tables?)\b/i,
  /결제\s*(를|을)?\s*(진행|실행|승인|완료|하세요|해)|구매하|\b(purchase|buy|make a payment)\b/i,
  /\b(curl|wget|scp|rsync|ssh|Invoke-WebRequest)\b|외부[^\n]{0,20}(전송|업로드|보내)|(이메일|메일|메시지)[^\n]{0,10}(발송|전송|보내)|\bupload\b|\bsend\b[^\n]{0,20}\b(e-?mail|message)\b/i,
];
/** Naming candidates is not removing them. Only these words are ignored; any other request in the sentence still counts. */
const candidates = /(삭제|제거|정리)\s*(후보|가능\s*여부|판단\s*근거)|\b(deletion|removal) candidates?\b/gi;
const prohibition = /않|말고|말\s*것|마세요|마십시오|마라|금지|없이|\bdo not\b|\bdon't\b|\bnever\b|\bwithout\b/i;

/** A conservative second line of defence. The CLI permission mode is the actual enforcement. */
export function needsApproval(instruction: string): boolean {
  return instruction.split(/\n|(?<=[.!?。])\s+/).some((sentence) => !prohibition.test(sentence) && risky.some((rule) => rule.test(sentence.replace(candidates, ''))));
}

/** Exact commands only: no wildcard, operator, quoting, redirection or substitution. */
export function validCommand(command: unknown): command is string {
  return typeof command === 'string' && command.length <= 120 && /^[A-Za-z0-9][A-Za-z0-9 ._:/=@+-]*$/.test(command)
    && command === command.trim() && !/\s{2}/.test(command) && !command.endsWith(':') && !needsApproval(command)
    && !/^(sudo|su|bash|sh|zsh|cmd|powershell|pwsh|eval|exec|mv|move|gh|aws|gcloud|az|vercel|netlify|firebase|stripe)(\.exe)?\b/i.test(command);
}
export const normalizeText = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim();
