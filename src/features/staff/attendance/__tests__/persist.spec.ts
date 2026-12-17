import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  hydrateStaffAttendanceFromStorage,
  subscribeStaffAttendancePersistence,
} from '../persist';
import { useStaffAttendanceStore } from '../store';

describe('staff attendance persistence', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    const store = useStaffAttendanceStore();
    store.listAll().forEach((item) => store.remove(item.recordDate, item.staffId));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not write to localStorage when store is untouched', () => {
    const setItemSpy = vi.spyOn(localStorage, 'setItem');
    const unsubscribe = subscribeStaffAttendancePersistence(500);

    vi.advanceTimersByTime(5000);
    expect(setItemSpy).not.toHaveBeenCalled();

    unsubscribe();
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  it('coalesces rapid store updates into a single debounced localStorage write', () => {
    const setItemSpy = vi.spyOn(localStorage, 'setItem');
    const store = useStaffAttendanceStore();
    const unsubscribe = subscribeStaffAttendancePersistence(500);

    store.upsert({ staffId: 's1', recordDate: '2026-12-10', status: '出勤' });
    store.upsert({ staffId: 's2', recordDate: '2026-12-10', status: '欠勤' });
    store.upsert({ staffId: 's1', recordDate: '2026-12-10', status: '欠勤' });

    expect(setItemSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(500);
    expect(setItemSpy).toHaveBeenCalledTimes(1);

    const saved = JSON.parse(localStorage.getItem('staff-attendance.v1') ?? '{}');
    expect(saved.attendances).toHaveLength(2);

    unsubscribe();
    store.upsert({ staffId: 's3', recordDate: '2026-12-10', status: '出勤' });
    vi.advanceTimersByTime(1000);
    expect(setItemSpy).toHaveBeenCalledTimes(1);
  });

  it('hydrates silently without scheduling a redundant write-back', () => {
    localStorage.setItem(
      'staff-attendance.v1',
      JSON.stringify({
        attendances: [{ staffId: 's9', recordDate: '2026-12-10', status: '出勤' }],
      }),
    );
    const setItemSpy = vi.spyOn(localStorage, 'setItem');
    setItemSpy.mockClear();
    const unsubscribe = subscribeStaffAttendancePersistence(500);

    hydrateStaffAttendanceFromStorage();
    vi.advanceTimersByTime(1000);

    expect(useStaffAttendanceStore().get('2026-12-10', 's9')?.status).toBe('出勤');
    expect(setItemSpy).not.toHaveBeenCalled();

    unsubscribe();
  });
});
