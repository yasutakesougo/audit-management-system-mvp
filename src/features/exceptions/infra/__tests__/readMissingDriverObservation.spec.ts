import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryScheduleRepository } from '@/features/schedules/infra/InMemoryScheduleRepository';
import { DataProviderScheduleRepository } from '@/features/schedules/infra/DataProviderScheduleRepository';
import type { IDataProvider } from '@/lib/data/dataProvider.interface';
import type { UseSP } from '@/lib/spClient';
import { readMissingDriverObservation } from '../readMissingDriverObservation';

const date = '2026-12-30';
const plan = { Id: 2, Title: '迎え送迎', EventDate: `${date}T08:00:00+09:00`, EndDate: `${date}T09:00:00+09:00`, ServiceType: 'transport', TargetUserId: 'U002', AssignedStaffId: null, VehicleId: '車両2', Status: 'Planned', Visibility: 'org' };
const logFields = ['UserCode', 'RecordDate', 'Direction', 'Status'];
const scheduleFields = Object.keys(plan).filter(k => k !== 'Id');
const mockProvider = {} as IDataProvider;
function setup(rows: unknown[] = [plan], logs: unknown[] = []) {
  const getListFieldInternalNames = vi.fn(async (list: string) => new Set(list === 'Transport_Log' ? logFields : scheduleFields));
  const listItems = vi.fn(async (list: string) => list === 'Transport_Log' ? logs : rows);
  const client = { getListFieldInternalNames, listItems } as unknown as UseSP;
  return { client, getListFieldInternalNames, listItems, repo: new DataProviderScheduleRepository({ provider: mockProvider }), signal: new AbortController().signal };
}

describe('missing-driver authenticated read-only adapter', () => {
  beforeEach(() => vi.setSystemTime(new Date(`${date}T10:00:00+09:00`)));
  afterEach(() => vi.useRealTimers());
  it('reads complete projected date ranges through authenticated GET helpers only', async () => {
    const { client, repo, signal, listItems } = setup();
    const result = await readMissingDriverObservation(client, repo, 'sharepoint', date, signal);
    expect(result.status).toBe('ready'); expect(result.items).toHaveLength(2);
    expect(result.items[1].actionPath).toBe('/today?highlight=U002&direction=to');
    expect(listItems).toHaveBeenCalledTimes(2);
    for (const [list, options] of listItems.mock.calls as unknown as Array<[string, { requireComplete: boolean; pageCap: number; filter: string }]>) {
      expect(options.requireComplete).toBe(true); expect(options.pageCap).toBe(30); if (list === 'Transport_Log') expect(options.filter).toContain(date);
      else { expect(options.filter).toContain('2026-12-29T15:00:00Z'); expect(options.filter).toContain('2026-12-30T15:00:00Z'); }
    }
  });
  it('rejects missing driver schema rather than treating it as unassigned', async () => {
    const { client, repo, signal, getListFieldInternalNames } = setup();
    getListFieldInternalNames.mockImplementation(async list => new Set(list === 'Transport_Log' ? logFields : scheduleFields.filter(x => x !== 'AssignedStaffId')));
    await expect(readMissingDriverObservation(client, repo, 'sharepoint', date, signal)).rejects.toThrow();
  });
  it('rejects partial projection and invalid transport status/logs', async () => {
    const { VehicleId: _removed, ...partial } = plan;
    const { client, repo, signal } = setup([partial]);
    await expect(readMissingDriverObservation(client, repo, 'sharepoint', date, signal)).rejects.toThrow();
    const bad = setup([plan], [{ UserCode: 'U002', RecordDate: date, Direction: 'unknown', Status: 'pending' }]);
    await expect(readMissingDriverObservation(bad.client, bad.repo, 'sharepoint', date, bad.signal)).rejects.toThrow();
  });
  it('rejects a real raw user ID that changes under legacy normalization', async () => {
    const { client, repo, signal } = setup([{ ...plan, TargetUserId: 'U-002' }]);
    await expect(readMissingDriverObservation(client, repo, 'sharepoint', date, signal)).rejects.toThrow();
  });
  it('rejects distinct ambiguous source fields rather than guessing a projection', async () => {
    const { client, repo, signal, getListFieldInternalNames } = setup();
    getListFieldInternalNames.mockImplementation(async list => new Set(list === 'Transport_Log' ? logFields : [...scheduleFields, 'Category']));
    await expect(readMissingDriverObservation(client, repo, 'sharepoint', date, signal)).rejects.toThrow();
  });
  it('preserves actual read failure, and rejects provider mismatch', async () => {
    const { client, repo, signal, listItems } = setup(); listItems.mockRejectedValueOnce(new Error('404'));
    await expect(readMissingDriverObservation(client, repo, 'sharepoint', date, signal)).rejects.toThrow('404');
    await expect(readMissingDriverObservation(client, repo, 'fixture', date, signal)).rejects.toThrow();
  });
  it('genuine empty read differs from failure', async () => {
    const { client, repo, signal } = setup([]);
    expect(await readMissingDriverObservation(client, repo, 'sharepoint', date, signal)).toEqual({ status: 'ready', items: [] });
  });
  it('fixture seed malformed cannot fall back to a clean demo result', async () => {
    const { client, signal } = setup([]);
    const repo = new InMemoryScheduleRepository({ items: [] });
    window.localStorage.setItem('e2e:schedules.v1', '{invalid');
    try { await expect(readMissingDriverObservation(client, repo, 'fixture', date, signal)).rejects.toThrow(); }
    finally { window.localStorage.removeItem('e2e:schedules.v1'); }
  });
});
