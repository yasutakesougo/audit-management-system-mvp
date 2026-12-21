type ProcedureTitle = { id?: string; activity: string };
type SavedSlot = { id: string; date: string; userId: string; scheduleItemId: string; supportTitleAtSave?: string };

const unknownTitle = '支援タイトル未確認';
const clockTime = '(?:[01]?\\d|2[0-3]):[0-5]\\d';
// Procedure templates also use approximate times, ranges, and paired AM/PM ranges.
const savedTimeAndActivity = new RegExp(
  `^(?:${clockTime}頃?|${clockTime}〜${clockTime}|${clockTime}/${clockTime}〜${clockTime}/${clockTime})\\|([^|\\r\\n]+)$`,
);

// These identities describe a position, not a durable association to an activity.
const positionalKey = /^(?:\d+$|(?:base|row|procedure|slot|step|ps|csv)[-_]?\d+$|official-)/i;

export function resolveMonthlySupportTitle(
  record: SavedSlot,
  procedures: readonly ProcedureTitle[],
): string {
  const savedTitle = record.supportTitleAtSave?.trim();
  if (savedTitle) return savedTitle;

  const key = record.scheduleItemId;
  // Do not recover a title from rowNo or another inferred repository fallback.
  if (!key || record.id !== `${record.date}-${record.userId}-${key}`) return unknownTitle;

  // Daily time-based entries can carry the original activity in their persisted key.
  const historicalTitle = savedTimeAndActivity.exec(key)?.[1]?.trim();
  if (historicalTitle) return historicalTitle;
  if (key.includes('|') || positionalKey.test(key)) return unknownTitle;

  const matches = procedures.filter((procedure) => procedure.id === key);
  const title = matches.length === 1 ? matches[0].activity.trim() : '';
  return title ? `${title}（現行手順名）` : unknownTitle;
}
