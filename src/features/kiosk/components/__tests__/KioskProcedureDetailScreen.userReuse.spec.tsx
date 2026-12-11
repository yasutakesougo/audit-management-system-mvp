import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { KioskProcedureDetailScreen } from '../KioskProcedureDetailScreen';
import {
  buildKioskUserHandoff,
  getKioskRuntimeSessionId,
  type KioskProcedureDetailRouteState,
} from '../../utils/kioskUserHandoff';
import type { IUserMaster } from '@/features/users/types';
import type { ExecutionRecord } from '@/features/daily/domain/executionRecordTypes';
import type { useExecutionRecord as useExecutionRecordHook } from '@/features/daily/hooks/useExecutionRecord';

type ExecutionRecordHookResult = ReturnType<typeof useExecutionRecordHook>;

let mockRouteUserId = '6';
let mockRouteSlotKey = '0';
let mockLocationState: KioskProcedureDetailRouteState | undefined;

const mockUseUser = vi.fn();
const mockUseExecutionRecord = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useNavigate: () => vi.fn(),
    useParams: () => ({ userId: mockRouteUserId, slotKey: mockRouteSlotKey }),
    useLocation: () => ({
      pathname: `/kiosk/users/${mockRouteUserId}/procedures/${mockRouteSlotKey}`,
      search: '?date=2026-10-09',
      state: mockLocationState,
    }),
  };
});

vi.mock('@/features/users/useUsers', () => ({
  useUser: (id?: number | string) => mockUseUser(id),
}));

const mockProceduresByUser: Record<string, Array<{
  id: string;
  rowNo: number;
  time: string;
  activity: string;
  instruction: string;
  planningSheetId: string;
  isKey: boolean;
}>> = {
  I005: [
    {
      id: 'procedure-1',
      rowNo: 1,
      time: '9:30頃',
      activity: '通所・朝の準備',
      instruction: '通所時の様子を確認し、見守りを行う',
      planningSheetId: 'sheet-6',
      isKey: true,
    },
  ],
  I017: [
    {
      id: 'procedure-1',
      rowNo: 1,
      time: '10:00頃',
      activity: '朝の確認',
      instruction: '利用者17の健康確認を行う',
      planningSheetId: 'sheet-17',
      isKey: true,
    },
  ],
};

vi.mock('@/features/daily/hooks/useProcedureData', () => ({
  useProcedureData: () => ({
    getByUser: (id: string) => mockProceduresByUser[id] ?? [],
  }),
}));

vi.mock('@/features/daily/hooks/useExecutionRecord', () => ({
  useExecutionRecord: (
    date: string,
    userId: string,
    scheduleItemId: string,
    fallbackScheduleItemIds?: string[],
    fallbackUserIds?: string[],
  ) => mockUseExecutionRecord(date, userId, scheduleItemId, fallbackScheduleItemIds, fallbackUserIds),
}));

vi.mock('../../hooks/useKioskAttendance', () => ({
  useKioskAttendance: () => ({
    isAbsent: false,
    reason: undefined,
    isLoading: false,
    isError: false,
  }),
}));

const makeExecutionResult = (
  overrides: Partial<ExecutionRecordHookResult> = {},
): ExecutionRecordHookResult => ({
  record: undefined as ExecutionRecord | undefined,
  setStatus: vi.fn(),
  setMemo: vi.fn(),
  saveRecord: vi.fn(),
  deleteRecord: vi.fn(),
  isLoading: false,
  error: null,
  mutationBlocked: false,
  refresh: vi.fn(),
  identityKey: 'identity-key',
  identityGeneration: 1,
  startedFetchSeq: 1,
  settledFetch: null,
  requestSeqRef: { current: 1 },
  ...overrides,
});

const USER_6: IUserMaster = {
  Id: 6,
  UserID: 'I005',
  FullName: '合成利用者6',
  IsActive: true,
} as IUserMaster;

const USER_17: IUserMaster = {
  Id: 17,
  UserID: 'I017',
  FullName: '合成利用者17',
  IsActive: true,
} as IUserMaster;

