import { describe, expect, it } from 'vitest';
import { realBusinessDateFromRawTitle } from '../monthlyBusinessDate';

describe('realBusinessDateFromRawTitle', () => {
  it('accepts a real leap day and rejects dates that are not real', () => {
    expect(realBusinessDateFromRawTitle('2024-02-29-U001-slot')).toBe('2024-02-29');
    expect(realBusinessDateFromRawTitle('2000-02-29')).toBe('2000-02-29');
    expect(realBusinessDateFromRawTitle('2025-02-29-U001-slot')).toBeNull();
    expect(realBusinessDateFromRawTitle('1900-02-29')).toBeNull();
    expect(realBusinessDateFromRawTitle('2024-02-30-U001')).toBeNull();
    expect(realBusinessDateFromRawTitle('2024-13-01-U001')).toBeNull();
    expect(realBusinessDateFromRawTitle('2024-02-2')).toBeNull();
    expect(realBusinessDateFromRawTitle('')).toBeNull();
    expect(realBusinessDateFromRawTitle(' 2024-02-29')).toBeNull();
    expect(realBusinessDateFromRawTitle(null)).toBeNull();
  });
});
