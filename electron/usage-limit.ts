import { ProviderError } from '../src/providers/provider-error.ts';

/** A subscription usage limit, with the reset time when the CLI stated one. */
export class UsageLimitError extends ProviderError {
  readonly resetAt?: number;
  constructor(resetAt?: number) { super('CLI_USAGE_LIMIT'); this.resetAt = resetAt; }
}

const WEEK = 8 * 24 * 3_600_000;
const units: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1_000 };
const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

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
