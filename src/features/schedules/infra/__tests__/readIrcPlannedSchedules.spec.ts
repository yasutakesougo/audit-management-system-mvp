import { describe, expect, it, vi } from 'vitest';
import { readIrcPlannedSchedules } from '../readIrcPlannedSchedules';
import type { ObservationReadClient } from '@/lib/sp/strictObservationRead';

const names = ['Id', 'Title', 'EventDate', 'EndDate', 'AssignedStaffId', 'Status', 'Visibility'];
const row = { Id: 101, Title: '公開 A', EventDate: '2026-12-29T14:00:00Z', EndDate: '2026-12-30T16:00:00Z', AssignedStaffId: 'S-001', Status: 'Planned', Visibility: 'org' };
function fixture(rows: unknown[], schema = names) {
  const client = { getListFieldInternalNames: vi.fn().mockResolvedValue(new Set(schema)), listItems: vi.fn().mockResolvedValue(rows) };
  const signal = new AbortController().signal;
  return { client, signal, read: () => readIrcPlannedSchedules(client as unknown as ObservationReadClient, '2026-12-30', signal) };
}
describe('IRC planned schedules strict observation', () => {
  it('bounds GET to org planned overlap, clips at JST day boundaries', async () => {
    const f = fixture([row]);
    expect(await f.read()).toEqual([{ id: 101, title: '公開 A', staffId: 'S-001', start: Date.parse('2026-12-29T15:00:00Z'), end: Date.parse('2026-12-30T15:00:00Z') }]);
    expect(f.client.listItems).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ select: names, requireComplete: true, signal: f.signal }));
    const options = f.client.listItems.mock.calls[0][1];
    expect(options.filter).toContain("Visibility eq 'org'");
    expect(options.filter).toContain("Status eq 'Planned'");
    expect(options.filter).toContain('EventDate lt');
    expect(options.filter).toContain('EndDate gt');
    expect(options.filter).toContain('2026-12-30T15:00:00');
    expect(options.filter).toContain('2026-12-29T15:00:00');
  });
  it('accepts complete zero', async () => { expect(await fixture([]).read()).toEqual([]); });
  it.each([
    { Visibility: 'private' }, { Visibility: 'team' }, { Visibility: null }, { Status: 'Cancelled' },
    { EventDate: '2026-02-30T00:00:00Z' }, { EventDate: '2026-12-30T00:00:00' },
    { EndDate: row.EventDate }, { AssignedStaffId: null }, { Title: undefined }, { Id: '101' },
    { EventDate: '2026-12-30T15:00:00Z' }, { EndDate: '2026-12-29T15:00:00Z' },
  ])('rejects out-of-contract or incomplete row %#', async patch => {
    await expect(fixture([{ ...row, ...patch }]).read()).rejects.toThrow();
  });
  it('rejects duplicate IDs and alias schema / failed GET', async () => {
    await expect(fixture([row, { ...row, Title: '別' }]).read()).rejects.toThrow();
    const bad = fixture([row], names.map(n => n === 'EventDate' ? 'Start' : n));
    await expect(bad.read()).rejects.toThrow();
    expect(bad.client.listItems).not.toHaveBeenCalled();
    const fail = fixture([]); fail.client.listItems.mockRejectedValue(new Error('500'));
    await expect(fail.read()).rejects.toThrow();
  });
});
