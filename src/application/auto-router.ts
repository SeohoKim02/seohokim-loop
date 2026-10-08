import type { AIProvider } from '../providers/ai-provider.ts';
import type { ProviderRegistry } from '../providers/provider-registry.ts';
import type { PlannedStep } from '../domain/loop.ts';
import type { TaskPlan } from './task-planner.ts';

export type AutoRegistry = Pick<ProviderRegistry, 'list' | 'get'>;

// Stable registry order; configured means eligible, not a promise of network/auth success.
export function autoProviderPool(registry: AutoRegistry, allowTestMock = false): readonly AIProvider[] {
  const real: AIProvider[] = [];
  const mock: AIProvider[] = [];
  for (const summary of registry.list()) {
    if (!summary.configured) continue;
    try { (summary.type === 'mock' ? mock : real).push(registry.get(summary.id)); }
    catch { /* An unavailable runtime adapter cannot be assigned. */ }
  }
  const pool = real.length ? real : allowTestMock ? mock : [];
  if (!pool.length) throw new Error('먼저 사용할 AI를 연결해주세요.');
  return pool;
}

export function assignAutoProviders(plan: TaskPlan, pool: readonly AIProvider[]): readonly PlannedStep[] {
  if (!pool.length) throw new Error('작업을 맡을 AI를 배정하지 못했습니다.');
  const counts = new Map(pool.map((provider) => [provider.id, 0]));
  let previous: string | undefined;
  return plan.steps.map((step) => {
    const candidates = step.role === 'review' && pool.length > 1
      ? pool.filter((provider) => provider.id !== previous) : pool;
    // Least used within this plan; ties keep registry order. No vendor ranking.
    const selected = candidates.reduce((best, candidate) => counts.get(candidate.id)! < counts.get(best.id)! ? candidate : best);
    counts.set(selected.id, counts.get(selected.id)! + 1);
    previous = selected.id;
    return { ...step, providerId: selected.id };
  });
}
