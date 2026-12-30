import { readStrictObservationRows, strictObservationFields, type ObservationReadClient } from '@/lib/sp/strictObservationRead';
import { ircJstDayBounds, parseIrcInstant } from '@/lib/ircJstDay';
import { buildEq, buildGt, buildLt, joinAnd } from '@/sharepoint/query/builders';
import { getSchedulesListTitle, SCHEDULES_FIELDS } from '../data/spSchema';
import { encodeDateLiteral } from './scheduleSpUtils';

export type IrcPlannedSchedule = { id: number; staffId: string; title: string; start: number; end: number };
const keys = ['id', 'title', 'start', 'end', 'assignedStaffId', 'status', 'visibility'] as const;
const candidates = {
  id: ['Id'], title: [SCHEDULES_FIELDS.title], start: [SCHEDULES_FIELDS.start], end: [SCHEDULES_FIELDS.end],
  assignedStaffId: [SCHEDULES_FIELDS.assignedStaff], status: [SCHEDULES_FIELDS.status], visibility: [SCHEDULES_FIELDS.visibility],
};
const exactText = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.trim() === v;

/** Narrow read-only canonical org-visible planned schedules; no permissive legacy mapper. */
export async function readIrcPlannedSchedules(client: ObservationReadClient, day: string, signal: AbortSignal): Promise<IrcPlannedSchedule[]> {
  const { from, to } = ircJstDayBounds(day);
  const list = getSchedulesListTitle();
  const names = await client.getListFieldInternalNames(list, { requireComplete: true, signal });
  signal.throwIfAborted();
  const fields = strictObservationFields(names, candidates, keys);
  const rows = await readStrictObservationRows(client, list, keys.map(k => fields[k]!), signal, joinAnd([
    buildEq(fields.visibility!, 'org'), buildEq(fields.status!, 'Planned'),
    buildLt(fields.start!, encodeDateLiteral(new Date(to).toISOString())),
    buildGt(fields.end!, encodeDateLiteral(new Date(from).toISOString())),
  ]));
  const ids = new Set<number>();
  return rows.map(row => {
    // An out-of-contract response never exposes title, nor becomes a clean empty result.
    if (row[fields.visibility!] !== 'org' || row[fields.status!] !== 'Planned') throw new Error('Incomplete IRC schedule observation');
    const id = row[fields.id!], staffId = row[fields.assignedStaffId!], title = row[fields.title!];
    const start = parseIrcInstant(row[fields.start!]), end = parseIrcInstant(row[fields.end!]);
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || ids.has(id) || !exactText(staffId) || !exactText(title) || start === null || end === null || end <= start || start >= to || end <= from) throw new Error('Incomplete IRC schedule observation');
    ids.add(id);
    return { id, staffId, title, start: Math.max(start, from), end: Math.min(end, to) };
  });
}
