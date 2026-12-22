export const AGENT_ROUNDS_DEFAULT = 5;
export const AGENT_ROUNDS_MAX = 10;
export const AGENT_TEXT = { goal: 8_000, criteria: 8_000, instruction: 8_000, reason: 2_000, report: 30_000, answer: 4_000 } as const;
export const AGENT_COMMANDS_MAX = 10;

export type DirectorKind = 'codex' | 'claude';
export const directorNames: Record<DirectorKind, string> = { codex: 'Codex CLI (ChatGPT 로그인)', claude: 'Claude Code (Claude 로그인)' };
export const efforts = ['low', 'medium', 'high', 'xhigh'] as const;
export const effortLabels: Record<Effort, string> = { low: '낮음 (토큰 절약)', medium: '보통', high: '높음', xhigh: '매우 높음' };
export type Effort = typeof efforts[number];
export interface ModelChoice { model: string; effort: Effort }
export const executorMinutes = [10, 20, 40, 60] as const;
/** An empty model means the CLI's own default. Codex names come from the catalog bundled with the verified CLI version. */
export interface AgentSettings { directorModel: string; directorEffort: Effort; executorModel: string; executorEffort: Effort; minutes: number }
export const claudeModels = ['haiku', 'sonnet', 'opus', 'fable'] as const;
export const codexModels = ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna',
  'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.5'] as const;
export const directorModels: Record<DirectorKind, readonly string[]> = { codex: codexModels, claude: claudeModels };
export const defaultSettings: Record<DirectorKind, AgentSettings> = {
  codex: { directorModel: '', directorEffort: 'low', executorModel: 'sonnet', executorEffort: 'low', minutes: 20 },
  claude: { directorModel: 'sonnet', directorEffort: 'low', executorModel: 'sonnet', executorEffort: 'low', minutes: 20 },
};
/** Rebuilds the permitted fields, or returns undefined. */
export function parseSettings(director: DirectorKind, value: unknown): AgentSettings | undefined {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 5) return undefined;
  const { directorModel, directorEffort, executorModel, executorEffort, minutes } = value as AgentSettings;
  return (directorModel === '' || directorModels[director].includes(directorModel)) && (executorModel === '' || (claudeModels as readonly string[]).includes(executorModel))
    && efforts.includes(directorEffort) && efforts.includes(executorEffort) && (executorMinutes as readonly number[]).includes(minutes)
    ? { directorModel, directorEffort, executorModel, executorEffort, minutes } : undefined;
}
export type AgentVerdict = 'continue' | 'done' | 'ask_user';
export interface AgentDecision { decision: AgentVerdict; reason: string; nextInstruction: string }
export type AgentStatus = 'running' | 'waiting_user' | 'completed' | 'max_reached' | 'cancelled' | 'failed';
export type AgentEndStatus = Exclude<AgentStatus, 'running' | 'waiting_user'>;
export type AgentFailure = 'director_error' | 'executor_error' | 'timeout' | 'usage_limit' | 'invalid_json' | 'repeated_failure'
  | 'model_unavailable' | 'login_required' | 'not_installed' | 'unsupported' | 'termination_failed';
export type AskSource = 'director' | 'denied' | 'risky';

export interface AgentRound {
  index: number; instruction: string; startedAt: string; completedAt?: string;
  report?: string; denials: string[]; review?: Pick<AgentDecision, 'decision' | 'reason'>;
}
/** `afterRound` 0 means the director asked before the first execution. */
export interface AgentQuestion { afterRound: number; source: AskSource; reason: string; answer?: string }
/** Tokens of every call in the run, both AIs together. Input includes cached input. */
export interface AgentUsage { input: number; output: number }
export interface AgentRecord {
  director: DirectorKind; settings: AgentSettings; usage: AgentUsage;
  /** Automatic second attempts after a temporary error. */
  retries: number; projectName: string; criteria: string; maxRounds: number; allowedCommands: string[];
  rounds: AgentRound[]; questions: AgentQuestion[]; failure?: AgentFailure;
}
export interface AgentRun extends AgentRecord {
  id: string; goal: string; status: AgentStatus; phase: 'directing' | 'executing' | 'idle';
  createdAt: string; completedAt?: string; historySave?: 'saving' | 'saved' | 'failed';
}

