import {
    createEmptyRecord,
    EXECUTION_RECORD_KEY,
} from '@/features/daily/domain/executionRecordTypes';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    __flushPersist,
    __resetStore,
    useExecutionStore,
} from '../executionStore';

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

describe('executionStore', () => {
  beforeEach(() => {
    localStorage.removeItem(EXECUTION_RECORD_KEY);
    __resetStore();
  });

  afterEach(() => {
    localStorage.removeItem(EXECUTION_RECORD_KEY);
    vi.restoreAllMocks();
  });

  // -----------------------------------------------------------------------
  // getRecords
  // -----------------------------------------------------------------------

  it('returns empty array for unknown date/user', () => {
    const { result } = renderHook(() => useExecutionStore());
    expect(result.current.getRecords('2025-04-01', 'I001')).toEqual([]);
    expect(result.current.hasInitializedRecords('2025-04-01', 'I001')).toBe(false);
  });

  // -----------------------------------------------------------------------
  // upsertRecord (insert)
  // -----------------------------------------------------------------------

  it('inserts a new record', () => {
    const { result } = renderHook(() => useExecutionStore());
    const record = {
      ...createEmptyRecord('2025-04-01', 'I001', 'base-0900'),
      status: 'completed' as const,
      recordedAt: '2025-04-01T10:00:00Z',
    };

    act(() => {
      result.current.upsertRecord(record);
    });

    const records = result.current.getRecords('2025-04-01', 'I001');
    expect(records).toHaveLength(1);
    expect(records[0].status).toBe('completed');
    expect(result.current.hasInitializedRecords('2025-04-01', 'I001')).toBe(true);
  });

  it.each([undefined, '保存時の支援名'])('does not replace the original title on edit: %s', (originalTitle) => {
    const { result } = renderHook(() => useExecutionStore());
    const record = createEmptyRecord('2025-04-01', 'I001', 'procedure-2');
    act(() => {
      result.current.upsertRecord({ ...record, supportTitleAtSave: originalTitle });
      result.current.upsertRecord({ ...record, supportTitleAtSave: '変更後の支援名', memo: 'updated' });
    });
    const saved = result.current.getRecord(record.date, record.userId, record.scheduleItemId);
    expect(saved?.supportTitleAtSave).toBe(originalTitle);
    expect(saved?.memo).toBe('updated');
  });

  it('keeps a user/date initialized after deleting the last record', () => {
    const { result } = renderHook(() => useExecutionStore());
    const record = {
      ...createEmptyRecord('2025-04-01', 'I001', 'base-0900'),
      status: 'completed' as const,
      recordedAt: '2025-04-01T10:00:00Z',
    };

    act(() => {
      result.current.upsertRecord(record);
    });
    act(() => {
      result.current.deleteRecord('2025-04-01', 'I001', 'base-0900');
    });

    expect(result.current.getRecords('2025-04-01', 'I001')).toEqual([]);
    expect(result.current.hasInitializedRecords('2025-04-01', 'I001')).toBe(true);
  });

  // -----------------------------------------------------------------------
  // upsertRecord (update)
  // -----------------------------------------------------------------------

  it('updates an existing record by scheduleItemId', () => {
    const { result } = renderHook(() => useExecutionStore());
    const record = {
      ...createEmptyRecord('2025-04-01', 'I001', 'base-0900'),
      status: 'completed' as const,
      recordedAt: '2025-04-01T10:00:00Z',
    };

    act(() => {
      result.current.upsertRecord(record);
    });

    // Update to triggered
    act(() => {
      result.current.upsertRecord({
        ...record,
        status: 'triggered',
        triggeredBipIds: ['bip-1'],
        memo: 'パニック発生',
      });
    });

    const records = result.current.getRecords('2025-04-01', 'I001');
    expect(records).toHaveLength(1);
    expect(records[0].status).toBe('triggered');
    expect(records[0].triggeredBipIds).toEqual(['bip-1']);
    expect(records[0].memo).toBe('パニック発生');
  });

  it('merges different memo text by default for existing records', () => {
    const { result } = renderHook(() => useExecutionStore());
    const record = {
      ...createEmptyRecord('2025-04-01', 'I001', 'base-0900'),
      status: 'completed' as const,
      memo: '既存メモ',
      recordedBy: 'Staff A',
      recordedAt: '2025-04-01T10:00:00Z',
    };

    act(() => {
      result.current.upsertRecord(record);
    });
    act(() => {
      result.current.upsertRecord({
        ...record,
        memo: '修正メモ',
        recordedAt: '2025-04-01T10:05:00Z',
      });
    });

    const records = result.current.getRecords('2025-04-01', 'I001');
    expect(records[0].memo).toContain('既存メモ');
    expect(records[0].memo).toContain('修正メモ');
  });

  it('overwrites memo text when requested for existing records', () => {
    const { result } = renderHook(() => useExecutionStore());
    const record = {
      ...createEmptyRecord('2025-04-01', 'I001', 'base-0900'),
      status: 'completed' as const,
      memo: '既存メモ',
      recordedBy: 'Staff A',
      recordedAt: '2025-04-01T10:00:00Z',
    };

    act(() => {
      result.current.upsertRecord(record);
    });
    act(() => {
      result.current.upsertRecord({
        ...record,
        memo: '修正メモ',
        recordedAt: '2025-04-01T10:05:00Z',
      }, { memoMode: 'overwrite' });
    });

    const records = result.current.getRecords('2025-04-01', 'I001');
    expect(records[0].memo).toBe('修正メモ');
  });

  // -----------------------------------------------------------------------
  // getRecord (single)
  // -----------------------------------------------------------------------

  it('gets a single record by scheduleItemId', () => {
    const { result } = renderHook(() => useExecutionStore());
    const record = {
      ...createEmptyRecord('2025-04-01', 'I001', 'base-0900'),
      status: 'completed' as const,
      recordedAt: '2025-04-01T10:00:00Z',
    };

    act(() => {
      result.current.upsertRecord(record);
    });

    const found = result.current.getRecord('2025-04-01', 'I001', 'base-0900');
    expect(found?.status).toBe('completed');

    const notFound = result.current.getRecord('2025-04-01', 'I001', 'nonexistent');
    expect(notFound).toBeUndefined();
  });

  // -----------------------------------------------------------------------
  // getCompletionRate
  // -----------------------------------------------------------------------

  it('calculates completion rate correctly', () => {
    const { result } = renderHook(() => useExecutionStore());

    act(() => {
      result.current.upsertRecord({
        ...createEmptyRecord('2025-04-01', 'I001', 'slot-1'),
        status: 'completed',
        recordedAt: new Date().toISOString(),
      });
    });
    act(() => {
      result.current.upsertRecord({
        ...createEmptyRecord('2025-04-01', 'I001', 'slot-2'),
        status: 'triggered',
        triggeredBipIds: ['bip-1'],
        recordedAt: new Date().toISOString(),
      });
    });
    act(() => {
      result.current.upsertRecord({
        ...createEmptyRecord('2025-04-01', 'I001', 'slot-3'),
        status: 'skipped',
        recordedAt: new Date().toISOString(),
      });
    });

    const rate = result.current.getCompletionRate('2025-04-01', 'I001', 5);
    expect(rate.completed).toBe(1);
    expect(rate.triggered).toBe(1);
    expect(rate.rate).toBeCloseTo(3 / 5); // 3 recorded out of 5 total slots
  });

  it('returns 0 rate when totalSlots is 0', () => {
    const { result } = renderHook(() => useExecutionStore());
    const rate = result.current.getCompletionRate('2025-04-01', 'I001', 0);
    expect(rate.rate).toBe(0);
  });

  // -----------------------------------------------------------------------
  // localStorage persistence
  // -----------------------------------------------------------------------

  it('persists to localStorage after flush', () => {
    const { result } = renderHook(() => useExecutionStore());
    const record = {
      ...createEmptyRecord('2025-04-01', 'I001', 'base-0900'),
      status: 'completed' as const,
      recordedAt: '2025-04-01T10:00:00Z',
    };

    act(() => {
      result.current.upsertRecord(record);
    });

    __flushPersist();

    const raw = localStorage.getItem(EXECUTION_RECORD_KEY);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw!);
    expect(parsed.version).toBe(1);
    expect(Object.keys(parsed.data)).toHaveLength(1);
  });

  it('recovers from corrupted localStorage', () => {
    localStorage.setItem(EXECUTION_RECORD_KEY, 'corrupted-data');
    __resetStore();

    const { result } = renderHook(() => useExecutionStore());
    expect(result.current.getRecords('2025-04-01', 'I001')).toEqual([]);
  });

  it('distinguishes exact userId with whitespace and normalizes positive integers on getRecords', () => {
    const { result } = renderHook(() => useExecutionStore());
    const whitespaceRecord = {
      ...createEmptyRecord('2025-04-01', ' 6 ', 'base-0900'),
      status: 'completed' as const,
      recordedAt: '2025-04-01T10:00:00Z',
    };
    const exactRecord = {
      ...createEmptyRecord('2025-04-01', '6', 'base-0900'),
      status: 'completed' as const,
      recordedAt: '2025-04-01T10:00:00Z',
    };

    act(() => {
      result.current.upsertRecord(whitespaceRecord);
      result.current.upsertRecord(exactRecord);
    });

    // Exact ID '6' and whitespace ID ' 6 ' are kept distinct
    const exactRecords = result.current.getRecords('2025-04-01', '6');
    expect(exactRecords).toHaveLength(1);
    expect(exactRecords[0].userId).toBe('6');

    const whitespaceRecords = result.current.getRecords('2025-04-01', ' 6 ');
    expect(whitespaceRecords).toHaveLength(1);
    expect(whitespaceRecords[0].userId).toBe(' 6 ');
  });

  it('normalizes ISO date to yyyy-MM-dd for save/load lookup', () => {
    const { result } = renderHook(() => useExecutionStore());
    const record = {
      ...createEmptyRecord('2025-04-01', 'I001', 'base-0900'),
      date: '2025-04-01T09:00:00.000+09:00',
      status: 'completed' as const,
      recordedAt: '2025-04-01T10:00:00Z',
    };

    act(() => {
      result.current.upsertRecord(record);
    });

    const records = result.current.getRecords('2025-04-01', 'I001');
    expect(records).toHaveLength(1);
    expect(records[0].date).toBe('2025-04-01');
  });

  it('normalizes scheduleItemId for single-record lookup', () => {
    const { result } = renderHook(() => useExecutionStore());
    const record = {
      ...createEmptyRecord('2025-04-01', 'I001', ' 1 '),
      status: 'completed' as const,
      recordedAt: '2025-04-01T10:00:00Z',
    };

    act(() => {
      result.current.upsertRecord(record);
    });

    expect(result.current.getRecord('2025-04-01', 'I001', '1')?.status).toBe('completed');
  });

  // -----------------------------------------------------------------------
  // regression: consecutive / synchronous batch upsert record preservation
  // -----------------------------------------------------------------------

  it('preserves all records when multiple records are upserted synchronously in the same call stack', () => {
    const { result } = renderHook(() => useExecutionStore());

    const recordA = {
      ...createEmptyRecord('2025-04-01', 'I001', 'base-0900'),
      status: 'completed' as const,
      recordedAt: '2025-04-01T10:00:00Z',
    };
    const recordB = {
      ...createEmptyRecord('2025-04-01', 'I001', 'base-1000'),
      status: 'completed' as const,
      recordedAt: '2025-04-01T10:01:00Z',
    };
    const recordC = {
      ...createEmptyRecord('2025-04-01', 'I001', 'base-1100'),
      status: 'completed' as const,
      recordedAt: '2025-04-01T10:02:00Z',
    };

    act(() => {
      // Simulate consecutive synchronous upsert loop (as performed in repositories during SharePoint sync)
      [recordA, recordB, recordC].forEach((rec) => {
        result.current.upsertRecord(rec);
      });
    });

    const records = result.current.getRecords('2025-04-01', 'I001');
    expect(records).toHaveLength(3);

    const scheduleItemIds = records.map((r) => r.scheduleItemId);
    expect(scheduleItemIds).toContain('base-0900');
    expect(scheduleItemIds).toContain('base-1000');
    expect(scheduleItemIds).toContain('base-1100');
  });

  it('preserves all range records in getRecordsInRange during synchronous updates', () => {
    const { result } = renderHook(() => useExecutionStore());

    const recordA = {
      ...createEmptyRecord('2025-04-01', 'I001', 'base-0900'),
      status: 'completed' as const,
      recordedAt: '2025-04-01T10:00:00Z',
    };
    const recordB = {
      ...createEmptyRecord('2025-04-02', 'I001', 'base-1000'),
      status: 'completed' as const,
      recordedAt: '2025-04-02T10:01:00Z',
    };

    act(() => {
      [recordA, recordB].forEach((rec) => {
        result.current.upsertRecord(rec);
      });
    });

    const rangeRecords = result.current.getRecordsInRange('I001', '2025-04-01', '2025-04-03');
    expect(rangeRecords).toHaveLength(2);
  });
});
