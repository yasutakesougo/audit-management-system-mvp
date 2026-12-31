import { renderHook, waitFor, act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useIrcReadOnlyObservation } from '../useIrcReadOnlyObservation';
import type { IrcStaffReadClient } from '@/features/staff';

const mocks = vi.hoisted(() => ({ staff: vi.fn(), plans: vi.fn() }));
vi.mock('@/features/staff', () => ({ readIrcStaffLanes: mocks.staff }));
vi.mock('@/features/schedules', () => ({ readIrcPlannedSchedules: mocks.plans }));
const client = {} as IrcStaffReadClient;
const day = '2026-12-30';
const lane = { id: 'S-001', title: '田中 太郎' };
const plan = { id: 101, staffId: 'S-001', title: '計画', start: 1, end: 2 };
beforeEach(() => { vi.resetAllMocks(); mocks.staff.mockResolvedValue([lane]); mocks.plans.mockResolvedValue([plan]); });

describe('IRC independent feed state', () => {
  it('publishes matching complete data', async () => {
    const { result } = renderHook(() => useIrcReadOnlyObservation(client, day, 'fixture'));
    await waitFor(() => expect(result.current.plans).toEqual({ status: 'ready', items: [plan] }));
    expect(result.current.staff.items).toEqual([lane]);
  });
  it('plan GET failure preserves confirmed lanes', async () => {
    mocks.plans.mockRejectedValue(new Error('500'));
    const { result } = renderHook(() => useIrcReadOnlyObservation(client, day, 'fixture'));
    await waitFor(() => expect(result.current.staff.status).toBe('ready'));
    expect(result.current.plans).toEqual({ status: 'unknown', items: [] });
  });
  it('staff failure does not disclose plan titles', async () => {
    mocks.staff.mockRejectedValue(new Error('500'));
    const { result } = renderHook(() => useIrcReadOnlyObservation(client, day, 'fixture'));
    await waitFor(() => expect(result.current.staff.status).toBe('unknown'));
    expect(result.current.plans).toEqual({ status: 'unknown', items: [] });
  });
  it('rejects unmatched exact staff code rather than inventing join', async () => {
    mocks.plans.mockResolvedValue([{ ...plan, staffId: 'S001' }]);
    const { result } = renderHook(() => useIrcReadOnlyObservation(client, day, 'fixture'));
    await waitFor(() => expect(result.current.staff.status).toBe('ready'));
    expect(result.current.plans).toEqual({ status: 'unknown', items: [] });
  });
  it('complete empty is not unknown', async () => {
    mocks.staff.mockResolvedValue([]); mocks.plans.mockResolvedValue([]);
    const { result } = renderHook(() => useIrcReadOnlyObservation(client, day, 'fixture'));
    await waitFor(() => expect(result.current.plans).toEqual({ status: 'ready', items: [] }));
    expect(result.current.staff).toEqual({ status: 'ready', items: [] });
  });
  it('unavailable provenance causes no requests', () => {
    const { result } = renderHook(() => useIrcReadOnlyObservation(client, day, 'unavailable'));
    expect(result.current.staff.status).toBe('unknown');
    expect(mocks.staff).not.toHaveBeenCalled(); expect(mocks.plans).not.toHaveBeenCalled();
  });
  it('does not return stale plans when date changes during reading', async () => {
    let release: (rows: unknown[]) => void = () => {};
    mocks.plans.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    mocks.plans.mockResolvedValueOnce([]);
    const { result, rerender } = renderHook(({ selected }) => useIrcReadOnlyObservation(client, selected, 'fixture'), { initialProps: { selected: day } });
    await waitFor(() => expect(mocks.plans).toHaveBeenCalledTimes(1));
    const firstSignal = mocks.plans.mock.calls[0][2] as AbortSignal;
    rerender({ selected: '2026-12-31' });
    await waitFor(() => expect(result.current.plans).toEqual({ status: 'ready', items: [] }));
    expect(firstSignal.aborted).toBe(true);
    await act(async () => { release([plan]); });
    expect(result.current.plans).toEqual({ status: 'ready', items: [] });
  });
});

