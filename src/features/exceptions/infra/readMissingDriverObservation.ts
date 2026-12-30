import type { UseSP } from '@/lib/spClient';
import type { ScheduleRepository } from '@/features/schedules/domain/ScheduleRepository';
import { InMemoryScheduleRepository } from '@/features/schedules/infra/InMemoryScheduleRepository';
import { DataProviderScheduleRepository } from '@/features/schedules/infra/DataProviderScheduleRepository';
import { getSchedulesListTitle } from '@/features/schedules/data/spSchema';
import { mapSpRowToSchedule } from '@/features/schedules/data/spRowSchema';
import { SCHEDULE_EVENTS_CANDIDATES } from '@/sharepoint/fields/scheduleFields';
import { TRANSPORT_LOG_CANDIDATES } from '@/sharepoint/fields/transportFields';
import { LIST_CONFIG, ListKeys } from '@/sharepoint/fields/listRegistry';
import { buildEq, buildGe, buildLt, joinAnd } from '@/sharepoint/query/builders';
import { encodeDateLiteral } from '@/features/schedules/infra/scheduleSpUtils';
import { jstCalendarDateKey, type TransportLogEntry } from '@/features/today/transport/transportStatusLogic';
import type { TransportDirection, TransportLegStatus } from '@/features/today/transport/transportTypes';
import { observeMissingDriver, type MissingDriverObservation } from '../domain/missingDriverObservation';

const fail = (): never => { throw new Error('Incomplete transport observation'); };
const isRecord = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v);
const optionalText = (v: unknown) => v == null || typeof v === 'string';
const OPTIONAL = ['userName', 'notes'];
const scheduleKeys = ['title', 'start', 'end', 'serviceType', 'userId', 'assignedStaffId', 'vehicleId', 'status', 'visibility', 'userName', 'notes'] as const;
const logKeys = ['userCode', 'recordDate', 'direction', 'status'] as const;

type ReadClient = Pick<UseSP, 'getListFieldInternalNames' | 'listItems'>;
type ReadMode = 'fixture' | 'sharepoint' | 'unknown';

/** Never synthesize a field name or silently select a second ambiguous candidate. */
function strictFields<K extends string>(available: Set<string>, candidates: Record<K, readonly string[]>, keys: readonly K[]): Record<K, string | undefined> {
  const fields = {} as Record<K, string | undefined>;
  const used = new Set<string>();
  for (const key of keys) {
    const matches = [...new Set(candidates[key].filter(name => available.has(name)))];
    if (matches.length === 0 && OPTIONAL.includes(key)) continue;
    if (matches.length !== 1 || used.has(matches[0])) fail();
    fields[key] = matches[0]; used.add(matches[0]);
  }
  return fields;
}

async function strictRows(client: ReadClient, list: string, select: string[], signal: AbortSignal, filter: string): Promise<Record<string, unknown>[]> {
  const rows = await client.listItems<unknown>(list, { select, filter, top: 200, pageCap: 30, requireComplete: true, signal });
  signal.throwIfAborted();
  if (!Array.isArray(rows) || rows.length >= 5000) return fail();
  if (!rows.every(row => isRecord(row) && select.every(field => Object.prototype.hasOwnProperty.call(row, field) && row[field] !== undefined))) return fail();
  return rows as Record<string, unknown>[];
}

function parseLogs(rows: Record<string, unknown>[], fields: Record<typeof logKeys[number], string | undefined>, date: string): TransportLogEntry[] {
  return rows.map(row => {
    const user = row[fields.userCode!], direction = row[fields.direction!], status = row[fields.status!], recordDate = row[fields.recordDate!];
    if (typeof user !== 'string' || !user.trim() || !['to', 'from'].includes(String(direction)) || typeof direction !== 'string' || !['pending', 'in-progress', 'arrived', 'absent', 'self'].includes(String(status)) || typeof status !== 'string') return fail();
    if (typeof recordDate !== 'string' || (recordDate !== date && jstCalendarDateKey(recordDate) !== date)) return fail();
    return { userId: user.trim(), direction: direction as TransportDirection, status: status as TransportLegStatus, recordDate: date };
  });
}

