import { AGENT_ROUNDS_DEFAULT, AGENT_ROUNDS_MAX, defaultSettings, parseSettings } from '../domain/agent-loop.ts';
import type { AgentSettings, DirectorKind } from '../domain/agent-loop.ts';

export interface AgentPreferences { director: DirectorKind; settings: Record<DirectorKind, AgentSettings>; maxRounds: number; commandText: string }
const KEY = 'seohokim-loop:agent-preferences';

/** Choices only: never goals, reports, folders or credentials. Unknown or outdated values fall back to the defaults. */
export function readPreferences(stored: string | null): AgentPreferences {
  let value: Partial<AgentPreferences> = {};
  try { const parsed: unknown = JSON.parse(stored ?? '{}'); if (parsed && typeof parsed === 'object') value = parsed; } catch { /* defaults */ }
  return { director: value.director === 'claude' ? 'claude' : 'codex',
    settings: { codex: parseSettings('codex', value.settings?.codex) ?? defaultSettings.codex, claude: parseSettings('claude', value.settings?.claude) ?? defaultSettings.claude },
    maxRounds: Number.isInteger(value.maxRounds) && value.maxRounds! >= 1 && value.maxRounds! <= AGENT_ROUNDS_MAX ? value.maxRounds! : AGENT_ROUNDS_DEFAULT,
    commandText: typeof value.commandText === 'string' && value.commandText.length <= 2_000 ? value.commandText : '' };
}
export function loadPreferences(): AgentPreferences {
  try { return readPreferences(localStorage.getItem(KEY)); } catch { return readPreferences(null); }
}
export function savePreferences(preferences: AgentPreferences): void {
  try { localStorage.setItem(KEY, JSON.stringify(preferences)); } catch { /* the current choice still applies */ }
}
