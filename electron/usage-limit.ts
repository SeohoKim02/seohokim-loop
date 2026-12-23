import { ProviderError } from '../src/providers/provider-error.ts';

/** A subscription usage limit, with the reset time when the CLI stated one. */
export class UsageLimitError extends ProviderError {
  readonly resetAt?: number;
  /** Which limit it is, as the CLI names it: `five_hour`, `seven_day`, ... */
  readonly window?: string;
  constructor(resetAt?: number, window?: string) { super('CLI_USAGE_LIMIT'); this.resetAt = resetAt; this.window = window; }
}

const WEEK = 8 * 24 * 3_600_000;
const units: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1_000 };
const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Wall-clock fields of an instant in a time zone. */
function inZone(time: number, zone?: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(time).map((part) => [part.type, part.value]));
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return { year: Number(parts.year), month: Number(parts.month) - 1, day: Number(parts.day), weekday: parts.weekday!.toLowerCase(), offset: asUtc - Math.floor(time / 1_000) * 1_000 };
}
/** The next time the clock in `zone` shows hour:minute, optionally on a weekday. */
function nextClock(now: number, hour: number, minute: number, weekday?: string, zone?: string): number | undefined {
  for (let ahead = 0; ahead <= 8; ahead += 1) {
    const day = inZone(now + ahead * 86_400_000, zone);
    const guess = Date.UTC(day.year, day.month, day.day, hour, minute);
    const time = guess - inZone(guess - day.offset, zone).offset;
    if (time > now && (!weekday || inZone(time, zone).weekday === weekday)) return time;
  }
  return undefined;
}

/** The instant at which the clock in `zone` shows this date and time. */
function atClock(year: number, month: number, day: number, hour: number, minute: number, zone?: string): number {
  const guess = Date.UTC(year, month, day, hour, minute);
  return guess - inZone(guess - inZone(guess, zone).offset, zone).offset;
}

/**
 * When a usage limit ends, read from the CLI's own message. Undefined when it says nothing usable:
 * the caller then simply tries again later. Never later than eight days ahead.
 */
