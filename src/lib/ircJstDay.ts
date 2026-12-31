/** IRC one-day observation uses absolute instants, never the browser's local timezone. */
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const ircJstDateKey = (instant: number): string => new Date(instant + JST_OFFSET_MS).toISOString().slice(0, 10);

export function ircJstDayBounds(day: string): { from: number; to: number } {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00+09:00`) : NaN;
  if (!Number.isFinite(from) || ircJstDateKey(from) !== day) throw new Error('Invalid IRC JST day');
  return { from, to: from + DAY_MS };
}

/** Require offset-bearing ISO timestamps, reject normalized invalid calendar dates. */
export function parseIrcInstant(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,7}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return null;
  const [, y, mo, d, h, mi, sec, fraction = '', zone] = match;
  const nums = [y, mo, d, h, mi, sec].map(Number);
  const [year, month, date, hour, minute, second] = nums;
  if (year < 1000 || hour > 23 || minute > 59 || second > 59) return null;
  const literal = new Date(Date.UTC(year, month - 1, date, hour, minute, second, Number((fraction + '000').slice(0, 3))));
  if (literal.getUTCFullYear() !== year || literal.getUTCMonth() !== month - 1 || literal.getUTCDate() !== date) return null;
  if (zone !== 'Z' && (Number(zone.slice(1, 3)) > 14 || Number(zone.slice(4, 6)) > 59 || (zone.slice(1, 3) === '14' && zone.slice(4, 6) !== '00'))) return null;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? instant : null;
}

/** FullCalendar UTC axis is a presentation-only JST wall-clock projection. No offsetless input. */
export const ircJstAxisInstant = (instant: number): string => new Date(instant + JST_OFFSET_MS).toISOString();
export const ircJstTimeLabel = (instant: number): string => ircJstAxisInstant(instant).slice(11, 16);
