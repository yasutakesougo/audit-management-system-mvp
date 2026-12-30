import { describe, expect, it } from 'vitest';
import { observeMissingDriver } from '../missingDriverObservation';
import type { ObservationTransportLog } from '../missingDriverObservation';
import { inferTransportDirections, isTransportScheduleRow, jstCalendarDateKey } from '@/features/today';
const classification = { inferTransportDirections, isTransportScheduleRow, jstCalendarDateKey };

const today = '2026-12-30';
const observedAt = '2026-12-30T01:00:00.000Z';
const row = (userId = 'U-002', overrides: Record<string, unknown> = {}) => ({
  id: `row-${userId}`, title: '迎え送迎', serviceType: 'transport', userId, userName: userId,
  start: `${today}T08:30:00+09:00`, end: `${today}T09:00:00+09:00`,
  vehicleId: '車両2', status: 'Planned', ...overrides,
});
const observe = (rows: unknown, logs: ObservationTransportLog[] = []) => observeMissingDriver(rows, logs, today, observedAt, classification);

describe('planned missing-driver observation', () => {
  it('keeps positive exact parent and U-002/to/vehicle2 child and CTA', () => {
    const result = observe([row()]);
    expect(result.status).toBe('ready');
    expect(result.items).toHaveLength(2);
    const [parent, child] = result.items;
    expect(parent.id).toBe(`transport-transport-missing-driver-assignment-${today}`);
    expect(child).toMatchObject({ id: `transport-missing-driver-U-002-to-${today}`, parentId: parent.id, targetUserId: 'U-002', targetDate: today, updatedAt: observedAt, actionPath: '/today?highlight=U-002&direction=to' });
    expect(child.title).toContain('車両2');
  });
  it('does not hide a to warning under a from driver, nor alert assigned from', () => {
    const result = observe([row(), row('U-003', { title: '送り送迎', assignedStaffId: 'STF-1' })]);
    expect(result.items.map(item => item.id)).toEqual([`transport-transport-missing-driver-assignment-${today}`, `transport-missing-driver-U-002-to-${today}`]);
  });
  it('recognizes a driver shared by riders of the same direction and vehicle', () => {
    expect(observe([row(), row('U-003', { assignedStaffId: 'STF-1' })])).toEqual({ status: 'ready', items: [] });
  });
  it('separates both directions of a missing vehicle and counts both legs', () => {
    const result = observe([row(), row('U-002', { id: 'return', title: '送り送迎' })]);
    expect(result.items).toHaveLength(3);
    expect(result.items[0].description).toContain('2便');
    expect(result.items[0].description).toContain('2件');
  });
  it('does not use an old actual driver as evidence of a planned assignment', () => {
    expect(observe([row()], [{ userId: 'U-002', direction: 'to', status: 'pending', driverName: 'old name' }]).items).toHaveLength(2);
  });
  it('does not count self, absent, cancelled, or different dates', () => {
    expect(observe([row()], [{ userId: 'U-002', direction: 'to', status: 'self' }]).items).toEqual([]);
    expect(observe([row()], [{ userId: 'U-002', direction: 'to', status: 'absent' }]).items).toEqual([]);
    expect(observe([row('U-002', { status: 'Cancelled' })]).items).toEqual([]);
    expect(observe([row('U-002', { start: '2026-12-29T08:00:00+09:00', end: '2026-12-29T09:00:00+09:00' })]).items).toEqual([]);
    expect(observe([])).toEqual({ status: 'ready', items: [] });
  });
  it('does not interpret malformed, contradictory or private/incomplete feeds as clear', () => {
    for (const rows of [null, [row('U-002', { start: 'bad' })], [row('U-002', { userId: '' })], [row('U-002', { assignedStaffId: [] })], [row(), row('U-002', { id: 'other', vehicleId: '車両3' })], [row(), row('U-003', { assignedStaffId: 'D1' }), row('U-004', { assignedStaffId: 'D2' })], [row('U-002', { visibility: 'private' })]]) {
      expect(observe(rows).status).toBe('unknown');
    }
    expect(observe([row()], [{ userId: 'U-002', direction: 'to', status: 'pending' }, { userId: 'U-002', direction: 'to', status: 'absent' }]).status).toBe('unknown');
  });
  it('rejects alias ambiguity between schedule and transport log instead of guessing a rider', () => {
    expect(observe([row()], [{ userId: 'U002', direction: 'to', status: 'self' }]).status).toBe('unknown');
    expect(observe([row()], [{ userId: 'U-002', direction: 'to', status: 'pending' }, { userId: 'U002', direction: 'to', status: 'self' }]).status).toBe('unknown');
    expect(observe([row(), row('U002')]).status).toBe('unknown');
  });
  it('shows all children without truncation or duplicate IDs', () => {
    const result = observe(Array.from({ length: 7 }, (_, i) => row(`U-${i}`)));
    expect(result.items).toHaveLength(8);
    expect(new Set(result.items.map(item => item.id)).size).toBe(8);
  });
});
