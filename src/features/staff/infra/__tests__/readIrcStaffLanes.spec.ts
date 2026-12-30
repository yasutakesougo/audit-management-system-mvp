import { describe, expect, it, vi } from 'vitest';
import { readIrcStaffLanes } from '../readIrcStaffLanes';
import type { IrcStaffReadClient } from '../readIrcStaffLanes';

const names = ['Id', 'StaffID', 'FullName', 'IsActive'];
const row = { Id: 1, StaffID: 'S-001', FullName: '田中 太郎', IsActive: true };
function fixture(rows: unknown[], schema = names) {
  const client = { getListFieldInternalNames: vi.fn().mockResolvedValue(new Set(schema)), listItems: vi.fn().mockResolvedValue(rows), tryGetListMetadata: vi.fn() };
  const signal = new AbortController().signal;
  return { client, signal, read: () => readIrcStaffLanes(client as unknown as IrcStaffReadClient, signal) };
}
describe('IRC active staff strict observation', () => {
  it('reads only canonical active fields with complete enumeration', async () => {
    const f = fixture([row]);
    expect(await f.read()).toEqual([{ id: 'S-001', title: '田中 太郎' }]);
    expect(f.client.getListFieldInternalNames).toHaveBeenCalledWith('Staff_Master', { requireComplete: true, signal: f.signal });
    expect(f.client.listItems).toHaveBeenCalledWith('Staff_Master', expect.objectContaining({ select: names, filter: 'IsActive eq true', requireComplete: true, signal: f.signal }));
  });
  it(' accepts complete zero', async () => { expect(await fixture([]).read()).toEqual([]); });
  it.each([
    [{ ...row, IsActive: false }], [{ ...row, IsActive: 'true' }], [{ ...row, Id: '1' }],
    [{ ...row, FullName: undefined }], [row, { ...row, Id: 2 }], [row, { ...row, Id: 2, StaffID: 'S001' }],
    [row, { ...row, StaffID: 'S-002' }],
  ])('rejects incomplete, inactive or ambiguous rows %#', async (...rows) => {
    await expect(fixture(rows).read()).rejects.toThrow();
  });
  it('rejects schema alias and failed GET', async () => {
    const bad = fixture([row], ['Id', 'StaffId', 'FullName', 'IsActive']);
    await expect(bad.read()).rejects.toThrow();
    expect(bad.client.listItems).not.toHaveBeenCalled();
    const fail = fixture([]); fail.client.listItems.mockRejectedValue(new Error('500'));
    await expect(fail.read()).rejects.toThrow();
  });
});

const configured = vi.hoisted(() => ({ title: '', guid: '' }));
vi.mock('@/lib/env', async original => {
  const actual = await original<typeof import('@/lib/env')>();
  return { ...actual, readEnv: (key: string, fallback?: string) => key === 'VITE_SP_LIST_STAFF' ? configured.title : key === 'VITE_SP_LIST_STAFF_GUID' ? configured.guid : actual.readEnv(key, fallback) };
});
const guid = '12345678-abcd-1234-abcd-123456789abc';
const otherGuid = '87654321-abcd-1234-abcd-123456789abc';
describe('IRC staff configured authoritative identity', () => {
  it('uses configured name, not default Staff_Master', async () => {
    configured.title = 'Official_Staff'; configured.guid = '';
    try {
      const f = fixture([row]);
      await f.read();
      expect(f.client.getListFieldInternalNames).toHaveBeenCalledWith('Official_Staff', expect.anything());
      expect(f.client.listItems).toHaveBeenCalledWith('Official_Staff', expect.anything());
    } finally { configured.title = ''; }
  });
  it('uses explicit GUID including braces, and guid: title', async () => {
    for (const conf of [{ title: '', guid: '{'+guid+'}' }, { title: 'guid:'+guid, guid: '' }]) {
      Object.assign(configured, conf);
      try {
        const f = fixture([row]); await f.read();
        expect(f.client.getListFieldInternalNames).toHaveBeenCalledWith(guid, expect.anything());
        expect(f.client.listItems).toHaveBeenCalledWith(guid, expect.anything());
      } finally { configured.title = ''; configured.guid = ''; }
    }
  });
  it('rejects malformed or contradictory GUID inputs before row lookup', async () => {
    for (const conf of [{ title: '', guid: 'not-guid' }, { title: 'guid:bad', guid: '' }, { title: 'guid:'+guid, guid: otherGuid }]) {
      Object.assign(configured, conf);
      try { const f = fixture([row]); await expect(f.read()).rejects.toThrow(); expect(f.client.listItems).not.toHaveBeenCalled(); }
      finally { configured.title = ''; configured.guid = ''; }
    }
  });
});

it('requires matching explicit title/GUID metadata, never reads mismatched or unavailable master', async () => {
  configured.title = 'Official_Staff'; configured.guid = guid;
  try {
    const good = fixture([row]);
    good.client.tryGetListMetadata.mockResolvedValue({ listId: guid, title: 'Official_Staff' });
    expect(await good.read()).toEqual([{ id: 'S-001', title: '田中 太郎' }]);
    expect(good.client.tryGetListMetadata.mock.calls.map(c => c[0])).toEqual(['Official_Staff', guid]);
    expect(good.client.listItems).toHaveBeenCalledWith(guid, expect.anything());
    for (const wrong of [null, { listId: otherGuid, title: 'Wrong' }]) {
      const bad = fixture([row]); bad.client.tryGetListMetadata.mockResolvedValueOnce(wrong).mockResolvedValueOnce({ listId: guid });
      await expect(bad.read()).rejects.toThrow(); expect(bad.client.listItems).not.toHaveBeenCalled();
    }
  } finally { configured.title = ''; configured.guid = ''; }
});
