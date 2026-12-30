import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ircObservationMode, useIrcReadOnlyObservation } from '../useIrcReadOnlyObservation';
import type { IrcStaffReadClient } from '@/features/staff';

const state = vi.hoisted(() => ({ staff: vi.fn(), plans: vi.fn(), runtime: {} as Record<string, string> }));
vi.mock('@/features/staff', () => ({ readIrcStaffLanes: state.staff }));
vi.mock('@/features/schedules', () => ({ readIrcPlannedSchedules: state.plans }));
vi.mock('@/lib/data/createDataProvider', () => ({ getActiveProviderType: () => 'sharepoint' }));
vi.mock('@/lib/env', async original => {
  const actual = await original<typeof import('@/lib/env')>();
  return {
    ...actual,
    readEnv: (key: string, fallback = '') => state.runtime[key] ?? fallback,
    isE2E: () => state.runtime.VITE_E2E === '1',
    isE2eMsalMockEnabled: () => state.runtime.VITE_E2E_MSAL_MOCK === '1',
    shouldSkipLogin: () => false, // actual shared helper forces false when FORCE_SHAREPOINT=true
    shouldSkipSharePoint: () => false,
    readBool: (key: string, fallback = false) => state.runtime[key] === undefined ? fallback : state.runtime[key] === '1',
  };
});
const client = {} as IrcStaffReadClient;
afterEach(() => { state.runtime = {}; vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('IRC fail-closed real route and fixture authority', () => {
  it('does not classify a configured provider as real authority without actor/tenant/list proof', () => {
    state.runtime = { VITE_SP_RESOURCE: 'https://unverified.invalid', VITE_E2E: '0' };
    expect(ircObservationMode()).toBe('unavailable');
  });
  it('rejects a mock in a nominal real-provider configuration even with a syntactically valid URL', () => {
    state.runtime = { VITE_SP_RESOURCE: 'https://unverified.invalid', VITE_E2E: '0', VITE_E2E_MSAL_MOCK: '1' };
    expect(ircObservationMode()).toBe('unavailable');
  });
  it('rejects unbranded explicit fixture mode outside unit-test build, without staff/plan requests', () => {
    vi.stubEnv('MODE','production');
    state.staff.mockResolvedValue([]); state.plans.mockResolvedValue([]);
    const { result } = renderHook(() => useIrcReadOnlyObservation(client, '2026-12-30', 'fixture'));
    expect(result.current.mode).toBe('unavailable');
    expect(result.current.staff.status).toBe('unknown');
    expect(state.staff).not.toHaveBeenCalled();
    expect(state.plans).not.toHaveBeenCalled();
  });
});

const syntheticRuntime = {
  VITE_E2E: '1', VITE_E2E_MSAL_MOCK: '1', VITE_SKIP_LOGIN: '1',
  VITE_FORCE_SHAREPOINT: '1', VITE_SKIP_SHAREPOINT: '0',
  VITE_SP_RESOURCE: 'https://contoso.sharepoint.com', VITE_SP_SITE_RELATIVE: '/sites/Audit',
  VITE_IRC_FIXTURE_CAPABILITY: 'irc-v0',
};
function browserFixture(href = 'http://localhost:5173/admin/integrated-resource-calendar') {
  vi.stubEnv('MODE', 'production');
  vi.stubEnv('VITE_E2E', '1'); vi.stubEnv('VITE_E2E_MSAL_MOCK', '1');
  vi.stubEnv('VITE_SKIP_LOGIN', '1'); vi.stubEnv('VITE_SP_RESOURCE', 'https://contoso.sharepoint.com');
  state.runtime = { ...syntheticRuntime };
  vi.stubGlobal('location', new URL(href));
}
async function mint() {
  const mod = await import('../useIrcReadOnlyObservation');
  const factory = (mod as unknown as { createIrcFixtureReadClient: () => IrcStaffReadClient | null }).createIrcFixtureReadClient;
  expect(typeof factory).toBe('function');
  return factory();
}
function fixtureReply(url: string, body: unknown, options: { marker?: string; redirected?: boolean; responseUrl?: string } = {}) {
  const response = new Response(JSON.stringify(body), { headers: {
    'content-type': 'application/json', 'x-irc-fixture': options.marker ?? 'irc-v0',
  } });
  Object.defineProperty(response, 'url', { value: options.responseUrl ?? url });
  Object.defineProperty(response, 'redirected', { value: options.redirected ?? false });
  return response;
}

describe('IRC dedicated synthetic loopback capability and transport', () => {
  it('runtime flags alone cannot mint fixture authority in ordinary builds', async () => {
    browserFixture(); vi.stubEnv('VITE_E2E', '0');
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    expect(await mint()).toBeNull(); expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([
    'https://localhost:5173/admin/integrated-resource-calendar',
    'http://127.0.0.1:5173/admin/integrated-resource-calendar',
    'http://localhost:5174/admin/integrated-resource-calendar',
    'http://user:pass@localhost:5173/admin/integrated-resource-calendar',
    'http://localhost:5173/admin/other',
    'http://localhost.evil.invalid:5173/admin/integrated-resource-calendar',
    'http://localhost:5173/admin/integrated-resource-calendar?unexpected=1',
    'http://localhost:5173/admin/integrated-resource-calendar#unexpected',
  ])('rejects wrong resolved synthetic origin/path %s', async href => {
    browserFixture(href); const fake = vi.fn(); vi.stubGlobal('fetch', fake);
    expect(await mint()).toBeNull(); expect(fake).not.toHaveBeenCalled();
  });
  it.each([
    ['VITE_IRC_FIXTURE_CAPABILITY',''],
    ['VITE_E2E_MSAL_MOCK','0'],
    ['VITE_FORCE_SHAREPOINT','0'],
    ['VITE_SKIP_SHAREPOINT','1'],
    ['VITE_SP_RESOURCE','https://contoso.sharepoint.com.evil.invalid'],
    ['VITE_SP_RESOURCE','https://contoso.sharepoint.com:8443'],
    ['VITE_SP_SITE_RELATIVE','/sites/Other'],
    ['VITE_SP_LIST_STAFF','Other'],
    ['VITE_SP_LIST_STAFF_GUID','12345678-abcd-1234-abcd-123456789abc'],
    ['VITE_SCHEDULES_LIST_TITLE','Other'],
  ])('rejects runtime boundary drift %s=%s before request', async (key, value) => {
    browserFixture(); state.runtime[key] = value;
    const fake = vi.fn(); vi.stubGlobal('fetch', fake);
    expect(await mint()).toBeNull(); expect(fake).not.toHaveBeenCalled();
  });
  it('valid fixture reads one exact synthetic endpoint with no credentials, retry or redirect', async () => {
    browserFixture();
    const fake = vi.fn(async (url: string) => fixtureReply(url,{ value: [{ InternalName: 'Id' }] }));
    vi.stubGlobal('fetch', fake);
    const fixture = (await mint())!;
    expect(fixture).not.toBeNull();
    const signal = new AbortController().signal;
    expect(await fixture.getListFieldInternalNames('Staff_Master',{requireComplete:true,signal})).toEqual(new Set(['Id']));
    expect(fake).toHaveBeenCalledTimes(1);
    expect(fake).toHaveBeenCalledWith("http://localhost:5173/__irc_v0_fixture__/lists/getbytitle('Staff_Master')/fields?$select=InternalName&$top=500",
      expect.objectContaining({method:'GET',credentials:'omit',redirect:'error',cache:'no-store',signal}));
    expect(Reflect.has(fixture,'addListItemByTitle')).toBe(false);
    expect((ircObservationMode as (source?: IrcStaffReadClient) => string)(fixture)).toBe('fixture');
  });
  it('rejects a different list and obsolete minted capability before additional GET', async () => {
    browserFixture();
    const fake = vi.fn(async (url: string) => fixtureReply(url,{value:[{InternalName:'Id'}]})); vi.stubGlobal('fetch', fake);
    const fixture = (await mint())!, signal = new AbortController().signal;
    await expect(fixture.getListFieldInternalNames('Other',{requireComplete:true,signal})).rejects.toThrow();
    state.runtime.VITE_SP_RESOURCE = 'https://other.invalid';
    await expect(fixture.getListFieldInternalNames('Staff_Master',{requireComplete:true,signal})).rejects.toThrow();
    expect(fake).not.toHaveBeenCalled();
  });
  it.each([
    {marker:'wrong'},
    {redirected:true},
    {responseUrl:'http://localhost:5174/other'},
  ])('rejects invalid stub response identity without retries %#', async opts => {
    browserFixture();
    const fake=vi.fn(async (url:string)=>fixtureReply(url,{value:[{InternalName:'Id'}]},opts)); vi.stubGlobal('fetch', fake);
    const fixture=(await mint())!;
    await expect(fixture.getListFieldInternalNames('Staff_Master',{requireComplete:true,signal:new AbortController().signal})).rejects.toThrow();
    expect(fake).toHaveBeenCalledTimes(1);
  });
  it('rejects any continuation and never follows another URL or retries', async () => {
    browserFixture();
    const fake=vi.fn(async (url:string)=>fixtureReply(url,{value:[{Id:1,StaffID:'S1',FullName:'Fixture',IsActive:true}],nextLink:'https://unverified.invalid/next'})); vi.stubGlobal('fetch',fake);
    const fixture=(await mint())!;
    await expect(fixture.listItems('Staff_Master',{select:['Id','StaffID','FullName','IsActive'], filter:'IsActive eq true',top:200,pageCap:30,requireComplete:true,signal:new AbortController().signal})).rejects.toThrow();
    expect(fake).toHaveBeenCalledTimes(1);
  });
});
