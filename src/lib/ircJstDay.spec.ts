import { describe, expect, it } from 'vitest';
import { ircJstDayBounds, ircJstDateKey, ircJstAxisInstant, ircJstTimeLabel, parseIrcInstant } from './ircJstDay';

describe('IRC JST date boundaries', () => {
  it('uses exact JST midnight and clips only presentation axis', () => {
    const bounds = ircJstDayBounds('2026-12-30');
    expect(new Date(bounds.from).toISOString()).toBe('2026-12-29T15:00:00.000Z');
    expect(new Date(bounds.to).toISOString()).toBe('2026-12-30T15:00:00.000Z');
    expect(ircJstDateKey(bounds.from - 1)).toBe('2026-12-29');
    expect(ircJstDateKey(bounds.from)).toBe('2026-12-30');
    expect(ircJstDateKey(bounds.to)).toBe('2026-12-31');
    expect(ircJstAxisInstant(bounds.from)).toBe('2026-12-30T00:00:00.000Z');
    expect(ircJstTimeLabel(bounds.from + 9 * 3600000)).toBe('09:00');
  });
  it.each(['2026-02-30','2026-13-01','2026-1-2',''])('rejects invalid day %s', day => {
    expect(() => ircJstDayBounds(day)).toThrow();
  });
  it.each(['2026-02-30T09:00:00Z','2026-12-30T24:00:00Z','2026-12-30T09:00:00','2026-12-30T09:00:00+15:00','2026-12-30T09:00:00+14:01','2026-12-30T09:00:00+09:60',null])('rejects invalid instant %s', value => {
    expect(parseIrcInstant(value)).toBeNull();
  });
  it('accepts offset-bearing equivalent instants', () => {
    expect(parseIrcInstant('2026-12-30T09:00:00.1234567+09:00')).toBe(parseIrcInstant('2026-12-30T00:00:00.123Z'));
  });
});