describe('IRC source generation', () => {
  it('hides old ready lanes and plans on the very first render of a new client, even same day and mode', async () => {
    const clientB = {} as IrcStaffReadClient;
    const rendered: { current: ReturnType<typeof useIrcReadOnlyObservation> }[] = [];
    const { result, rerender } = renderHook(({ source }) => {
      const current = useIrcReadOnlyObservation(source, day, 'fixture');
      rendered.push({ current });
      return current;
    }, { initialProps: { source: client } });
    await waitFor(() => expect(result.current.plans.status).toBe('ready'));
    mocks.staff.mockImplementation(() => new Promise(() => {}));
    mocks.plans.mockImplementation(() => new Promise(() => {}));
    rendered.length = 0;
    rerender({ source: clientB });
    expect(rendered[0].current.staff.items).toEqual([]);
    expect(rendered[0].current.plans.items).toEqual([]);
  });
  it('never revives delayed old A generation when switching A→B→A', async () => {
    const clientB = {} as IrcStaffReadClient;
    let oldA: (v: unknown[]) => void = () => {};
    let oldB: (v: unknown[]) => void = () => {};
    mocks.staff.mockResolvedValue([lane]);
    mocks.plans.mockImplementationOnce(() => new Promise(resolve => { oldA = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { oldB = resolve; }))
      .mockResolvedValueOnce([]);
    const { result, rerender } = renderHook(({ source }) => useIrcReadOnlyObservation(source, day, 'fixture'), { initialProps: { source: client } });
    await waitFor(() => expect(mocks.plans).toHaveBeenCalledTimes(1));
    rerender({ source: clientB });
    await waitFor(() => expect(mocks.plans).toHaveBeenCalledTimes(2));
    rerender({ source: client });
    await waitFor(() => expect(result.current.plans).toEqual({ status: 'ready', items: [] }));
    expect((mocks.plans.mock.calls[0][2] as AbortSignal).aborted).toBe(true);
    expect((mocks.plans.mock.calls[1][2] as AbortSignal).aborted).toBe(true);
    await act(async () => { oldA([plan]); oldB([plan]); });
    expect(result.current.plans).toEqual({ status: 'ready', items: [] });
  });
});

const env = vi.hoisted(() => ({ site: '', list: '' }));
vi.mock('@/lib/env', async original => {
  const actual = await original<typeof import('@/lib/env')>();
  return { ...actual, readEnv: (key: string, fallback?: string) => key === 'VITE_SP_SITE_RELATIVE' ? env.site : key === 'VITE_SP_LIST_STAFF' ? env.list : actual.readEnv(key, fallback) };
});
it('list identity change on same client immediately hides old result and starts fresh reads', async () => {
  const observed: ReturnType<typeof useIrcReadOnlyObservation>[] = [];
  const { result, rerender } = renderHook(() => {
    const current = useIrcReadOnlyObservation(client, day, 'fixture'); observed.push(current); return current;
  });
  await waitFor(() => expect(result.current.plans.status).toBe('ready'));
  mocks.staff.mockResolvedValue([]); mocks.plans.mockResolvedValue([]);
  try {
    env.list = 'New_Staff'; observed.length = 0; rerender();
    expect(observed[0].staff.items).toEqual([]); expect(observed[0].plans.items).toEqual([]);
    await waitFor(() => expect(result.current.plans).toEqual({ status: 'ready', items: [] }));
    expect(mocks.staff).toHaveBeenCalledTimes(2); expect(mocks.plans).toHaveBeenCalledTimes(2);
  } finally { env.list = ''; }
});
it('endpoint change on same captured client is HOLD, new client establishes fresh source', async () => {
  const newClient = {} as IrcStaffReadClient;
  const { result, rerender } = renderHook(({ source }) => useIrcReadOnlyObservation(source, day, 'fixture'), { initialProps: { source: client } });
  await waitFor(() => expect(result.current.plans.status).toBe('ready'));
  try {
    env.site = '/sites/Other'; rerender({ source: client });
    expect(result.current.staff).toEqual({ status: 'unknown', items: [] });
    expect(result.current.plans).toEqual({ status: 'unknown', items: [] });
    expect(mocks.staff).toHaveBeenCalledTimes(1);
    mocks.staff.mockResolvedValue([]); mocks.plans.mockResolvedValue([]);
    rerender({ source: newClient });
    await waitFor(() => expect(result.current.plans).toEqual({ status: 'ready', items: [] }));
    expect(mocks.staff).toHaveBeenCalledTimes(2);
  } finally { env.site = ''; }
});
