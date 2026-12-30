import { expect, type Page } from '@playwright/test';
import { setupPlaywrightEnv } from './setupPlaywrightEnv';
import { setupSharePointStubs } from './setupSharePointStubs';

const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const origin = 'http://localhost:5173';
const prefix = '/__irc_v0_fixture__';
const staffPath = prefix + "/lists/getbytitle('Staff_Master')";
const planPath = prefix + "/lists/getbytitle('Schedules')";
const marker = 'irc-v0';
export const ircStaff = [
  { Id: 1, StaffID: 'STF001', FullName: '田中 太郎', IsActive: true },
  { Id: 2, StaffID: 'STF002', FullName: '鈴木 花子', IsActive: true },
  { Id: 3, StaffID: 'STF003', FullName: '非活動職員', IsActive: false },
];
export const ircPlan = (day: string, overrides: Record<string, unknown> = {}) => ({ Id: 101, Title: '公開計画A', EventDate: `${day}T09:00:00+09:00`, EndDate: `${day}T18:30:00+09:00`, AssignedStaffId: 'STF001', Status: 'Planned', Visibility: 'org', ...overrides });
export const isIrcPlanItems = (url: URL) => url.origin === origin && url.pathname === planPath+'/items';
export const isIrcStaffItems = (url: URL) => url.origin === origin && url.pathname === staffPath+'/items';

