import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useReverseBridge } from '../useReverseBridge';
import type { ExecutionRecord } from '../../../daily/domain/executionRecordTypes';
import type { WeeklyObservationRecord } from '@/domain/regulatory/weeklyObservation';

const { mockGetRecords, mockListByUser } = vi.hoisted(() => ({
  mockGetRecords: vi.fn<(date: string, userId: string) => ExecutionRecord[]>(),
  mockListByUser: vi.fn<(userId: string) => Promise<WeeklyObservationRecord[]>>(),
}));

vi.mock('../../../daily/stores/executionStore', () => ({
  useExecutionStore: () => ({
    getRecords: mockGetRecords,
  }),
}));

vi.mock('@/infra/localStorage/localStaffQualificationRepository', () => ({
  localWeeklyObservationRepository: {
    listByUser: mockListByUser,
  },
}));

describe('useReverseBridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRecords.mockReturnValue([]);
    mockListByUser.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('userId 未指定時はデータ取得を行わず suggestions=null を返す', async () => {
    const { result } = renderHook(() => useReverseBridge(undefined));

    expect(result.current.isLoading).toBe(false);
    expect(result.current.suggestions).toBeNull();
    expect(result.current.error).toBeNull();

    expect(mockGetRecords).not.toHaveBeenCalled();
    expect(mockListByUser).not.toHaveBeenCalled();
  });

  it('userId 指定時は、集計期間の日次記録と週次観察記録を読み込んで提案を生成する', async () => {
    // 過去3日間の期間を設定してテストする
    const supportStartDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10); // 2日前

    const mockRecord: ExecutionRecord = {
      id: 'rec-1',
      date: supportStartDate,
      userId: 'U-022',
      scheduleItemId: 'sched-1',
      status: 'completed',
      triggeredBipIds: [],
      memo: '食事支援がスムーズに行われた。',
      recordedAt: new Date().toISOString(),
      recordedBy: 'staff-1',
    };

    const mockObservation: WeeklyObservationRecord = {
      id: 'obs-1',
      userId: 'U-022',
      observerId: 'obs-user',
      observerName: '佐藤中核',
      targetStaffId: 'staff-1',
      targetStaffName: '田中支援員',
      observationDate: supportStartDate,
      observationContent: '意欲的に完食された。',
      adviceContent: '引き続き見守りを行う。',
      followUpActions: 'なし',
      recordedBy: 'staff-1',
      recordedAt: new Date().toISOString(),
    };

    mockGetRecords.mockImplementation((date) => {
      if (date === supportStartDate) return [mockRecord];
      return [];
    });
    mockListByUser.mockResolvedValue([mockObservation]);

    const { result } = renderHook(() => useReverseBridge('U-022', supportStartDate));

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.error).toBeNull();
    expect(result.current.suggestions).not.toBeNull();
    
    // suggestions の内容確認
    const suggestions = result.current.suggestions!;
    expect(suggestions.evidenceSummary).toContain(supportStartDate);
    expect(suggestions.stats.recordCount).toBe(1);
    expect(suggestions.stats.observationCount).toBe(1);
    expect(suggestions.confidence).toBe('low');
    expect(suggestions.evidenceSummary).toContain('食事支援');
    expect(suggestions.evidenceSummary).toContain('意欲的に完食された。');
  });

  it('supportStartDate 未指定時は UTC の today-90 日から today までの記録だけを集計する', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-24T02:30:00.000Z'));

    const inWindowStart: ExecutionRecord = {
      id: 'rec-start',
      date: '2026-09-25',
      userId: 'U-022',
      scheduleItemId: 'sched-1',
      status: 'completed',
      triggeredBipIds: [],
      memo: '開始境界の記録',
      recordedAt: '2026-09-25T12:00:00.000Z',
      recordedBy: 'staff-1',
    };
    const inWindowEnd: ExecutionRecord = {
      ...inWindowStart,
      id: 'rec-end',
      date: '2026-12-24',
      memo: '終了境界の記録',
      recordedAt: '2026-12-24T02:00:00.000Z',
    };
    const beforeWindow: ExecutionRecord = {
      ...inWindowStart,
      id: 'rec-before',
      date: '2026-09-24',
      memo: '期間開始前日の記録',
      recordedAt: '2026-09-24T12:00:00.000Z',
    };
    const afterWindow: ExecutionRecord = {
      ...inWindowStart,
      id: 'rec-after',
      date: '2026-12-25',
      memo: '期間終了翌日の記録',
      recordedAt: '2026-12-25T00:00:00.000Z',
    };

    mockGetRecords.mockImplementation((date) => {
      if (date === '2026-09-25') return [inWindowStart];
      if (date === '2026-12-24') return [inWindowEnd];
      if (date === '2026-09-24') return [beforeWindow];
      if (date === '2026-12-25') return [afterWindow];
      return [];
    });
    mockListByUser.mockResolvedValue([
      {
        id: 'obs-start',
        userId: 'U-022',
        observerId: 'obs-user',
        observerName: '佐藤中核',
        targetStaffId: 'staff-1',
        targetStaffName: '田中支援員',
        observationDate: '2026-09-25',
        observationContent: '開始境界の観察',
        adviceContent: '継続',
        followUpActions: 'なし',
        recordedBy: 'staff-1',
        recordedAt: '2026-09-25T12:00:00.000Z',
      },
      {
        id: 'obs-before',
        userId: 'U-022',
        observerId: 'obs-user',
        observerName: '佐藤中核',
        targetStaffId: 'staff-1',
        targetStaffName: '田中支援員',
        observationDate: '2026-09-24',
        observationContent: '期間外の観察',
        adviceContent: '継続',
        followUpActions: 'なし',
        recordedBy: 'staff-1',
        recordedAt: '2026-09-24T12:00:00.000Z',
      },
    ]);

    const { result } = renderHook(() => useReverseBridge('U-022'));

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(mockGetRecords).toHaveBeenCalledWith('2026-09-25', 'U-022');
    expect(mockGetRecords).toHaveBeenCalledWith('2026-12-24', 'U-022');
    expect(mockGetRecords).not.toHaveBeenCalledWith('2026-09-24', 'U-022');
    expect(mockGetRecords).not.toHaveBeenCalledWith('2026-12-25', 'U-022');
    expect(result.current.suggestions?.stats.recordCount).toBe(2);
    expect(result.current.suggestions?.stats.observationCount).toBe(1);
    expect(result.current.suggestions?.evidenceSummary).toContain('2026-09-25 〜 2026-12-24');
  });

  it('JST 深夜でも集計窓の today は UTC 日付文字列で決まること', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 2026-12-24 00:30 JST = 2026-12-23 15:30 UTC
    vi.setSystemTime(new Date('2026-12-23T15:30:00.000Z'));

    mockGetRecords.mockImplementation((date) => {
      if (date === '2026-12-23') {
        return [{
          id: 'rec-utc-today',
          date: '2026-12-23',
          userId: 'U-022',
          scheduleItemId: 'sched-1',
          status: 'completed',
          triggeredBipIds: [],
          memo: 'UTC当日の記録',
          recordedAt: '2026-12-23T15:00:00.000Z',
          recordedBy: 'staff-1',
        }];
      }
      if (date === '2026-12-24') {
        return [{
          id: 'rec-jst-today',
          date: '2026-12-24',
          userId: 'U-022',
          scheduleItemId: 'sched-1',
          status: 'completed',
          triggeredBipIds: [],
          memo: 'JST当日だがUTCでは翌日の記録',
          recordedAt: '2026-12-23T15:20:00.000Z',
          recordedBy: 'staff-1',
        }];
      }
      return [];
    });

    const { result } = renderHook(() => useReverseBridge('U-022'));

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(mockGetRecords).toHaveBeenCalledWith('2026-12-23', 'U-022');
    expect(mockGetRecords).not.toHaveBeenCalledWith('2026-12-24', 'U-022');
    expect(result.current.suggestions?.stats.recordCount).toBe(1);
    expect(result.current.suggestions?.evidenceSummary).toContain('〜 2026-12-23');
  });

  it('データ読込エラー発生時は error にエラーが設定される', async () => {
    mockListByUser.mockRejectedValue(new Error('weekly obs load failed'));

    const { result } = renderHook(() => useReverseBridge('U-022', '2026-05-01'));

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.error).not.toBeNull();
    expect(result.current.error?.message).toBe('weekly obs load failed');
    expect(result.current.suggestions).toBeNull();
  });
});
