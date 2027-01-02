import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpFetchFn } from '@/lib/sp/spLists';

const envState = {
  isDev: false,
  isTestMode: false,
  isForceDemoEnabled: false,
  isDemoModeEnabled: false,
  shouldSkipLogin: false,
  forceSharePoint: false,
  dataProvider: undefined as string | undefined,
  e2e: false,
};

vi.mock('@/lib/env', () => ({
  getAppConfig: () => ({ isDev: envState.isDev }),
  isDemoModeEnabled: () => envState.isDemoModeEnabled,
  isForceDemoEnabled: () => envState.isForceDemoEnabled,
  isTestMode: () => envState.isTestMode,
  shouldSkipLogin: () => envState.shouldSkipLogin,
  readBool: (key: string, fallback = false) => {
    if (key === 'VITE_FORCE_SHAREPOINT') return envState.forceSharePoint;
    if (key === 'VITE_E2E') return envState.e2e;
    return fallback;
  },
  readOptionalEnv: (key: string) => (key === 'VITE_DATA_PROVIDER' ? envState.dataProvider : undefined),
}));

import { getCurrentExecutionRepositoryKind, getExecutionRepository } from '../executionRepositoryFactory';

describe('executionRepositoryFactory', () => {
  beforeEach(() => {
    envState.isDev = false;
    envState.isTestMode = false;
    envState.isForceDemoEnabled = false;
    envState.isDemoModeEnabled = false;
    envState.shouldSkipLogin = false;
    envState.forceSharePoint = false;
    envState.dataProvider = undefined;
    envState.e2e = false;
    window.history.pushState({}, '', '/');
  });

  it('uses local in kiosk runtime when skipLogin is true', () => {
    envState.shouldSkipLogin = true;
    window.history.pushState({}, '', '/kiosk/users/6/procedures');

    expect(getCurrentExecutionRepositoryKind()).toBe('local');
  });

  it('respects local provider hint outside kiosk runtime', () => {
    envState.dataProvider = 'local';
    window.history.pushState({}, '', '/daily/activity');

    expect(getCurrentExecutionRepositoryKind()).toBe('local');
  });

  it('forces sharepoint when VITE_FORCE_SHAREPOINT is true', () => {
    envState.forceSharePoint = true;
    envState.dataProvider = 'local';

    expect(getCurrentExecutionRepositoryKind()).toBe('sharepoint');
  });

  it('respects local/memory provider hint in kiosk runtime during e2e', () => {
    envState.e2e = true;
    envState.dataProvider = 'memory';
    window.history.pushState({}, '', '/kiosk/users/10/procedures/0');

    expect(getCurrentExecutionRepositoryKind()).toBe('local');
  });

  it('uses local provider in kiosk runtime during local development', () => {
    envState.isDev = true;
    window.history.pushState({}, '', '/kiosk/users/6/procedures');

    expect(getCurrentExecutionRepositoryKind()).toBe('local');
  });

  it('uses local provider in kiosk runtime during demo mode', () => {
    envState.isDemoModeEnabled = true;
    window.history.pushState({}, '', '/kiosk/users/6/procedures');

    expect(getCurrentExecutionRepositoryKind()).toBe('local');
  });

  it('respects sharepoint provider hint in kiosk runtime during local development', () => {
    envState.isDev = true;
    envState.dataProvider = 'sharepoint';
    window.history.pushState({}, '', '/kiosk/users/6/procedures');

    expect(getCurrentExecutionRepositoryKind()).toBe('sharepoint');
  });

  it('forces sharepoint in kiosk runtime when local/memory provider hint is detected in production', () => {
    envState.dataProvider = 'memory';
    window.history.pushState({}, '', '/kiosk/users/6/procedures');

    expect(getCurrentExecutionRepositoryKind()).toBe('sharepoint');
  });

  it('leaves the local repository on the per-record API', async () => {
    envState.dataProvider = 'local';
    const store = {
      getRecords: vi.fn(() => []),
      getRecord: vi.fn(() => undefined),
      upsertRecord: vi.fn(),
      deleteRecord: vi.fn(),
      getCompletionRate: vi.fn(() => ({ completed: 0, triggered: 0, rate: 0 })),
      getRecordsInRange: vi.fn(() => []),
    };

    const repo = getExecutionRepository(store);
    expect(repo.getRecordForCandidates).toBeUndefined();
    await expect(repo.getRecord('2026-05-07', 'user-1', 'slot-1')).resolves.toBeUndefined();
    expect(store.getRecord).toHaveBeenCalledTimes(1);
    expect(store.getRecord).toHaveBeenCalledWith('2026-05-07', 'user-1', 'slot-1');
    await repo.upsertRecord({
      id: '2026-05-07-user-1-slot-1',
      date: '2026-05-07',
      userId: 'user-1',
      scheduleItemId: 'slot-1',
      status: 'completed',
      memo: '',
      recordedAt: '2026-05-07T00:00:00.000Z',
      recordedBy: '',
      triggeredBipIds: [],
    });
    expect(store.upsertRecord).toHaveBeenCalledTimes(1);
    await repo.deleteRecord('2026-05-07', 'user-1', 'slot-1');
    expect(store.deleteRecord).toHaveBeenCalledTimes(1);
  });

  it('forwards batched lookup through the sharepoint adapter', async () => {
    envState.forceSharePoint = true;
    const spFetch = vi.fn<SpFetchFn>(async (url) => {
      const decoded = decodeURIComponent(String(url));
      if (decoded.includes('$filter=') && decoded.includes('ID gt')) {
        return new Response(JSON.stringify({ value: [] }), { status: 200, statusText: 'OK' });
      }
      return new Response(JSON.stringify({ value: [] }), { status: 200, statusText: 'OK' });
    });
    const getFields = vi.fn(async () => new Set([
      'Title',
      'RecordDate',
      'Parent_x0020_ID',
      'User_x0020_ID',
      'Status',
      'Payload',
      'Recorded_x0020_At',
      'RowNo',
    ]));

    const repo = getExecutionRepository(undefined, spFetch, getFields);
    expect(typeof repo.getRecordForCandidates).toBe('function');
    expect(typeof repo.classifyExecutionCandidates).toBe('function');
    await expect(repo.getRecordForCandidates?.('2026-05-07', ['person-a', 'person-b'], ['aa', 'bb']))
      .resolves.toBeUndefined();

    const parentReads = spFetch.mock.calls
      .map(([url]) => decodeURIComponent(String(url)))
      .filter((url) => url.includes('SupportRecord_Daily') && url.includes('ID gt 0') && url.includes('RecordDate'));
    expect(parentReads).toHaveLength(1);
    expect(repo.getRecord).toEqual(expect.any(Function));
    expect(repo.upsertRecord).toEqual(expect.any(Function));
    expect(repo.deleteRecord).toEqual(expect.any(Function));
  });

  it('returns only the requested user from the local complete range', async () => {
    envState.dataProvider = 'local';
    const store = {
      getRecords: vi.fn(() => []),
      getRecord: vi.fn(() => undefined),
      upsertRecord: vi.fn(),
      deleteRecord: vi.fn(),
      getCompletionRate: vi.fn(() => ({ completed: 0, triggered: 0, rate: 0 })),
      getRecordsInRange: vi.fn(() => [
        {
          id: '2026-12-02-U001-slot-1',
          date: '2026-12-02',
          userId: 'U001',
          scheduleItemId: 'slot-1',
          status: 'completed' as const,
          memo: '',
          recordedAt: '2026-12-02T00:00:00.000Z',
          recordedBy: '',
          triggeredBipIds: [],
        },
        {
          id: '2026-12-03-U002-slot-1',
          date: '2026-12-03',
          userId: 'U002',
          scheduleItemId: 'slot-1',
          status: 'completed' as const,
          memo: '',
          recordedAt: '2026-12-03T00:00:00.000Z',
          recordedBy: '',
          triggeredBipIds: [],
        },
      ]),
    };

    const repo = getExecutionRepository(store);
    await expect(repo.getCompleteRecordsInRange?.('U001', '2026-12-01', '2026-12-31')).resolves.toEqual([
      expect.objectContaining({ userId: 'U001', date: '2026-12-02' }),
    ]);
    const controller = new AbortController();
    controller.abort();
    await expect(repo.getCompleteRecordsInRange?.('U001', '2026-12-01', '2026-12-31', controller.signal))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(store.getRecordsInRange).toHaveBeenCalledTimes(1);
  });

  it('keeps a prior-month local record saved later and drops dates that are not real', async () => {
    envState.dataProvider = 'local';
    const store = {
      getRecords: vi.fn(() => []),
      getRecord: vi.fn(() => undefined),
      upsertRecord: vi.fn(),
      deleteRecord: vi.fn(),
      getCompletionRate: vi.fn(() => ({ completed: 0, triggered: 0, rate: 0 })),
      getRecordsInRange: vi.fn(() => [
        {
          id: '2024-02-29-U001-slot-1',
          date: '2026-12-01',
          userId: 'U001',
          scheduleItemId: 'slot-1',
          status: 'completed' as const,
          memo: '',
          recordedAt: '2026-12-01T00:00:00.000Z',
          recordedBy: '',
          triggeredBipIds: [],
        },
        {
          id: '2025-02-29-U001-slot-2',
          date: '2025-02-28',
          userId: 'U001',
          scheduleItemId: 'slot-2',
          status: 'completed' as const,
          memo: '',
          recordedAt: '2025-02-28T00:00:00.000Z',
          recordedBy: '',
          triggeredBipIds: [],
        },
        {
          id: '2026-11-30-U001-slot-3',
          date: '2026-12-01',
          userId: 'U001',
          scheduleItemId: 'slot-3',
          status: 'completed' as const,
          memo: '',
          recordedAt: '2026-12-01T00:00:00.000Z',
          recordedBy: '',
          triggeredBipIds: [],
        },
        {
          id: 'short',
          date: '2024-02-29',
          userId: 'U001',
          scheduleItemId: 'slot-4',
          status: 'completed' as const,
          memo: '',
          recordedAt: '2024-02-29T00:00:00.000Z',
          recordedBy: '',
          triggeredBipIds: [],
        },
      ]),
    };

    const repo = getExecutionRepository(store);
    await expect(repo.getCompleteRecordsInRange?.('U001', '2024-02-01', '2024-02-29')).resolves.toEqual([
      expect.objectContaining({ id: '2024-02-29-U001-slot-1', date: '2024-02-29' }),
    ]);
    await expect(repo.getCompleteRecordsInRange?.('U001', '2026-11-01', '2026-11-30')).resolves.toEqual([
      expect.objectContaining({ id: '2026-11-30-U001-slot-3', date: '2026-11-30' }),
    ]);
    await expect(repo.getCompleteRecordsInRange?.('U001', '2026-12-01', '2026-12-31')).resolves.toEqual([]);
  });
});
