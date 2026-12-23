import { AGENT_ROUNDS_DEFAULT, defaultSettings, parseSettings, validRounds } from '../domain/agent-loop.ts';
import type { AgentPlan } from './AgentSetup.tsx';

export interface AgentPreferences extends AgentPlan { commandText: string }
const KEY = 'seohokim-loop:agent-plan';

/** Choices only: never goals, reports, folders or credentials. Unknown or outdated values fall back to the defaults. */
export function readPreferences(stored: string | null): AgentPreferences {
  let value: Partial<AgentPreferences> = {};
  try { const parsed: unknown = JSON.parse(stored ?? '{}'); if (parsed && typeof parsed === 'object') value = parsed; } catch { /* defaults */ }
  const director = value.director === 'codex' ? 'codex' : 'claude';
  return { director, settings: parseSettings(director, value.settings) ?? defaultSettings(director),
    maxRounds: validRounds(value.maxRounds) ? value.maxRounds : AGENT_ROUNDS_DEFAULT,
    commandText: typeof value.commandText === 'string' && value.commandText.length <= 2_000 ? value.commandText : '' };
}
export function loadPreferences(): AgentPreferences {
  try { return readPreferences(localStorage.getItem(KEY)); } catch { return readPreferences(null); }
}
export function savePreferences(preferences: AgentPreferences): void {
  try { localStorage.setItem(KEY, JSON.stringify(preferences)); } catch { /* the current choice still applies */ }
}
