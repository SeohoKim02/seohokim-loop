export type LoopMode = 'auto' | 'manual';
export type LoopStatus = 'pending' | 'running' | 'completed' | 'failed';
export type StepStatus = LoopStatus;

export interface PlannedStep {
  title: string;
}

export interface LoopStep {
  readonly id: string;
  readonly title: string;
  readonly status: StepStatus;
  readonly assignedProvider: { readonly id: string; readonly displayName: string };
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
  provider: LoopStep['assignedProvider'],
): Loop {
  const request = normalizeRequest(userRequest);
  if (plan.length === 0 || plan.some((step) => !step.title.trim())) {
    throw new Error('실행할 작업 단계가 없습니다.');
  }

  return {
    id: crypto.randomUUID(),
    userRequest: request,
    mode: 'auto',
    status: 'pending',
    createdAt: new Date().toISOString(),
    steps: plan.map((step) => ({
      id: crypto.randomUUID(),
      title: step.title.trim(),
      status: 'pending',
      assignedProvider: { id: provider.id, displayName: provider.displayName },
      retryCount: 0,
    })),
  };
}
