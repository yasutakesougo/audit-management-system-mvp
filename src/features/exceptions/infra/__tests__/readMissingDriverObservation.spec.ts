import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduleRepository } from '@/features/schedules';
import type { UseSP } from '@/lib/spClient';
import { readMissingDriverObservation } from '../readMissingDriverObservation';

const readSchedules = vi.hoisted(() => vi.fn());
vi.mock('@/features/schedules', () => ({ readTransportObservationSchedules: readSchedules }));
const date = '2026-12-30';
const plan = { id: '2', title: '迎え送迎', start: `${date}T08:00:00+09:00`, end: `${date}T09:00:00+09:00`, serviceType: 'transport', userId: 'U002', assignedStaffId: null, vehicleId: '車両2', status: 'Planned', visibility: 'org' };
const logFields = ['UserCode', 'RecordDate', 'Direction', 'Status'];
function setup(logs: unknown[] = []) {
  const getListFieldInternalNames = vi.fn(async (_list: string, _options: unknown) => new Set(logFields));
  const listItems = vi.fn(async (_list: string, _options: unknown) => logs);
  const client = { getListFieldInternalNames, listItems } as unknown as UseSP;
  return { client, getListFieldInternalNames, listItems, repo: {} as ScheduleRepository, signal: new AbortController().signal };
}

describe('missing-driver observation composes schedule-owned read and strict log read', () => {
  beforeEach(() => { vi.setSystemTime(new Date(`${date}T10:00:00+09:00`)); readSchedules.mockReset().mockResolvedValue([plan]); });
  afterEach(() => vi.useRealTimers());
  it('uses the schedule read boundary and complete projected log only, exact CTA', async () => {
    const { client, repo, signal, listItems, getListFieldInternalNames } = setup();
    const result = await readMissingDriverObservation(client, repo, 'sharepoint', date, signal);
    expect(result.status).toBe('ready'); expect(result.items).toHaveLength(2);
    expect(result.items[1].actionPath).toBe('/today?highlight=U002&direction=to');
    expect(readSchedules).toHaveBeenCalledWith(client, repo, 'sharepoint', date, signal);
    expect(getListFieldInternalNames).toHaveBeenCalledWith('Transport_Log', { requireComplete: true, signal });
    expect(listItems).toHaveBeenCalledTimes(1);
    const [, options] = listItems.mock.calls[0] as unknown as [string, { requireComplete: boolean; pageCap: number; filter: string }];
    expect(options.requireComplete).toBe(true); expect(options.pageCap).toBe(30); expect(options.filter).toContain(date);
  });
  it('never reads logs when the schedule boundary rejects provider or completeness', async () => {
    const { client, repo, signal, listItems, getListFieldInternalNames } = setup();
    readSchedules.mockRejectedValueOnce(new Error('Incomplete schedule'));
    await expect(readMissingDriverObservation(client, repo, 'sharepoint', date, signal)).rejects.toThrow('Incomplete schedule');
    expect(listItems).not.toHaveBeenCalled(); expect(getListFieldInternalNames).not.toHaveBeenCalled();
  });
  it('rejects incomplete log projection and invalid directions or dates', async () => {
    for (const log of [{ UserCode: 'U002', RecordDate: date, Direction: 'unknown', Status: 'pending' }, { UserCode: 'U002', RecordDate: date, Direction: 'to' }, { UserCode: 'U002', RecordDate: '2026-12-29', Direction: 'to', Status: 'pending' }]) {
      const { client, repo, signal } = setup([log]);
      await expect(readMissingDriverObservation(client, repo, 'sharepoint', date, signal)).rejects.toThrow();
    }
  });
  it('preserves actual log read failure; genuine empty read differs from failure', async () => {
    const { client, repo, signal, listItems } = setup(); listItems.mockRejectedValueOnce(new Error('404'));
    await expect(readMissingDriverObservation(client, repo, 'sharepoint', date, signal)).rejects.toThrow('404');
    readSchedules.mockResolvedValueOnce([]);
    expect(await readMissingDriverObservation(client, repo, 'sharepoint', date, signal)).toEqual({ status: 'ready', items: [] });
  });
  it('fixture reads mocked explicit fields without schema discovery', async () => {
    const { client, repo, signal, listItems, getListFieldInternalNames } = setup();
    expect((await readMissingDriverObservation(client, repo, 'fixture', date, signal)).items).toHaveLength(2);
    expect(readSchedules).toHaveBeenCalledWith(client, repo, 'fixture', date, signal);
    expect(getListFieldInternalNames).not.toHaveBeenCalled();
    expect(listItems).toHaveBeenCalledTimes(1);
  });
});