export const agentStatusLabels: Record<AgentStatus, string> = {
  running: '진행 중', waiting_user: '사용자 확인 필요', completed: '완료', max_reached: '최대 횟수 도달', cancelled: '중지됨', failed: '실패',
};
export const verdictLabels: Record<AgentVerdict, string> = { continue: '계속', done: '완료', ask_user: '사용자 확인' };
export const failureMessages: Record<AgentFailure, string> = {
  director_error: '지시 AI 실행 중 오류가 발생했습니다.',
  executor_error: 'Claude Code 실행 중 오류가 발생했습니다.',
  timeout: '제한 시간을 초과해 중단했습니다.',
  usage_limit: '구독 사용량 한도에 도달했습니다. API 과금으로 전환하지 않습니다.',
  invalid_json: 'AI 응답을 약속된 JSON 형식으로 해석하지 못했습니다.',
  repeated_failure: '같은 실패가 2회 연속 발생해 중단했습니다.',
  model_unavailable: '현재 계정 또는 CLI에서 선택한 모델을 사용할 수 없습니다. 다른 모델을 선택해주세요.',
  login_required: '구독 계정 로그인을 확인하지 못했습니다. 공식 CLI에서 로그인한 뒤 다시 시작해주세요.',
  not_installed: '지원하는 공식 CLI 설치를 찾거나 서명을 확인하지 못했습니다.',
  unsupported: '설치된 CLI 버전이 필요한 옵션을 지원하지 않습니다.',
  termination_failed: '실행 중인 CLI의 종료를 확인하지 못했습니다. 앱을 종료한 뒤 확인해주세요.',
};

export const decisionSchema = {
  type: 'object', additionalProperties: false, required: ['decision', 'reason', 'nextInstruction'],
  properties: {
    decision: { type: 'string', enum: ['continue', 'done', 'ask_user'] },
    reason: { type: 'string' },
    nextInstruction: { type: 'string', description: 'Required for continue. Empty string otherwise.' },
  },
} as const;

/** Exact shape only: no repair, no prose extraction. Undefined means "not a valid decision". */
export function parseDecision(value: unknown): AgentDecision | undefined {
  let data = value;
  if (typeof data === 'string') { try { data = JSON.parse(data); } catch { return undefined; } }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const { decision, reason, nextInstruction, ...rest } = data as Record<string, unknown>;
  if (Object.keys(rest).length || (decision !== 'continue' && decision !== 'done' && decision !== 'ask_user')
    || typeof reason !== 'string' || !reason.trim() || reason.length > AGENT_TEXT.reason
    || typeof nextInstruction !== 'string' || nextInstruction.length > AGENT_TEXT.instruction
    || (decision === 'continue' && !nextInstruction.trim())) return undefined;
  return { decision, reason: reason.trim().toWellFormed(), nextInstruction: nextInstruction.trim().toWellFormed() };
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
const prohibition = /않|말고|말\s*것|마세요|마십시오|마라|금지|없이|\bdo not\b|\bdon't\b|\bnever\b|\bwithout\b/i;

/** A conservative second line of defence. The CLI permission mode is the actual enforcement. */
export function needsApproval(instruction: string): boolean {
  return instruction.split(/\n|(?<=[.!?。])\s+/).some((sentence) => !prohibition.test(sentence) && risky.some((rule) => rule.test(sentence)));
}

/** Exact commands only: no wildcard, operator, quoting, redirection or substitution. */
export function validCommand(command: unknown): command is string {
  return typeof command === 'string' && command.length <= 120 && /^[A-Za-z0-9][A-Za-z0-9 ._:/=@+-]*$/.test(command)
    && command === command.trim() && !/\s{2}/.test(command) && !command.endsWith(':') && !needsApproval(command)
    && !/^(sudo|su|bash|sh|zsh|cmd|powershell|pwsh|eval|exec|mv|move|gh|aws|gcloud|az|vercel|netlify|firebase|stripe)(\.exe)?\b/i.test(command);
}
export const normalizeText = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim();
