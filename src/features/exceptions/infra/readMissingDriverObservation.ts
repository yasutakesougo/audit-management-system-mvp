import { readTransportObservationSchedules, type ScheduleRepository } from '@/features/schedules';
import { inferTransportDirections, isTransportScheduleRow, jstCalendarDateKey } from '@/features/today';
import { readStrictObservationRows, strictObservationFields, type ObservationReadClient } from '@/lib/sp/strictObservationRead';
import { TRANSPORT_LOG_CANDIDATES } from '@/sharepoint/fields/transportFields';
import { LIST_CONFIG, ListKeys } from '@/sharepoint/fields/listRegistry';
import { buildEq } from '@/sharepoint/query/builders';
import { observeMissingDriver, type MissingDriverObservation, type ObservationTransportLog } from '../domain/missingDriverObservation';

const fail = (): never => { throw new Error('Incomplete transport observation'); };
const logKeys = ['userCode', 'recordDate', 'direction', 'status'] as const;
type ReadMode = 'fixture' | 'sharepoint' | 'unknown';
const classification = { inferTransportDirections, isTransportScheduleRow, jstCalendarDateKey };

function parseLogs(rows: Record<string, unknown>[], fields: Record<typeof logKeys[number], string | undefined>, date: string): ObservationTransportLog[] {
  return rows.map(row => {
    const user = row[fields.userCode!], direction = row[fields.direction!], status = row[fields.status!], recordDate = row[fields.recordDate!];
    if (typeof user !== 'string' || !user.trim() || !['to', 'from'].includes(String(direction)) || typeof direction !== 'string' || !['pending', 'in-progress', 'arrived', 'absent', 'self'].includes(String(status)) || typeof status !== 'string') return fail();
    if (typeof recordDate !== 'string' || (recordDate !== date && jstCalendarDateKey(recordDate) !== date)) return fail();
    return { userId: user.trim(), direction: direction as ObservationTransportLog['direction'], status: status as ObservationTransportLog['status'], recordDate: date };
  });
}

/** Existing authenticated read client; never provisions, mutates, or mounts Today hooks. */
export async function readMissingDriverObservation(client: ObservationReadClient, repository: ScheduleRepository, mode: ReadMode, today: string, signal: AbortSignal): Promise<MissingDriverObservation> {
  // Validate repository/provider and schedule completeness before querying logs.
  const schedules = await readTransportObservationSchedules(client, repository, mode, today, signal);
  signal.throwIfAborted();
  const logList = LIST_CONFIG[ListKeys.TransportLog].title;
  let fields: Record<typeof logKeys[number], string | undefined>;
  if (mode === 'fixture') {
    fields = { userCode: 'UserCode', direction: 'Direction', status: 'Status', recordDate: 'RecordDate' };
  } else if (mode === 'sharepoint') {
    const names = await client.getListFieldInternalNames(logList, { requireComplete: true, signal });
    signal.throwIfAborted();
    fields = strictObservationFields(names, TRANSPORT_LOG_CANDIDATES, logKeys);
  } else return fail();
  const rawLogs = await readStrictObservationRows(client, logList, Object.values(fields).filter((value): value is string => Boolean(value)), signal, buildEq(fields.recordDate!, today));
  const logs = parseLogs(rawLogs, fields, today);
  signal.throwIfAborted();
  return observeMissingDriver(schedules, logs, today, new Date().toISOString(), classification);
}
