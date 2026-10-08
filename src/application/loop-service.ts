import { cancelLoop, createLoop, normalizeRequest } from '../domain/loop.ts';
import type { CollaborationConfiguration, Loop, LoopMode, LoopStep, PlannedStep } from '../domain/loop.ts';
import type { AIProvider } from '../providers/ai-provider.ts';
import type { ProviderRequest, ProviderResponse } from '../providers/ai-provider.ts';
import type { ProviderRegistry } from '../providers/provider-registry.ts';
import { ProviderError, toProviderFailure } from '../providers/provider-error.ts';
import { abortable, isCancellation, throwIfCancelled } from '../providers/cancellation.ts';
import { canRetryAutoTextStep, waitForAutoStepRetry } from './auto-step-retry.ts';
import type { RetryWait } from './auto-step-retry.ts';

export interface LoopPlanner {
  plan(userRequest: string): readonly PlannedStep[];
  readonly collaboration?: CollaborationConfiguration;
  buildRequest?(request: ProviderRequest, index: number): ProviderRequest;
  validateOutput?(output: string): void;
}

export type LoopObserver = (loop: Loop) => void;

interface AutoTextFallback {
  select(excludedId: string, signal?: AbortSignal): Promise<AIProvider | undefined>;
}

export class LoopService {
  private readonly planner: LoopPlanner;
  private readonly providers: AIProvider | Pick<ProviderRegistry, 'get'>;
  private active = false;
  private readonly autoTextRetry?: { wait?: RetryWait };
  private readonly autoTextFallback?: AutoTextFallback;

  constructor(planner: LoopPlanner, provider: AIProvider | Pick<ProviderRegistry, 'get'>,
    options: { autoTextRetry?: { wait?: RetryWait }; autoTextFallback?: AutoTextFallback } = {}) {
    this.planner = planner;
    this.providers = provider;
    // Explicitly enabled only by today's text-only Auto orchestration.
    // Future tools with side effects must not inherit this policy implicitly.
    this.autoTextRetry = options.autoTextRetry;
    this.autoTextFallback = options.autoTextFallback;
  }

  private provider(id?: string): AIProvider {
    if ('get' in this.providers) {
      if (!id) throw new Error('작업을 맡을 AI를 선택해주세요.');
      return this.providers.get(id);
    }
    if (id && id !== this.providers.id) throw new Error('대기 중인 유효한 Loop만 시작할 수 있습니다.');
    return this.providers;
  }

  create(userRequest: string, mode: LoopMode = this.planner.collaboration ? 'manual' : 'auto'): Loop {
    const request = normalizeRequest(userRequest);
    return createLoop(request, this.planner.plan(request), (id) => this.provider(id), { mode, collaboration: this.planner.collaboration });
  }

