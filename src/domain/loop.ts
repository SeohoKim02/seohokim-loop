export type LoopMode = 'auto' | 'manual';
export type LoopStatus = 'pending' | 'running' | 'completed' | 'failed';
export type StepStatus = LoopStatus;
export type CollaborationRole = 'primary' | 'reviewer';

export interface CollaborationConfiguration {
  readonly strategy: string;
  readonly primaryProviderId: string;
  readonly reviewerProviderId: string;
}

export interface PlannedStep {
  title: string;
  providerId?: string;
  role?: CollaborationRole;
}

export interface LoopStep {
  readonly id: string;
  readonly title: string;
  readonly status: StepStatus;
  readonly assignedProvider: { readonly id: string; readonly displayName: string };
  readonly role?: CollaborationRole;
  readonly startedAt?: string;
  readonly completedAt?: string;
  readonly output?: string;
  readonly error?: string;
  readonly retryCount: number;
}

export interface Loop {
  readonly id: string;
  readonly userRequest: string;
  readonly mode: LoopMode;
  readonly collaboration?: CollaborationConfiguration;
  readonly status: LoopStatus;
  readonly createdAt: string;
  readonly startedAt?: string;
  readonly completedAt?: string;
  readonly steps: readonly LoopStep[];
  readonly finalResult?: string;
  readonly error?: string;
}

export function normalizeRequest(userRequest: string): string {
  const trimmed = userRequest.trim();
  if (!trimmed) throw new Error('작업 내용을 입력해주세요.');
  return trimmed;
}

export function createLoop(
  userRequest: string,
  plan: readonly PlannedStep[],
  provider: LoopStep['assignedProvider'] | ((id?: string) => LoopStep['assignedProvider']),
  options: { mode?: LoopMode; collaboration?: CollaborationConfiguration } = {},
): Loop {
  const request = normalizeRequest(userRequest);
  if (plan.length === 0 || plan.some((step) => !step.title.trim())) {
    throw new Error('실행할 작업 단계가 없습니다.');
  }

  return {
    id: crypto.randomUUID(),
    userRequest: request,
    mode: options.mode ?? 'auto',
    ...(options.collaboration ? { collaboration: { ...options.collaboration } } : {}),
    status: 'pending',
    createdAt: new Date().toISOString(),
    steps: plan.map((step) => {
      const assigned = typeof provider === 'function' ? provider(step.providerId) : provider;
      return {
        id: crypto.randomUUID(),
        title: step.title.trim(),
        status: 'pending',
        assignedProvider: { id: assigned.id, displayName: assigned.displayName },
        ...(step.role ? { role: step.role } : {}),
        retryCount: 0,
      };
    }),
  };
}
