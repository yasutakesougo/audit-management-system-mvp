import { readEnv } from '@/lib/env';
import { createListOperations, type SpFetchFn } from '@/lib/sp/spLists';
import type { IrcStaffReadClient } from '@/features/staff';

const origin = 'http://localhost:5173';
const pagePath = '/admin/integrated-resource-calendar';
const fixturePrefix = '/__irc_v0_fixture__';
const marker = 'irc-v0';
const minted = new WeakSet<IrcStaffReadClient>();

/** The fixture capability exists only in an E2E synthetic build on the fixed preview origin.
 * Runtime flags and a configured SharePoint URL alone never authorize actual data reads. */
function fixtureAllowed(): boolean {
  if (import.meta.env.VITE_E2E !== '1' || import.meta.env.VITE_E2E_MSAL_MOCK !== '1'
    || import.meta.env.VITE_SKIP_LOGIN !== '1' || import.meta.env.VITE_SP_RESOURCE !== 'https://contoso.sharepoint.com') return false;
  const expected = {
    VITE_IRC_FIXTURE_CAPABILITY: marker, VITE_E2E: '1', VITE_E2E_MSAL_MOCK: '1', VITE_SKIP_LOGIN: '1',
    VITE_FORCE_SHAREPOINT: '1', VITE_SKIP_SHAREPOINT: '0', VITE_SP_RESOURCE: 'https://contoso.sharepoint.com',
    VITE_SP_SITE_RELATIVE: '/sites/Audit',
  };
  if (!Object.entries(expected).every(([key, value]) => readEnv(key, '') === value)) return false;
  if (readEnv('VITE_SP_LIST_STAFF', 'Staff_Master') !== 'Staff_Master' || readEnv('VITE_SP_LIST_STAFF_GUID', '') !== ''
    || readEnv('VITE_SCHEDULES_LIST_TITLE', 'Schedules') !== 'Schedules'
    || !['','Schedules'].includes(readEnv('VITE_SP_LIST_SCHEDULES', ''))) return false;
  if (typeof location === 'undefined') return false;
  try {
    const url = new URL(location.href);
    return url.origin === origin && url.pathname === pagePath && url.username === '' && url.password === '' && url.search === '' && url.hash === '';
  } catch { return false; }
}

const deny = (): never => { throw new Error('IRC synthetic read capability denied'); };
const dateLiteral = "datetime'\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z'";
const plannedFilter = new RegExp("^Visibility eq 'org' and Status eq 'Planned' and EventDate lt " + dateLiteral + " and EndDate gt " + dateLiteral + "$");
function fixtureUrl(path: string): string {
  const match = /^\/lists\/getbytitle\('(Staff_Master|Schedules)'\)\/(fields|items)\?[^#]+$/.exec(path);
  if (!match) return deny();
  const url = new URL(origin+fixturePrefix+path);
  if (url.origin !== origin || url.pathname !== fixturePrefix+path.split('?')[0] || url.hash) return deny();
  const q = url.searchParams;
  const exactKeys = (...keys: string[]) => [...q.keys()].length === keys.length && keys.every(key => q.getAll(key).length === 1);
  if (match[2] === 'fields') {
    if (!exactKeys('$select','$top') || q.get('$select') !== 'InternalName' || q.get('$top') !== '500') return deny();
  } else {
    if (!exactKeys('$select','$filter','$orderby','$top') || q.get('$orderby') !== 'ID asc' || q.get('$top') !== '200') return deny();
    const select = q.get('$select'), filter = q.get('$filter') ?? '';
    if (match[1] === 'Staff_Master' ?
      select !== 'Id,StaffID,FullName,IsActive' || filter !== 'IsActive eq true' :
      select !== 'Id,Title,EventDate,EndDate,AssignedStaffId,Status,Visibility' || !plannedFilter.test(filter)) return deny();
  }
  return url.href;
}

/** No SP token, proxy, real client, provisioning, write method or arbitrary continuation.
 * The browser harness fulfills only the dedicated local route with synthetic records. */
export function createIrcFixtureReadClient(): IrcStaffReadClient | null {
  if (!fixtureAllowed()) return null;
  const spFetch: SpFetchFn = async (path, init) => {
    if (!fixtureAllowed() || (init?.method ?? 'GET') !== 'GET' || init?.body != null) return deny();
    const url = fixtureUrl(path);
    init?.signal?.throwIfAborted();
    // Dedicated synthetic-domain transport: never forwards SP credentials or a supplied arbitrary endpoint.
    // eslint-disable-next-line no-restricted-globals
    const response = await fetch(url, { method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/json' }, signal: init?.signal });
    init?.signal?.throwIfAborted();
    if (!fixtureAllowed() || response.redirected || response.url !== url || response.headers.get('x-irc-fixture') !== marker) return deny();
    return response;
  };
  // Any continuation is incomplete for this intentionally tiny synthetic fixture.
  const operations = createListOperations(spFetch, () => deny(), origin+fixturePrefix);
  const client: IrcStaffReadClient = Object.freeze({
    getListFieldInternalNames: operations.getListFieldInternalNames,
    listItems: operations.listItems,
    tryGetListMetadata: operations.tryGetListMetadata,
  });
  minted.add(client);
  return client;
}

export function isIrcFixtureReadClient(client: IrcStaffReadClient | null): boolean {
  return client !== null && minted.has(client) && fixtureAllowed();
}
