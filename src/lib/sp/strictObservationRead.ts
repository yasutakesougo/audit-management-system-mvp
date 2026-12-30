import type { UseSP } from '@/lib/spClient';

const fail = (): never => { throw new Error('Incomplete SharePoint observation'); };
const isRecord = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v);

export type ObservationReadClient = Pick<UseSP, 'getListFieldInternalNames' | 'listItems'>;

/** Never synthesize a field name or silently select a second ambiguous candidate. */
export function strictObservationFields<K extends string>(available: Set<string>, candidates: Record<K, readonly string[]>, keys: readonly K[], optionalKeys: readonly K[] = []): Record<K, string | undefined> {
  const fields = {} as Record<K, string | undefined>;
  const used = new Set<string>();
  for (const key of keys) {
    const matches = [...new Set(candidates[key].filter(name => available.has(name)))];
    if (matches.length === 0 && optionalKeys.includes(key)) continue;
    if (matches.length !== 1 || used.has(matches[0])) fail();
    fields[key] = matches[0]; used.add(matches[0]);
  }
  return fields;
}

export async function readStrictObservationRows(client: ObservationReadClient, list: string, select: string[], signal: AbortSignal, filter: string): Promise<Record<string, unknown>[]> {
  const rows = await client.listItems<unknown>(list, { select, filter, top: 200, pageCap: 30, requireComplete: true, signal });
  signal.throwIfAborted();
  if (!Array.isArray(rows) || rows.length >= 5000) return fail();
  if (!rows.every(row => isRecord(row) && select.every(field => Object.prototype.hasOwnProperty.call(row, field) && row[field] !== undefined))) return fail();
  return rows as Record<string, unknown>[];
}
