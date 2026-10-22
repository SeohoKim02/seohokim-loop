import type { AIProvider } from '../providers/ai-provider.ts';
import type { ProviderRegistry } from '../providers/provider-registry.ts';
import type { PlannedStep } from '../domain/loop.ts';
import type { TaskPlan } from './task-planner.ts';

export type AutoRegistry = Pick<ProviderRegistry, 'list' | 'get'>;

// Today's AIProvider contract is text generation. Never substitute demo output.
export function selectAlternativeProvider(registry: AutoRegistry, excludedId: string): AIProvider | undefined {
  for (const summary of registry.list()) {
    if (summary.singleOnly || summary.id === excludedId || summary.type === 'mock' || !summary.configured) continue;
    try { return registry.get(summary.id); }
    catch { /* A stale/unavailable runtime entry is not an executable candidate. */ }
  }
  return undefined;
}

// Stable registry order; configured means eligible, not a promise of network/auth success.
export function autoProviderPool(registry: AutoRegistry, allowTestMock = false): readonly AIProvider[] {
  const real: AIProvider[] = [];
  const mock: AIProvider[] = [];
  for (const summary of registry.list()) {
    if (summary.singleOnly || !summary.configured) continue;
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
  const assigned: string[] = [];
  let previous: string | undefined;
  return plan.steps.map((step) => {
    const producer = step.dependsOn ? assigned[(step.dependsOn.at(-1) ?? 0) - 1] : previous;
    const candidates = step.role === 'review' && pool.length > 1
      ? pool.filter((provider) => provider.id !== producer) : pool;
    // Least used within this plan; ties keep registry order. No vendor ranking.
    const selected = candidates.reduce((best, candidate) => counts.get(candidate.id)! < counts.get(best.id)! ? candidate : best);
    counts.set(selected.id, counts.get(selected.id)! + 1);
    previous = selected.id;
    assigned.push(selected.id);
    return { ...step, providerId: selected.id };
  });
}