  async run(initial: Loop, onUpdate: LoopObserver = () => {}, options: { signal?: AbortSignal } = {}): Promise<Loop> {
    if (this.active) throw new Error('현재 작업이 끝난 뒤 새 Loop를 시작해주세요.');
    if (initial.status !== 'pending' || initial.steps.length === 0
      || initial.steps.some((step) => step.status !== 'pending')) {
      throw new Error('대기 중인 유효한 Loop만 시작할 수 있습니다.');
    }
    if (this.planner.collaboration) {
      const expected = this.planner.plan(initial.userRequest);
      const configuration = this.planner.collaboration;
      if (initial.collaboration?.strategy !== configuration.strategy
        || initial.collaboration.primaryProviderId !== configuration.primaryProviderId
        || initial.collaboration.reviewerProviderId !== configuration.reviewerProviderId
        || initial.steps.length !== expected.length || initial.steps.some((step, index) =>
          step.title !== expected[index]?.title || step.role !== expected[index]?.role
          || step.assignedProvider.id !== expected[index]?.providerId)) {
        throw new Error('대기 중인 유효한 Loop만 시작할 수 있습니다.');
      }
    } else if (initial.collaboration) throw new Error('대기 중인 유효한 Loop만 시작할 수 있습니다.');
    // Resolve all assignments before spending on the first step. Keep this run's adapters stable.
    const providers = initial.steps.map((step) => this.provider(step.assignedProvider.id));

    this.active = true;
    let loop: Loop = { ...initial, status: 'running', startedAt: initial.startedAt ?? new Date().toISOString() };
    const previousOutputs: string[] = [];
    let retryAvailable = !!this.autoTextRetry && initial.mode === 'auto' && !!initial.auto && !initial.collaboration;
    const automatic = initial.mode === 'auto' && !!initial.auto && !initial.collaboration;
    let fallbackAvailable = automatic && !!this.autoTextFallback;
    const updateStep = (id: string, changes: Partial<LoopStep>): void => {
      loop = { ...loop, steps: loop.steps.map((step) => step.id === id ? { ...step, ...changes } : step) };
    };
    const cancelled = (): Loop => { loop = cancelLoop(loop); onUpdate(loop); return loop; };

    try {
      onUpdate(loop);
      for (const [index, step] of initial.steps.entries()) {
        if (options.signal?.aborted) return cancelled();
        updateStep(step.id, { status: 'running', startedAt: new Date().toISOString() });
        onUpdate(loop);

        let output: string;
        try {
          throwIfCancelled(options.signal);
          let provider = providers[index]!;
          const previous = loop.steps[index - 1];
          // Adjust only a conflicting review after an actual assignment change.
          // Keep all other planned assignments and completed steps untouched.
          if (automatic && this.autoTextFallback && step.role === 'review' && previous?.originalProvider
            && previous.assignedProvider.id === provider.id) {
            const reviewer = await this.autoTextFallback.select(previous.assignedProvider.id, options.signal);
            throwIfCancelled(options.signal);
            if (reviewer && reviewer.id !== previous.assignedProvider.id) {
              provider = reviewer;
              updateStep(step.id, { originalProvider: step.assignedProvider,
                assignedProvider: { id: provider.id, displayName: provider.displayName } });
              onUpdate(loop);
              throwIfCancelled(options.signal);
            }
          }
          const request: ProviderRequest = {
            userRequest: loop.userRequest,
            stepTitle: step.title,
            previousOutputs: [...previousOutputs],
            isFinalStep: step.isFinal ?? index === initial.steps.length - 1,
          };
          const builtRequest = this.planner.buildRequest?.(request, index) ?? request;
          // Preserve the exact input across attempts, even with an injected adapter.
          const executionRequest = Object.freeze({ ...builtRequest, previousOutputs: Object.freeze([...builtRequest.previousOutputs]) });
          throwIfCancelled(options.signal);
          let response: ProviderResponse;
          try {
            try {
              response = await provider.execute(executionRequest, { signal: options.signal, executionId: loop.id });
            } catch (cause) {
              throwIfCancelled(options.signal);
              if (!retryAvailable || !canRetryAutoTextStep(cause)) throw cause;
              updateStep(step.id, { retryPending: true });
              onUpdate(loop);
              throwIfCancelled(options.signal);
              await abortable(() => (this.autoTextRetry?.wait ?? waitForAutoStepRetry)(options.signal), options.signal);
              throwIfCancelled(options.signal);
              retryAvailable = false;
              updateStep(step.id, { retryPending: false, retryCount: 1 });
              const pending = provider.execute(executionRequest, { signal: options.signal, executionId: loop.id });
              onUpdate(loop);
              response = await pending;
            }
          } catch (cause) {
            throwIfCancelled(options.signal);
            if (!fallbackAvailable || !canRetryAutoTextStep(cause)) throw cause;
            const alternative = await this.autoTextFallback!.select(provider.id, options.signal);
            throwIfCancelled(options.signal);
            if (!alternative || alternative.id === provider.id) throw new ProviderError('FALLBACK_UNAVAILABLE');
            fallbackAvailable = false;
            updateStep(step.id, { originalProvider: loop.steps[index]!.originalProvider ?? step.assignedProvider,
              assignedProvider: { id: alternative.id, displayName: alternative.displayName }, fallbackCount: 1 });
            // Deliberately outside the retry/fallback catches: exactly one alternative call.
            const pending = alternative.execute(executionRequest, { signal: options.signal, executionId: loop.id });
            onUpdate(loop);
            response = await pending;
          }
          throwIfCancelled(options.signal);
          output = response.output;
          this.planner.validateOutput?.(output);
          if (!output.trim()) throw new Error('AI가 비어 있는 결과를 반환했습니다.');
        } catch (cause: unknown) {
          if (isCancellation(cause, options.signal)) return cancelled();
          const error = initial.collaboration || initial.auto
            ? `${loop.steps[index]!.assignedProvider.displayName} ${step.title} 단계에서 작업을 완료하지 못했습니다. ${toProviderFailure(cause).message}`
            : cause instanceof Error ? cause.message : '작업 중 알 수 없는 오류가 발생했습니다.';
          const completedAt = new Date().toISOString();
          updateStep(step.id, { status: 'failed', completedAt, error, retryPending: false });
          loop = { ...loop, status: 'failed', completedAt, error };
          onUpdate(loop);
          return loop;
        }

        previousOutputs.push(output);
        updateStep(step.id, { status: 'completed', completedAt: new Date().toISOString(), output });
        onUpdate(loop);
      }

      if (options.signal?.aborted) return cancelled();

      loop = {
        ...loop,
        status: 'completed',
        completedAt: new Date().toISOString(),
        finalResult: initial.auto ? previousOutputs[initial.steps.findIndex((step) => step.isFinal)] : previousOutputs.at(-1),
      };
      onUpdate(loop);
      return loop;
    } finally {
      this.active = false;
    }
  }
}
