import { afterEach, describe, expect, it, vi } from 'vitest';
import { createListOperations } from '@/lib/sp/spLists';
import { tryGetListMetadata } from '@/lib/sp/spListSchema';
import type { SpRequestInit } from '@/lib/sp/types';
import { readIrcStaffLanes } from '../readIrcStaffLanes';

const configured = vi.hoisted(() => ({ title: 'Official_Staff', guid: '12345678-abcd-1234-abcd-123456789abc' }));
vi.mock('@/lib/env', async original => {
  const actual = await original<typeof import('@/lib/env')>();
  return { ...actual, readEnv: (key: string, fallback?: string) => key === 'VITE_SP_LIST_STAFF' ? configured.title : key === 'VITE_SP_LIST_STAFF_GUID' ? configured.guid : actual.readEnv(key, fallback) };
});
const guid = '12345678-abcd-1234-abcd-123456789abc';
const other = '87654321-abcd-1234-abcd-123456789abc';
const title = 'Official_Staff';
const valid = { Id: guid, Title: title };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fields = response({ value: ['Id', 'StaffID', 'FullName', 'IsActive'].map(InternalName => ({ InternalName })) });
const item = { Id: 1, StaffID: 'S-001', FullName: 'Fixture Staff', IsActive: true };
const opts = (signal: AbortSignal) => ({ requireConsistentIdentity: true, signal, skipRetry: true });
const controller = () => new AbortController();
function client(f: (path: string, init?: SpRequestInit) => Promise<Response>) {
  return createListOperations(f, p => p, 'https://contoso.sharepoint.com/sites/synthetic');
}
function transport(first: Response, second: Response = response(valid)) {
  return vi.fn<(path: string, init?: SpRequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second)
    .mockImplementation(async path => path.includes('/fields?') ? fields.clone() : response({ value: [item] }));
}
afterEach(() => { configured.title = title; configured.guid = guid; });
describe('IRC metadata identity through actual schema parser and list façade', () => {
  it.each([
    [valid, { d: valid }],
    [{ Id: '{'+guid.toUpperCase()+'}', Title: title, d: valid }, { Id: guid.toUpperCase(), Title: title }],
  ])('M01 accepts complete mutually consistent representations %#', async (first, second) => {
    const c = controller(), f = transport(response(first), response(second));
    expect(await readIrcStaffLanes(client(f), c.signal)).toEqual([{ id: 'S-001', title: 'Fixture Staff' }]);
    expect(f.mock.calls).toHaveLength(4);
    expect(f.mock.calls.slice(0, 2).map(call => call[0])).toEqual([
      "/lists/getbytitle('Official_Staff')?$select=Id,Title",
      `/lists(guid'${guid}')?$select=Id,Title`,
    ]);
    for (const [, init] of f.mock.calls.slice(0, 2)) {
      expect(init?.signal).toBe(c.signal);
      expect(init?.spOptions).toMatchObject({ skipRetry: true, retries: 0 });
    }
    for (const [path, init] of f.mock.calls.slice(2)) {
      expect(path).toContain(guid); expect(init?.signal).toBe(c.signal);
    }
  });
  it.each([
    ['M02 conflicting nested GUID', { ...valid, d: { Id: other, Title: title } }],
    ['M02 conflicting nested title', { ...valid, d: { Id: guid, Title: 'Wrong' } }],
    ['M03 missing title', { Id: guid }],
    ['M03 wrong typed Id', { Id: 42, Title: title, d: valid }],
    ['M03 wrong typed Title', { Id: guid, Title: 7, d: valid }],
    ['M03 partial nested', { ...valid, d: { Id: guid } }],
    ['M03 partial root', { Id: guid, d: valid }],
    ['M03 null nested', { ...valid, d: null }],
    ['M04 wrong title', { Id: guid, Title: 'Wrong' }],
    ['M04 wrong GUID', { Id: other, Title: title }],
    ['M04 wrong title case', { Id: guid, Title: title.toLowerCase() }],
    ['M04 untrimmed title', { Id: guid, Title: title+' ' }],
    ['M05 paging alias', { ...valid, nextLink: '/more' }],
    ['M05 nested paging alias', { d: { ...valid, __next: '/more' } }],
    ['M05 collection envelope', { ...valid, value: [] }],
    ['M05 collection count', { ...valid, '@odata.count': 1 }],
    ['M05 error envelope', { ...valid, error: { code: 'fixture' } }],
    ['M05 nested error envelope', { d: { ...valid, 'odata.error': { code: 'fixture' } } }],
    ['M05 malformed payload', [valid]],
  ])('rejects %s without downstream GET or fallback', async (_label, raw) => {
    const f = transport(response(raw)), c = controller();
    await expect(readIrcStaffLanes(client(f), c.signal)).rejects.toThrow();
    expect(f.mock.calls).toHaveLength(1);
  });
  it.each([
    ['second title mismatch', { Id: guid, Title: 'Wrong' }],
    ['second envelope disagreement', { ...valid, d: { Id: other, Title: title } }],
  ])('M06 rejects %s before schema/items', async (_label, second) => {
    const f = transport(response(valid), response(second));
    await expect(readIrcStaffLanes(client(f), controller().signal)).rejects.toThrow();
    expect(f).toHaveBeenCalledTimes(2);
  });
  it.each([401, 403, 404, 500])('M05 HTTP %s never interpreted as successful identity', async status => {
    const f = transport(response(valid, status));
    await expect(readIrcStaffLanes(client(f), controller().signal)).rejects.toThrow();
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('M05 bad JSON never interpreted as absent or successful identity', async () => {
    const f = transport(new Response('{invalid', { status: 200 }));
    await expect(readIrcStaffLanes(client(f), controller().signal)).rejects.toThrow();
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('A01 pre-aborted reader and parser make zero metadata requests', async () => {
    const c = controller(); c.abort(); const f = transport(response(valid));
    await expect(readIrcStaffLanes(client(f), c.signal)).rejects.toHaveProperty('name', 'AbortError');
    await expect(tryGetListMetadata(f, title, opts(c.signal))).rejects.toHaveProperty('name', 'AbortError');
    expect(f).not.toHaveBeenCalled();
  });
  it('A02 abort during first transport, late successful response, never issues second GET', async () => {
    const c = controller(); const f = vi.fn(async () => { c.abort(); return response(valid); });
    await expect(readIrcStaffLanes(client(f), c.signal)).rejects.toHaveProperty('name', 'AbortError');
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0]).toBeDefined();
  });
  it('A03 abort during JSON decode wins over a misleading 404 error in parser', async () => {
    const c = controller(), res = response(valid);
    vi.spyOn(res, 'json').mockImplementation(async () => { c.abort(); throw new Error('404 Not Found'); });
    const f = transport(res);
    await expect(tryGetListMetadata(f, title, opts(c.signal))).rejects.toHaveProperty('name', 'AbortError');
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('A04 abort during second transport prevents schema/items GET', async () => {
    const c = controller(), f = vi.fn<(path: string, init?: SpRequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(response(valid)).mockImplementationOnce(async () => { c.abort(); return response(valid); });
    await expect(readIrcStaffLanes(client(f), c.signal)).rejects.toHaveProperty('name', 'AbortError');
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('A05 abort during transport rejection cannot become null on a 404-shaped error', async () => {
    const c = controller(), f = vi.fn(async () => { c.abort(); throw { status: 404 }; });
    await expect(tryGetListMetadata(f, title, opts(c.signal))).rejects.toHaveProperty('name', 'AbortError');
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('ordinary metadata behavior unchanged when no opt-in: flat wins and fallback title works', async () => {
    const f = transport(response({ Id: '{'+guid+'}', d: { Id: other } }));
    expect(await tryGetListMetadata(f, title)).toEqual({ listId: guid, title });
    expect(f).toHaveBeenCalledWith("/lists/getbytitle('Official_Staff')?$select=Id,Title", { spOptions: undefined });
  });
  it('ordinary 404 metadata remains null', async () => {
    const f = vi.fn().mockRejectedValueOnce({ status: 404 });
    expect(await tryGetListMetadata(f, title)).toBeNull();
  });
});
