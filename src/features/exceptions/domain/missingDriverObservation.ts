import { buildTransportExceptions, type MissingDriverDetail } from './buildTransportExceptions';
import type { ExceptionItem } from './exceptionLogic';

type ObservationDirection = 'to' | 'from';
export type ObservationTransportLog = {
  userId: string;
  direction: ObservationDirection;
  status: 'pending' | 'in-progress' | 'arrived' | 'absent' | 'self';
  recordDate?: string;
  driverName?: string; // actual driver is deliberately not used as planned assignment evidence
};
/** Stateless pure classification contract; provided by the observation adapter. */
export type ObservationClassification = {
  jstCalendarDateKey: (value: string | undefined) => string | null;
  isTransportScheduleRow: (row: Record<string, unknown>) => boolean;
  inferTransportDirections: (row: Record<string, unknown>) => ObservationDirection[];
};
export type MissingDriverObservation = { status: 'ready' | 'unknown'; items: ExceptionItem[] };
const unknown = (): MissingDriverObservation => ({ status: 'unknown', items: [] });
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const isOptionalText = (value: unknown) => value == null || typeof value === 'string';
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const keyFor = (user: string, direction: string) => JSON.stringify([user, direction]);
const statusValues = ['pending', 'in-progress', 'arrived', 'absent', 'self'];

/** Plan observation only: logs supply terminal exclusions, never an old driver for a current plan.
 * Ambiguous or incomplete evidence is not a clean result. No notification/evaluation inputs.
 */
export function observeMissingDriver(rows: unknown, logs: readonly ObservationTransportLog[], today: string, observedAt: string, classification: ObservationClassification): MissingDriverObservation {
  const { jstCalendarDateKey, isTransportScheduleRow, inferTransportDirections } = classification;
  if (!Array.isArray(rows) || !Array.isArray(logs) || jstCalendarDateKey(observedAt) !== today) return unknown();
  const aliases = new Map<string, string>();
  const validIdentity = (userCode: string) => {
    const alias = userCode.replace(/[-_\s]/g, '').toUpperCase();
    if (!alias || (aliases.has(alias) && aliases.get(alias) !== userCode)) return false;
    aliases.set(alias, userCode); return true;
  };
  const logged = new Map<string, ObservationTransportLog>();
  for (const log of logs) {
    if (!record(log) || typeof log.userId !== 'string' || !text(log.userId) || (log.direction !== 'to' && log.direction !== 'from') || !statusValues.includes(log.status as string)) return unknown();
    if (log.recordDate != null && log.recordDate !== today) return unknown();
    if (!validIdentity(log.userId.trim())) return unknown();
    const key = keyFor(log.userId.trim(), log.direction);
    if (logged.has(key)) return unknown();
    logged.set(key, { userId: log.userId, direction: log.direction, status: log.status as ObservationTransportLog['status'] });
  }
  const planned = new Map<string, { detail: MissingDriverDetail; driver: string }>();
  const ids = new Set<string>();
  for (const row of rows) {
    if (!record(row) || !text(row.id) || !text(row.title) || !text(row.start) || !text(row.end)) return unknown();
    const day = jstCalendarDateKey(text(row.start));
    if (!day || !jstCalendarDateKey(text(row.end)) || new Date(text(row.end)) <= new Date(text(row.start))) return unknown();
    if (ids.has(text(row.id))) return unknown();
    ids.add(text(row.id));
    if (day !== today) continue;
    if (!isOptionalText(row.serviceType) || (row.hasPickup != null && typeof row.hasPickup !== 'boolean')) return unknown();
    if (!isTransportScheduleRow(row)) continue;
    if (row.visibility != null && row.visibility !== '' && row.visibility !== 'org') return unknown();
    if (row.status === 'Cancelled' || row.status === 'Postponed') continue;
    if (row.status !== 'Planned' || !text(row.userId) || !isOptionalText(row.assignedStaffId) || !isOptionalText(row.assignedStaffName) || !isOptionalText(row.vehicleId) || !isOptionalText(row.userName)) return unknown();
    const userCode = text(row.userId);
    if (!validIdentity(userCode)) return unknown();
    const vehicleId = text(row.vehicleId);
    // A planned transport without a vehicle cannot be grouped safely as a common car.
    if (!vehicleId) return unknown();
    const title = text(row.title);
    if (/(往路|迎え|行き|登所)/.test(title) && /(復路|送り|帰り|退所)/.test(title)) return unknown();
    const directions = inferTransportDirections(row);
    if (!directions.length) return unknown();
    const driver = text(row.assignedStaffId) || text(row.assignedStaffName);
    for (const direction of directions) {
      const key = keyFor(userCode, direction);
      const detail = { userCode, userName: text(row.userName) || userCode, direction, vehicleId };
      // A unique per-user/direction leg is required; merge would conceal contradictory plans.
      if (planned.has(key)) return unknown();
      planned.set(key, { detail, driver });
    }
  }
  const groups = new Map<string, { riders: MissingDriverDetail[]; drivers: Set<string> }>();
  for (const [key, { detail, driver }] of planned) {
    const log = logged.get(key);
    if (log?.status === 'self' || log?.status === 'absent') continue;
    const groupKey = keyFor(detail.vehicleId, detail.direction);
    const group = groups.get(groupKey) ?? { riders: [], drivers: new Set<string>() };
    group.riders.push(detail);
    if (driver) group.drivers.add(driver);
    groups.set(groupKey, group);
  }
  const missingDriverUsers: MissingDriverDetail[] = [];
  let missingTrips = 0;
  for (const group of groups.values()) {
    if (group.drivers.size > 1) return unknown();
    if (group.drivers.size === 1) continue;
    missingTrips++;
    missingDriverUsers.push(...group.riders);
  }
  if (!missingTrips) return { status: 'ready', items: [] };
  const items = buildTransportExceptions({
    today, missingDriverUsers, includeAllMissingDriverUsers: true,
    alerts: [{ id: 'transport-missing-driver-assignment', severity: 'warning', label: '運転者未設定の配車',
      message: `運転者未設定の車両・方向が ${missingTrips}便、対象の送迎が ${missingDriverUsers.length}件あります。配車を確認してください。`,
      value: missingDriverUsers.length, threshold: 0 }],
  }).map(item => ({ ...item, updatedAt: observedAt }));
  return { status: 'ready', items };
}