type Kind = 'staff-fields' | 'staff-items' | 'plan-fields' | 'plan-items';
type Receipt = { kind: Kind; status: number; url: string };
type Fault = 'error' | 'private' | null;
const dateFilter = /^Visibility eq 'org' and Status eq 'Planned' and EventDate lt datetime'([^']+)' and EndDate gt datetime'([^']+)'$/;
export async function setupIrcV0Fixture(page: Page, plans?: Array<Record<string, unknown>>) {
  const day = today();
  const staffColumns = ['Id', 'StaffID', 'FullName', 'IsActive'];
  const planColumns = ['Id', 'Title', 'EventDate', 'EndDate', 'AssignedStaffId', 'Status', 'Visibility'];
  const staffFields = staffColumns.map(InternalName => ({ InternalName }));
  const planFields = planColumns.map(InternalName => ({ InternalName }));
  const planned = plans ?? [ircPlan(day), ircPlan(day, { Id: 102, Title: '公開計画B', AssignedStaffId: 'STF002', EventDate: `${day}T10:00:00+09:00`, EndDate: `${day}T11:00:00+09:00` }), ircPlan(day, { Id: 103, Title: '非公開タイトル', Visibility: 'private' }), ircPlan(day, { Id: 104, Title: 'チーム限定タイトル', Visibility: 'team' }), ircPlan(day, { Id: 105, Title: 'キャンセルタイトル', Status: 'Cancelled' })];
  await setupPlaywrightEnv(page, { envOverrides: { VITE_FORCE_SHAREPOINT: '1', VITE_SKIP_SHAREPOINT: '0', VITE_FEATURE_SCHEDULES: '1', VITE_SCHEDULES_LIST_TITLE: 'Schedules', VITE_IRC_FIXTURE_CAPABILITY: marker } });
  // Existing app-level gates continue using the ordinary synthetic stubs; IRC data itself must use only its dedicated endpoint.
  await setupSharePointStubs(page, { lists: [{ name: 'Staff_Master', items: ircStaff, fields: staffFields }, { name: 'Schedules', items: planned, fields: planFields }] });
  const reads: string[] = [], writes: string[] = [], rejected: string[] = [], receipts: Receipt[] = [];
  let staffFault: Fault = null, planFault: Fault = null;
  // Count legacy/real-SP-shaped IRC requests separately, so fixture verification cannot silently fall back.
  const legacyIrc: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    const path = decodeURIComponent(url.pathname);
    if (path.startsWith(prefix)) return;
    if (/\/lists\/getbytitle\('(Staff_Master|Schedules)'\)\/(fields|items)(?:\b|\/)/.test(path)) {
      legacyIrc.push(request.method()+' '+path);
    }
  });
  await page.route(url => url.origin === origin && url.pathname.startsWith(prefix), async route => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() !== 'GET') { writes.push(request.method()+' '+url.href); await route.fulfill({ status: 403, body: 'fixture read only' }); return; }
    reads.push(url.href);
    const kind: Kind | undefined =
      url.pathname === staffPath+'/fields' ? 'staff-fields' :
      url.pathname === staffPath+'/items' ? 'staff-items' :
      url.pathname === planPath+'/fields' ? 'plan-fields' :
      url.pathname === planPath+'/items' ? 'plan-items' : undefined;
    let status = 200, body: unknown;
    const q = url.searchParams;
    if (request.headers()['authorization'] || request.headers()['cookie'] || !kind) {
      rejected.push(url.href); status = 403; body = {error:'fixture boundary'};
    } else if (kind.endsWith('fields')) {
      if (q.get('$select') !== 'InternalName' || q.get('$top') !== '500') { rejected.push(url.href); status=400; body={error:'invalid fields query'}; }
      else body = {value:kind==='staff-fields'?staffFields:planFields};
    } else {
      const staff = kind === 'staff-items';
      const bounds = dateFilter.exec(q.get('$filter') ?? '');
      if (q.get('$select') !== (staff?staffColumns:planColumns).join(',') || q.get('$top') !== '200' || q.get('$orderby') !== 'ID asc'
        || (staff ? q.get('$filter') !== 'IsActive eq true' : !bounds || Date.parse(bounds[1])-Date.parse(bounds[2]) !== 86400000)) {
        rejected.push(url.href); status=400; body={error:'invalid items query'};
      } else if ((staff ? staffFault : planFault) === 'error') {
        status=500; body={error:'synthetic read failure'};
      } else if (!staff && planFault === 'private') {
        body={value:[ircPlan(day,{Title:'秘密タイトル',Visibility:'private'})]};
      } else if (staff) body={value:ircStaff.filter(row=>row.IsActive===true)};
      else if (bounds) body={value:planned.filter(row=>row.Visibility==='org' && row.Status==='Planned' && Date.parse(String(row.EventDate))<Date.parse(bounds[1]) && Date.parse(String(row.EndDate))>Date.parse(bounds[2]))};
    }
    await route.fulfill({ status, headers: {'content-type':'application/json','x-irc-fixture':marker}, body:JSON.stringify(body) });
    if (kind) receipts.push({kind,status,url:url.href});
  });
  async function verifyReads(batches=1, failures: {staff?: number; plan?: number}={}) {
    const locationProof = await page.evaluate(() => ({origin: location.origin === 'http://localhost:5173', path: location.pathname === '/admin/integrated-resource-calendar', clean: !location.search && !location.hash && !new URL(location.href).username && !new URL(location.href).password}));
    console.info('[IRC final location] '+JSON.stringify(locationProof));
    expect(locationProof).toEqual({origin:true,path:true,clean:true});
    await expect.poll(()=>receipts.length).toBe(4*batches);
    expect(reads).toHaveLength(4*batches);
    for (const kind of ['staff-fields','staff-items','plan-fields','plan-items'] as const) {
      const matching=receipts.filter(r=>r.kind===kind);
      expect(matching).toHaveLength(batches);
      const failureCount=kind==='staff-items'?(failures.staff??0):kind==='plan-items'?(failures.plan??0):0;
      expect(matching.filter(r=>r.status===500)).toHaveLength(failureCount);
      expect(matching.filter(r=>r.status===200)).toHaveLength(batches-failureCount);
    }
    expect(rejected).toEqual([]); expect(writes).toEqual([]); expect(legacyIrc).toEqual([]);
    // Retain synthetic receipt evidence in the Playwright result log without record contents.
    console.info('[IRC fixture receipts] '+JSON.stringify({batches,reads:reads.length,fulfilled:receipts.length,
      statuses:receipts.map(({kind,status})=>({kind,status})),rejected:rejected.length,writes:writes.length,legacyIrc:legacyIrc.length}));

  }
  return {day,reads,writes,receipts,legacyIrc,setStaffFault:(value:Fault)=>{staffFault=value;},setPlanFault:(value:Fault)=>{planFault=value;},verifyReads};
}
