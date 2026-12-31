import { readStrictObservationRows, strictObservationFields, type ObservationReadClient } from '@/lib/sp/strictObservationRead';
import { readEnv } from '@/lib/env';
import { DEFAULT_STAFF_LIST_TITLE, resolveStaffListIdentifier } from '@/lib/sp/helpers';
import type { UseSP } from '@/lib/spClient';
import { STAFF_MASTER_FIELD_MAP } from '@/sharepoint/fields/staffFields';
import { buildEq } from '@/sharepoint/query/builders';

export type IrcStaffLane = { id: string; title: string };
export type IrcStaffReadClient = ObservationReadClient & Pick<UseSP, 'tryGetListMetadata'>;
const keys = ['id', 'staffId', 'fullName', 'isActive'] as const;
const candidates = { id: [STAFF_MASTER_FIELD_MAP.id], staffId: [STAFF_MASTER_FIELD_MAP.staffId], fullName: [STAFF_MASTER_FIELD_MAP.fullName], isActive: [STAFF_MASTER_FIELD_MAP.isActive] };
const exactText = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.trim() === v;

const guidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const guidValue = (raw: string): string => {
  const value = raw.replace(/^guid:/i, '').trim();
  const unwrapped = value.startsWith('{') && value.endsWith('}') ? value.slice(1, -1) : value;
  if (!guidPattern.test(unwrapped)) throw new Error('Invalid IRC staff list GUID');
  return unwrapped.toLowerCase();
};

/** Follow the existing Staff master identifier; never fall back to another list on failure. */
async function resolveIrcStaffList(client: IrcStaffReadClient, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const title = readEnv('VITE_SP_LIST_STAFF', '').trim();
  const rawGuid = readEnv('VITE_SP_LIST_STAFF_GUID', '').trim();
  const titleIsGuid = /^guid:/i.test(title) || guidPattern.test(title) || title.startsWith('{');
  const titleGuid = titleIsGuid ? guidValue(title) : '';
  const explicitGuid = rawGuid ? guidValue(rawGuid) : '';
  if (titleGuid && explicitGuid && titleGuid !== explicitGuid) throw new Error('Contradictory IRC Staff list identifiers');
  // Reject path-shaped values; the existing path helper supports them, but an IRC
  // list identity must be a list title or GUID, not an arbitrary endpoint.
  if (title && !titleIsGuid && (/^(?:\/|lists[/(]|web\/)/i.test(title) || title.includes("'"))) throw new Error('Invalid IRC Staff list title');
  const canonicalGuid = explicitGuid || titleGuid;
  const identifier = resolveStaffListIdentifier(titleGuid ? 'guid:'+titleGuid : title || DEFAULT_STAFF_LIST_TITLE, canonicalGuid);
  if (canonicalGuid && title && !titleIsGuid) {
    // Both explicit identifiers must read back the same valid GUID before items.
    const metadataOptions = { requireConsistentIdentity: true, signal, skipRetry: true };
    const byTitle = await client.tryGetListMetadata(title, metadataOptions);
    signal.throwIfAborted();
    if (!byTitle || guidValue(byTitle.listId) !== canonicalGuid || byTitle.title !== title) throw new Error('Unconfirmed IRC Staff list identity');
    const byGuid = await client.tryGetListMetadata(canonicalGuid, metadataOptions);
    signal.throwIfAborted();
    if (!byGuid || guidValue(byGuid.listId) !== canonicalGuid || byGuid.title !== title) throw new Error('Unconfirmed IRC Staff list identity');
  }
  return identifier.value;
}

/** Canonical active staff lanes only. No ordinary repository list/provisioning or fallback. */
export async function readIrcStaffLanes(client: IrcStaffReadClient, signal: AbortSignal): Promise<IrcStaffLane[]> {
  const list = await resolveIrcStaffList(client, signal);
  signal.throwIfAborted();
  const names = await client.getListFieldInternalNames(list, { requireComplete: true, signal });
  signal.throwIfAborted();
  const fields = strictObservationFields(names, candidates, keys);
  const rows = await readStrictObservationRows(client, list, keys.map(k => fields[k]!), signal, buildEq(fields.isActive!, true));
  const ids = new Set<number>(); const staffIds = new Set<string>(); const aliases = new Set<string>();
  return rows.map(row => {
    const id = row[fields.id!], staffId = row[fields.staffId!], title = row[fields.fullName!];
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || !exactText(staffId) || !exactText(title) || row[fields.isActive!] !== true || ids.has(id) || staffIds.has(staffId)) throw new Error('Incomplete IRC staff observation');
    // Normalize only to detect ambiguous identities, never for a join.
    const alias = staffId.replace(/[-_\s]/g, '').toUpperCase();
    if (!alias || aliases.has(alias)) throw new Error('Ambiguous IRC staff identity');
    ids.add(id); staffIds.add(staffId); aliases.add(alias);
    return { id: staffId, title };
  });
}