/** Existing authenticated read client only; unlike DataProvider.listItems this never provisions.
 * All pages/columns must be complete. This path never calls old transport hooks, save, or telemetry.
 */
export async function readMissingDriverObservation(client: ReadClient, repository: ScheduleRepository, mode: ReadMode, today: string, signal: AbortSignal): Promise<MissingDriverObservation> {
  const range = { from: `${today}T00:00:00+09:00`, to: new Date(Date.parse(`${today}T00:00:00+09:00`) + 86400000).toISOString() };
  const logList = LIST_CONFIG[ListKeys.TransportLog].title;
  let schedules: unknown;
  let logs: TransportLogEntry[];
  if (mode === 'fixture' && repository instanceof InMemoryScheduleRepository) {
    // This explicit non-SharePoint configuration has no persisted real transport logs.
    // Actual fixture log reads use the existing mocked SP read client; never claim real coverage.
    const fields = { userCode: 'UserCode', direction: 'Direction', status: 'Status', recordDate: 'RecordDate' };
    const [rows, rawLogs] = await Promise.all([
      repository.listForTransportObservation({ range, signal }),
      strictRows(client, logList, Object.values(fields), signal, buildEq(fields.recordDate, today)),
    ]);
    schedules = rows; logs = parseLogs(rawLogs, fields, today);
  } else if (mode === 'sharepoint' && repository instanceof DataProviderScheduleRepository) {
    const scheduleList = getSchedulesListTitle();
    const [scheduleNames, logNames] = await Promise.all([
      client.getListFieldInternalNames(scheduleList, { requireComplete: true, signal }), client.getListFieldInternalNames(logList, { requireComplete: true, signal }),
    ]);
    signal.throwIfAborted();
    const fields = strictFields(scheduleNames, SCHEDULE_EVENTS_CANDIDATES, scheduleKeys);
    const lf = strictFields(logNames, TRANSPORT_LOG_CANDIDATES, logKeys);
    const selected = ['Id', ...Object.values(fields).filter((value): value is string => Boolean(value))];
    const [rows, rawLogs] = await Promise.all([
      strictRows(client, scheduleList, selected, signal, joinAnd([buildGe(fields.start!, encodeDateLiteral(range.from)), buildLt(fields.start!, encodeDateLiteral(range.to))])),
      strictRows(client, logList, Object.values(lf).filter((value): value is string => Boolean(value)), signal, buildEq(lf.recordDate!, today)),
    ]);
    schedules = rows.map(row => {
      const value = (k: typeof scheduleKeys[number]) => fields[k] ? row[fields[k]!] : undefined;
      // Reject non-scalar or malformed projected data before the tolerant legacy mapper.
      if (typeof row.Id !== 'number' || !Number.isSafeInteger(row.Id) || row.Id <= 0) return fail();
      if (!['title','start','end'].every(k => typeof value(k as typeof scheduleKeys[number]) === 'string' && String(value(k as typeof scheduleKeys[number])).trim())) return fail();
      if (!['Planned', 'Cancelled', 'Postponed'].includes(String(value('status')))) return fail();
      for (const k of ['serviceType', 'userId', 'assignedStaffId', 'vehicleId', 'visibility', 'userName', 'notes'] as const) {
        if (!optionalText(value(k))) return fail();
      }
      // Preserve existing domain conversion using only the explicitly resolved projection.
      const mapped = mapSpRowToSchedule({ Id: row.Id, Title: value('title'), EventDate: value('start'), EndDate: value('end'),
        ServiceType: value('serviceType'), UserCode: value('userId'), AssignedStaffId: value('assignedStaffId'),
        VehicleId: value('vehicleId'), Status: value('status'), Visibility: value('visibility'), UserName: value('userName'), Notes: value('notes') });
      if (!mapped || jstCalendarDateKey(mapped.start) !== today) return fail();
      // A raw user ID transformed by the legacy mapper cannot establish the exact Today CTA target.
      if (typeof value('userId') === 'string' && String(value('userId')).trim() && String(value('userId')).trim() !== mapped.userId) return fail();
      return mapped;
    });
    logs = parseLogs(rawLogs, lf, today);
  } else return fail();
  signal.throwIfAborted();
  return observeMissingDriver(schedules, logs, today, new Date().toISOString());
}