describe('KioskProcedureDetailScreen - User Handoff Reuse', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRouteUserId = '6';
    mockRouteSlotKey = '0';
    mockLocationState = undefined;
    mockUseUser.mockReturnValue({ data: null, status: 'idle', error: null });
    mockUseExecutionRecord.mockReturnValue(makeExecutionResult({ isLoading: false }));
  });

  it('reuses valid handoff matching numeric or UserID route param without calling useUser(id) and keeps submit blocked while record loads', () => {
    mockLocationState = {
      kioskUserHandoff: buildKioskUserHandoff(USER_6, '6', true),
    };
    mockUseExecutionRecord.mockReturnValue(makeExecutionResult({ isLoading: true }));

    const { rerender } = render(
      <MemoryRouter>
        <KioskProcedureDetailScreen />
      </MemoryRouter>,
    );

    expect(mockUseUser).toHaveBeenCalledWith(undefined);
    expect(screen.getByText('合成利用者6 様')).toBeInTheDocument();
    expect(screen.getByText('本人のすること')).toBeInTheDocument();
    expect(screen.getByText('支援者がすること')).toBeInTheDocument();
    expect(screen.getByTestId('mood-chip-落ち着いていた')).not.toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByTestId('mood-chip-落ち着いていた').className).not.toContain('Mui-disabled');
    expect(screen.getByTestId('kiosk-observation-memo')).not.toBeDisabled();
    expect(screen.getByTestId('kiosk-observation-submit')).toBeDisabled();
    expect(mockUseExecutionRecord).toHaveBeenCalledWith(
      '2026-10-09',
      'I005',
      'procedure-1',
      expect.any(Array),
      ['6'],
    );

    fireEvent.click(screen.getByTestId('mood-chip-落ち着いていた'));
    expect(screen.getByTestId('mood-chip-落ち着いていた').className).toContain('MuiChip-filledWarning');

    // Once execution record finishes loading, submit becomes enabled
    mockUseExecutionRecord.mockReturnValue(makeExecutionResult({ isLoading: false }));
    rerender(
      <MemoryRouter>
        <KioskProcedureDetailScreen />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('kiosk-observation-submit')).not.toBeDisabled();

    // Also accepts canonical UserID in the route param
    mockRouteUserId = 'I005';
    mockLocationState = {
      kioskUserHandoff: buildKioskUserHandoff(USER_6, 'I005', true),
    };
    mockUseUser.mockClear();
    rerender(
      <MemoryRouter>
        <KioskProcedureDetailScreen />
      </MemoryRouter>,
    );
    expect(mockUseUser).toHaveBeenCalledWith(undefined);
    expect(screen.getByText('合成利用者6 様')).toBeInTheDocument();
  });

  it('falls back to useUser(id) on direct access or mismatched runtimeSessionId', () => {
    mockUseUser.mockReturnValue({ data: null, status: 'loading', error: null });

    const { rerender } = render(
      <MemoryRouter>
        <KioskProcedureDetailScreen />
      </MemoryRouter>,
    );

    expect(mockUseUser).toHaveBeenCalledWith('6');
    expect(screen.getByText('読み込み中...')).toBeInTheDocument();

    mockUseUser.mockClear();
    mockLocationState = {
      kioskUserHandoff: {
        runtimeSessionId: `${getKioskRuntimeSessionId()}-stale-reload`,
        routeUserId: '6',
        user: USER_6,
      },
    };
    rerender(
      <MemoryRouter>
        <KioskProcedureDetailScreen />
      </MemoryRouter>,
    );

    expect(mockUseUser).toHaveBeenCalledWith('6');
    expect(screen.getByText('読み込み中...')).toBeInTheDocument();
  });

  it('rejects handoff missing required FullName, UserID, or positive Id fields and falls back to useUser(id)', () => {
    mockUseUser.mockReturnValue({ data: null, status: 'loading', error: null });

    const invalidUsers: Array<Partial<IUserMaster>> = [
      { Id: 6, UserID: 'I005', FullName: '' },
      { Id: 6, UserID: '', FullName: '合成利用者6' },
      { Id: 0, UserID: 'I005', FullName: '合成利用者6' },
    ];

    for (const invalidUser of invalidUsers) {
      mockUseUser.mockClear();
      mockLocationState = {
        kioskUserHandoff: {
          runtimeSessionId: getKioskRuntimeSessionId(),
          routeUserId: '6',
          user: invalidUser as IUserMaster,
        },
      };
      const { unmount } = render(
        <MemoryRouter>
          <KioskProcedureDetailScreen />
        </MemoryRouter>,
      );

      expect(mockUseUser).toHaveBeenCalledWith('6');
      expect(screen.getByText('読み込み中...')).toBeInTheDocument();
      unmount();
    }
  });

  it('never displays User 6 when switching route userId to 17 even if stale location.state holds User 6', () => {
    mockLocationState = {
      kioskUserHandoff: buildKioskUserHandoff(USER_6, '6', true),
    };
    mockUseExecutionRecord.mockReturnValue(makeExecutionResult({ isLoading: false }));

    const { rerender } = render(
      <MemoryRouter>
        <KioskProcedureDetailScreen />
      </MemoryRouter>,
    );
    expect(screen.getByText('合成利用者6 様')).toBeInTheDocument();

    // Navigate to User 17 while location.state still carries User 6's handoff
    mockRouteUserId = '17';
    mockUseUser.mockReturnValue({ data: USER_6, status: 'loading', error: null });
    rerender(
      <MemoryRouter>
        <KioskProcedureDetailScreen />
      </MemoryRouter>,
    );

    expect(mockUseUser).toHaveBeenCalledWith('17');
    expect(screen.queryByText('合成利用者6 様')).toBeNull();
    expect(screen.getByText('読み込み中...')).toBeInTheDocument();

    mockUseUser.mockReturnValue({ data: USER_17, status: 'success', error: null });
    rerender(
      <MemoryRouter>
        <KioskProcedureDetailScreen />
      </MemoryRouter>,
    );
    expect(screen.getByText('合成利用者17 様')).toBeInTheDocument();
  });

  it('buildKioskUserHandoff returns undefined when user freshness is unconfirmed or route userId does not match', () => {
    expect(buildKioskUserHandoff(USER_6, '6', false)).toBeUndefined();
    expect(buildKioskUserHandoff(USER_6, '17', true)).toBeUndefined();
    expect(buildKioskUserHandoff(USER_6, '', true)).toBeUndefined();
    expect(buildKioskUserHandoff(USER_6, '6', true)).toEqual({
      runtimeSessionId: getKioskRuntimeSessionId(),
      routeUserId: '6',
      user: USER_6,
    });
  });
});
