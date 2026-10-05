import { createLoop, normalizeRequest } from '../domain/loop.ts';
import type { Loop, LoopStep, PlannedStep } from '../domain/loop.ts';
import type { AIProvider } from '../providers/ai-provider.ts';

export interface LoopPlanner {
  plan(userRequest: string): readonly PlannedStep[];
}

export type LoopObserver = (loop: Loop) => void;

export class LoopService {
  private readonly planner: LoopPlanner;
  private readonly provider: AIProvider;
  private active = false;

  constructor(planner: LoopPlanner, provider: AIProvider) {
    this.planner = planner;
    this.provider = provider;
  }

  create(userRequest: string): Loop {
    const request = normalizeRequest(userRequest);
    return createLoop(request, this.planner.plan(request), this.provider);
  }

  async run(initial: Loop, onUpdate: LoopObserver = () => {}): Promise<Loop> {
    if (this.active) throw new Error('현재 작업이 끝난 뒤 새 Loop를 시작해주세요.');
    if (initial.status !== 'pending' || initial.steps.length === 0
      || initial.steps.some((step) => step.status !== 'pending'
        || step.assignedProvider.id !== this.provider.id)) {
      throw new Error('대기 중인 유효한 Loop만 시작할 수 있습니다.');
    }

    this.active = true;
    let loop: Loop = { ...initial, status: 'running', startedAt: new Date().toISOString() };
    const previousOutputs: string[] = [];
    const updateStep = (id: string, changes: Partial<LoopStep>): void => {
      loop = { ...loop, steps: loop.steps.map((step) => step.id === id ? { ...step, ...changes } : step) };
    };

    try {
      onUpdate(loop);
      for (const [index, step] of initial.steps.entries()) {
        updateStep(step.id, { status: 'running', startedAt: new Date().toISOString() });
        onUpdate(loop);

        let output: string;
        try {
          const response = await this.provider.execute({
            userRequest: loop.userRequest,
            stepTitle: step.title,
            previousOutputs: [...previousOutputs],
            isFinalStep: index === initial.steps.length - 1,
          });
          output = response.output;
          if (!output.trim()) throw new Error('AI가 비어 있는 결과를 반환했습니다.');
        } catch (cause: unknown) {
          const error = cause instanceof Error ? cause.message : '작업 중 알 수 없는 오류가 발생했습니다.';
          const completedAt = new Date().toISOString();
          updateStep(step.id, { status: 'failed', completedAt, error });
          loop = { ...loop, status: 'failed', completedAt, error };
          onUpdate(loop);
          return loop;
        }

        previousOutputs.push(output);
        updateStep(step.id, { status: 'completed', completedAt: new Date().toISOString(), output });
        onUpdate(loop);
      }

      loop = {
        ...loop,
        status: 'completed',
        completedAt: new Date().toISOString(),
        finalResult: previousOutputs.at(-1),
      };
      onUpdate(loop);
      return loop;
    } finally {
      this.active = false;
    }
  }
}
