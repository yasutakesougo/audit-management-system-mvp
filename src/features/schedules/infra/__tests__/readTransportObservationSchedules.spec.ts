import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryScheduleRepository } from '../InMemoryScheduleRepository';
import { DataProviderScheduleRepository } from '../DataProviderScheduleRepository';
import type { IDataProvider } from '@/lib/data/dataProvider.interface';
import type { UseSP } from '@/lib/spClient';
import { readTransportObservationSchedules } from '../readTransportObservationSchedules';

const date = '2026-12-30';
const plan = { Id: 2, Title: '迎え送迎', EventDate: `${date}T08:00:00+09:00`, EndDate: `${date}T09:00:00+09:00`, ServiceType: 'transport', TargetUserId: 'U002', AssignedStaffId: null, VehicleId: '車両2', Status: 'Planned', Visibility: 'org' };
const scheduleFields = Object.keys(plan).filter(k => k !== 'Id');
const mockProvider = {} as IDataProvider;
function setup(rows: unknown[] = [plan]) {
  const getListFieldInternalNames = vi.fn(async (_list: string, _options: unknown) => new Set(scheduleFields));
  const listItems = vi.fn(async (_list: string, _options: unknown) => rows);
  const client = { getListFieldInternalNames, listItems } as unknown as UseSP;
  return { client, getListFieldInternalNames, listItems, repo: new DataProviderScheduleRepository({ provider: mockProvider }), signal: new AbortController().signal };
}

describe('transport observation schedule-owned authenticated read boundary', () => {
  beforeEach(() => vi.setSystemTime(new Date(`${date}T10:00:00+09:00`)));
  afterEach(() => vi.useRealTimers());
  it('reads complete projected exact JST day through authenticated GET helpers, no provision', async () => {
    const { client, repo, signal, listItems, getListFieldInternalNames } = setup();
    const result = await readTransportObservationSchedules(client, repo, 'sharepoint', date, signal);
    expect(result).toHaveLength(1); expect(result[0]).toMatchObject({ userId: 'U002', vehicleId: '車両2', status: 'Planned' });
    expect(getListFieldInternalNames).toHaveBeenCalledTimes(1);
    expect(getListFieldInternalNames).toHaveBeenCalledWith(expect.any(String), { requireComplete: true, signal });
    expect(listItems).toHaveBeenCalledTimes(1);
    const [, options] = listItems.mock.calls[0] as unknown as [string, { requireComplete: boolean; pageCap: number; filter: string }];
    expect(options.requireComplete).toBe(true); expect(options.pageCap).toBe(30);
    expect(options.filter).toContain('2026-12-29T15:00:00Z'); expect(options.filter).toContain('2026-12-30T15:00:00Z');
  });
  it('rejects missing driver schema and ambiguous columns before reading items', async () => {
    for (const fields of [scheduleFields.filter(x => x !== 'AssignedStaffId'), [...scheduleFields, 'Category']]) {
      const { client, repo, signal, getListFieldInternalNames, listItems } = setup();
      getListFieldInternalNames.mockResolvedValueOnce(new Set(fields));
      await expect(readTransportObservationSchedules(client, repo, 'sharepoint', date, signal)).rejects.toThrow();
      expect(listItems).not.toHaveBeenCalled();
    }
  });
  it('rejects partial projection, out-of-range returned rows and changed raw identity', async () => {
    const { VehicleId: _removed, ...partial } = plan;
    for (const rows of [[partial], [{ ...plan, TargetUserId: 'U-002' }], [{ ...plan, EventDate: '2026-12-29T14:59:59Z', EndDate: '2026-12-29T15:01:00Z' }], [{ ...plan, EventDate: '2026-12-30T15:00:00Z', EndDate: '2026-12-30T15:01:00Z' }]]) {
      const { client, repo, signal } = setup(rows);
      await expect(readTransportObservationSchedules(client, repo, 'sharepoint', date, signal)).rejects.toThrow();
    }
  });
  it('preserves read failure and rejects provider mismatch without any authenticated read', async () => {
    const { client, repo, signal, listItems, getListFieldInternalNames } = setup();
    await expect(readTransportObservationSchedules(client, repo, 'fixture', date, signal)).rejects.toThrow();
    expect(listItems).not.toHaveBeenCalled(); expect(getListFieldInternalNames).not.toHaveBeenCalled();
    listItems.mockRejectedValueOnce(new Error('404'));
    await expect(readTransportObservationSchedules(client, repo, 'sharepoint', date, signal)).rejects.toThrow('404');
  });
  it('genuine empty read differs from failure', async () => {
    const { client, repo, signal } = setup([]);
    expect(await readTransportObservationSchedules(client, repo, 'sharepoint', date, signal)).toEqual([]);
  });
  it('fixture malformed cannot fall back to a clean demo result', async () => {
    const { client, signal, listItems, getListFieldInternalNames } = setup([]);
    const repo = new InMemoryScheduleRepository({ items: [] });
    window.localStorage.setItem('e2e:schedules.v1', '{invalid');
    try { await expect(readTransportObservationSchedules(client, repo, 'fixture', date, signal)).rejects.toThrow(); }
    finally { window.localStorage.removeItem('e2e:schedules.v1'); }
    expect(listItems).not.toHaveBeenCalled(); expect(getListFieldInternalNames).not.toHaveBeenCalled();
  });
});
