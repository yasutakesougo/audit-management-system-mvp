import { describe, expect, it, vi } from 'vitest';
import { InMemoryDataProvider } from '@/lib/data/inMemoryDataProvider';
import { DataProviderUserRepository } from '../DataProviderUserRepository';

const valid = { Id: 7, UserID: '12345', FullName: '正常行', IsActive: true };

async function setup() {
  const provider = new InMemoryDataProvider();
  await provider.seed('Users_Master', [valid, { ...valid, Id: 8, UserID: 12345, FullName: '異常行' }]);
  const repo = new DataProviderUserRepository({ provider, listTitle: 'Users_Master' });
  const writes = [
    vi.spyOn(provider, 'createItem'),
    vi.spyOn(provider, 'updateItem'),
    vi.spyOn(provider, 'deleteItem'),
  ];
  return { repo, provider, writes };
}

describe('Users_Master identity boundary', () => {
  it('isolates malformed rows before joins, without assigning a replacement identity', async () => {
    const { repo, provider } = await setup();
    vi.spyOn(provider, 'listItems').mockResolvedValueOnce([
      valid,
      { ...valid, Id: '7', FullName: '文字列' },
      { ...valid, Id: 'INVALID', FullName: '不正' },
      { ...valid, Id: 8, UserID: 12345, FullName: '数値' },
      { ...valid, Id: 9, UserID: '', FullName: '空欄' },
    ]);
    const onInvalidIdentities = vi.fn();
    const rows = await repo.getAll({ onInvalidIdentities });
    expect(rows.map(row => [row.Id, row.UserID])).toEqual([[7, '12345']]);
    expect(onInvalidIdentities).toHaveBeenCalledWith([
      { name: '文字列', reason: 'invalid' },
      { name: '不正', reason: 'invalid' },
      { name: '数値', reason: 'invalid' },
      { name: '空欄', reason: 'missing' },
    ]);
  });

  it('rejects malformed and mismatched targets before any write', async () => {
    const { repo, provider, writes } = await setup();
    for (const id of [8, NaN, 'INVALID', '07', '7e0']) {
      await expect(repo.update(id, { FullName: '拒否' })).rejects.toThrow();
      await expect(repo.terminate(id)).rejects.toThrow();
      await expect(repo.remove(id)).rejects.toThrow();
    }
    vi.spyOn(provider, 'getItemById').mockResolvedValue({ ...valid, Id: 9 });
    await expect(repo.update(7, { FullName: '拒否' })).rejects.toThrow();
    for (const write of writes) expect(write).not.toHaveBeenCalled();
  });

  it('updates only the valid row once when the other UserID is a number', async () => {
    const { repo, writes } = await setup();
    const saved = await repo.update(7, { FullName: '更新後' });
    expect(saved).toMatchObject({ Id: 7, UserID: '12345', FullName: '更新後' });
    expect(writes[0].mock.calls.map(([list]) => list)).toEqual(['UserTransport_Settings']);
    expect(writes[0].mock.calls[0][1]).toMatchObject({ UserID: '12345' });
    expect(writes[1].mock.calls.map(([list, id]) => [list, id])).toEqual([['Users_Master', 7]]);
    expect(writes[2]).not.toHaveBeenCalled();
  });
});
