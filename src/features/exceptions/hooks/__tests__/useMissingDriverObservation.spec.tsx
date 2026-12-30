import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MissingDriverObservation } from '../../domain/missingDriverObservation';
const mocks = vi.hoisted(() => ({ sp: {}, repo: {}, read: vi.fn() }));
vi.mock('@/lib/spClient', () => ({ useSP: () => mocks.sp }));
vi.mock('@/features/schedules/repositoryFactory', () => ({ useScheduleRepository: () => mocks.repo }));
vi.mock('@/lib/data/createDataProvider', () => ({ getActiveProviderType: () => 'memory' }));
vi.mock('@/lib/env', async importOriginal => ({ ...await importOriginal<object>(), isSchedulesFeatureEnabled: () => true, shouldSkipSharePoint: () => true, shouldSkipLogin: () => true }));
vi.mock('../../infra/readMissingDriverObservation', () => ({ readMissingDriverObservation: mocks.read }));
import { useMissingDriverObservation } from '../useMissingDriverObservation';
const ready: MissingDriverObservation = { status: 'ready', items: [] };
function deferred() { let resolve!: (v: MissingDriverObservation) => void; const promise = new Promise<MissingDriverObservation>(r => { resolve = r; }); return { promise, resolve }; }
describe('display-only missing-driver date/read state', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-30T14:59:00Z')); mocks.read.mockReset(); });
  afterEach(() => vi.useRealTimers());
  it('does not publish an old pending response after JST date change', async () => {
    const old = deferred(), next = deferred(); mocks.read.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    const { result } = renderHook(() => useMissingDriverObservation());
    expect(result.current.status).toBe('loading');
    const oldSignal = mocks.read.mock.calls[0][4] as AbortSignal;
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    expect(oldSignal.aborted).toBe(true); expect(mocks.read.mock.calls[1][3]).toBe('2026-12-31');
    await act(async () => { old.resolve(ready); }); expect(result.current.status).toBe('loading');
    await act(async () => { next.resolve(ready); }); expect(result.current.status).toBe('ready');
  });
  it('failure and expired observations cannot be classified as a clean board', async () => {
    vi.setSystemTime(new Date('2026-12-30T01:00:00Z'));
    mocks.read.mockRejectedValueOnce(new Error('incomplete')).mockResolvedValueOnce(ready);
    const { result } = renderHook(() => useMissingDriverObservation());
    await act(async () => {}); expect(result.current.status).toBe('error');
    act(() => result.current.refresh()); await act(async () => {}); expect(result.current.status).toBe('ready');
    await act(async () => { await vi.advanceTimersByTimeAsync(121_000); }); expect(result.current.status).toBe('unknown');
  });
});
