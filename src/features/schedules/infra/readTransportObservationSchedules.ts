import type { ObservationReadClient } from '@/lib/sp/strictObservationRead';
import { readStrictObservationRows, strictObservationFields } from '@/lib/sp/strictObservationRead';
import { SCHEDULE_EVENTS_CANDIDATES } from '@/sharepoint/fields/scheduleFields';
import { buildGe, buildLt, joinAnd } from '@/sharepoint/query/builders';
import type { ScheduleRepository, ScheduleItem } from '../domain/ScheduleRepository';
import { InMemoryScheduleRepository } from './InMemoryScheduleRepository';
import { DataProviderScheduleRepository } from './DataProviderScheduleRepository';
import { getSchedulesListTitle } from '../data/spSchema';
import { mapSpRowToSchedule } from '../data/spRowSchema';
import { encodeDateLiteral } from './scheduleSpUtils';

const fail = (): never => { throw new Error('Incomplete schedule transport observation'); };
const optionalText = (value: unknown) => value == null || typeof value === 'string';
const scheduleKeys = ['title', 'start', 'end', 'serviceType', 'userId', 'assignedStaffId', 'vehicleId', 'status', 'visibility', 'userName', 'notes'] as const;

/** Narrow read-only provider boundary. Does not call ordinary list (which may provision). */
export async function readTransportObservationSchedules(client: ObservationReadClient, repository: ScheduleRepository, mode: 'fixture' | 'sharepoint' | 'unknown', today: string, signal: AbortSignal): Promise<ScheduleItem[]> {
  const from = Date.parse(`${today}T00:00:00+09:00`);
  const to = from + 86400000;
  if (!Number.isFinite(from)) return fail();
  const range = { from: `${today}T00:00:00+09:00`, to: new Date(to).toISOString() };
  signal.throwIfAborted();
  if (mode === 'fixture' && repository instanceof InMemoryScheduleRepository) {
    return repository.listForTransportObservation({ range, signal });
  }
  if (mode !== 'sharepoint' || !(repository instanceof DataProviderScheduleRepository)) return fail();
  const scheduleList = getSchedulesListTitle();
  const names = await client.getListFieldInternalNames(scheduleList, { requireComplete: true, signal });
  signal.throwIfAborted();
  const fields = strictObservationFields(names, SCHEDULE_EVENTS_CANDIDATES, scheduleKeys, ['userName', 'notes']);
  const selected = ['Id', ...Object.values(fields).filter((value): value is string => Boolean(value))];
  const rows = await readStrictObservationRows(client, scheduleList, selected, signal, joinAnd([buildGe(fields.start!, encodeDateLiteral(range.from)), buildLt(fields.start!, encodeDateLiteral(range.to))]));
  return rows.map(row => {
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
    if (!mapped) return fail();
    const start = Date.parse(mapped.start);
    if (!Number.isFinite(start) || start < from || start >= to) return fail();
    // A raw user ID transformed by the legacy mapper cannot establish the exact Today CTA target.
    if (typeof value('userId') === 'string' && String(value('userId')).trim() && String(value('userId')).trim() !== mapped.userId) return fail();
    return mapped;
  });
}