export function resetTime(text: string, now = Date.now()): number | undefined {
  const within = (time?: number) => time !== undefined && time > now && time <= now + WEEK ? time : undefined;
  const epoch = /(?:\||resets?_?at"?\s*[:=]\s*"?)(\d{10})(\d{3})?\b/i.exec(text);
  if (epoch) return within(Number(epoch[1]) * 1_000);
  const seconds = /resets?_in_seconds"?\s*[:=]\s*(\d{1,7})\b/i.exec(text);
  if (seconds) return within(now + Number(seconds[1]) * 1_000);
  const relative = /(?:try again|retry|resets?|available(?: again)?)\s+in\s+((?:(?:and\s+)?\d+\s*(?:days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b[\s,]*)+)/i.exec(text);
  if (relative) {
    let total = 0;
    for (const [, amount, unit] of relative[1]!.matchAll(/(\d+)\s*([dhms])/gi)) total += Number(amount) * units[unit!.toLowerCase()]!;
    return within(now + total);
  }
  // A date, as Codex writes a reset on another day: "try again at Dec 24th, 2026 3:15 PM".
  const dated = /(?:resets?|try again|available(?: again)?)(?:\s+(?:at|on))?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?(?:\s+(\d{4}),?)?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?(?:\s*\(([A-Za-z_]+(?:\/[A-Za-z_+-]+)*)\))?/i.exec(text);
  if (dated) {
    const [, monthName, dayText, yearText, hourText, minuteText = '0', half, zone] = dated;
    const month = months.indexOf(monthName!.toLowerCase()); const day = Number(dayText); const hour = Number(hourText); const minute = Number(minuteText);
    if (day < 1 || day > 31 || hour < 1 || hour > 12 || minute > 59) return undefined;
    try {
      const year = yearText ? Number(yearText) : inZone(now, zone || undefined).year;
      const clock = (year: number) => atClock(year, month, day, hour % 12 + (half!.toLowerCase() === 'p' ? 12 : 0), minute, zone || undefined);
      return within(clock(year)) ?? (yearText ? undefined : within(clock(year + 1)));
    } catch { return undefined; } // an unknown time zone name
  }
  const clock = /(?:resets?|try again|available(?: again)?)(?:\s+(?:at|on))?\s+(?:(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?(?:\s*\(([A-Za-z_]+(?:\/[A-Za-z_+-]+)*)\))?/i.exec(text)
    ?? /(?:resets?|try again|available(?: again)?)(?:\s+(?:at|on))?\s+(?:(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?(?:at\s+)?(\d{1,2}):(\d{2})()(?:\s*\(([A-Za-z_]+(?:\/[A-Za-z_+-]+)*)\))?/i.exec(text);
  if (!clock) return undefined;
  const [, weekday, hourText, minuteText = '0', half, zone] = clock;
  let hour = Number(hourText); const minute = Number(minuteText);
  if (half) { if (hour < 1 || hour > 12) return undefined; hour = hour % 12 + (half.toLowerCase() === 'p' ? 12 : 0); }
  if (hour > 23 || minute > 59) return undefined;
  try { return within(nextClock(now, hour, minute, weekday && days.find((day) => day === weekday.toLowerCase().slice(0, 3)), zone || undefined)); }
  catch { return undefined; } // an unknown time zone name
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
/**
 * The subscription's usage windows as Claude Code reports them in its `stream-json` output
 * (`rate_limit_event`): each window has its own reset time, which moves with use.
 * Returns the window that is refusing requests and when it resets. When several refuse, the run can
 * continue only after the last of them has reset. Empty when nothing is refused or nothing usable was said.
 */
export function limitFromEvents(stdout: string, now = Date.now()): { resetAt?: number; window?: string } {
  let info: Record<string, unknown> | undefined;
  for (const line of stdout.split('\n')) {
    if (!line.includes('rate_limit_event')) continue;
    try { const event: unknown = JSON.parse(line); if (record(event) && event.type === 'rate_limit_event' && record(event.rate_limit_info)) info = event.rate_limit_info; }
    catch { /* not an event line */ }
  }
  if (!info) return {};
  const refused: { window: string; resetAt: number }[] = [];
  const add = (window: unknown, value: unknown) => {
    if (!record(value) || value.status !== 'rejected' || typeof value.resetsAt !== 'number' || !Number.isFinite(value.resetsAt)) return;
    const resetAt = value.resetsAt * 1_000;
    if (resetAt > now && resetAt <= now + WEEK) refused.push({ window: typeof window === 'string' ? window.slice(0, 40) : '', resetAt });
  };
  add(info.rateLimitType, info);
  if (record(info.unifiedWindows)) for (const [window, value] of Object.entries(info.unifiedWindows)) add(window, value);
  const last = refused.sort((a, b) => b.resetAt - a.resetAt)[0];
  return last ? { resetAt: last.resetAt, ...(last.window ? { window: last.window } : {}) } : {};
}

/** Asks the Codex app server (JSON-RPC over stdio) for the account's usage windows. Nothing is sent to a model. */
export const codexLimitsRequest = `${[{ id: 1, method: 'initialize', params: { clientInfo: { name: 'seohokim-loop', title: 'SeohoKim Loop', version: '1' } } },
  { method: 'initialized' }, { id: 2, method: 'account/rateLimits/read' }].map((message) => JSON.stringify(message)).join('\n')}\n`;
function codexLimitsAnswer(stdout: string): Record<string, unknown> | undefined {
  for (const line of stdout.split('\n')) {
    if (!line.includes('"id"')) continue;
    try { const message: unknown = JSON.parse(line); if (record(message) && message.id === 2 && ('result' in message || 'error' in message)) return message; }
    catch { /* not a message line */ }
  }
  return undefined;
}
export const codexLimitsAnswered = (stdout: string): boolean => codexLimitsAnswer(stdout) !== undefined;
/**
 * The window that is used up, from the answer to `account/rateLimits/read`: `rateLimits.primary` and `.secondary`,
 * each with `usedPercent`, `windowDurationMins` and `resetsAt` (seconds). With two used-up windows, the later reset.
 */
export function limitFromCodex(stdout: string, now = Date.now()): { resetAt?: number; window?: string } {
  const result = codexLimitsAnswer(stdout)?.result;
  const limits = record(result) && record(result.rateLimits) ? result.rateLimits : undefined;
  if (!limits) return {};
  const full: { window: string; resetAt: number }[] = [];
  for (const value of [limits.primary, limits.secondary]) {
    if (!record(value) || typeof value.usedPercent !== 'number' || value.usedPercent < 100 || typeof value.resetsAt !== 'number' || !Number.isFinite(value.resetsAt)) continue;
    const resetAt = value.resetsAt * 1_000; const minutes = value.windowDurationMins;
    if (resetAt > now && resetAt <= now + WEEK) full.push({ resetAt, window: minutes === 300 ? 'five_hour' : minutes === 10_080 ? 'seven_day' : '' });
  }
  const last = full.sort((a, b) => b.resetAt - a.resetAt)[0];
  return last ? { resetAt: last.resetAt, ...(last.window ? { window: last.window } : {}) } : {};
}
