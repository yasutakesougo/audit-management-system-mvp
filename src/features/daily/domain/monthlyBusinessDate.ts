/**
 * Business date for the monthly kiosk list.
 * Uses only the first 10 characters of an unprocessed Title.
 * Created, RecordedAt, and parent dates are not consulted.
 */
export function realBusinessDateFromRawTitle(title: unknown): string | null {
  if (typeof title !== 'string' || title.length < 10) return null;
  const head = title.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(head)) return null;

  const year = Number(head.slice(0, 4));
  const month = Number(head.slice(5, 7));
  const day = Number(head.slice(8, 10));
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year
    || utc.getUTCMonth() !== month - 1
    || utc.getUTCDate() !== day
  ) {
    return null;
  }
  return head;
}
