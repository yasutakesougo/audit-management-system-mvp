import { afterEach, describe, expect, it, vi } from 'vitest';

import { USAGE_STATUS_VALUES } from '../../typesExtended';
import { InMemoryUserRepository } from '../InMemoryUserRepository';

describe('InMemoryUserRepository terminate', () => {
  afterEach(() => vi.useRealTimers());

  const freezeClock = (instant: string) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(instant));
  };

  it('is idempotent and preserves existing ServiceEndDate', async () => {
    // A future end date exercises explicit termination, not the already-ended early return.
    freezeClock('2026-12-30T23:59:59.999Z');
    const repo = new InMemoryUserRepository([
      {
        Id: 1,
        UserID: 'U-001',
        FullName: '対象利用者',
        IsActive: true,
        ServiceEndDate: '2026-12-31',
      },
    ]);

    const first = await repo.terminate(1);
    const second = await repo.terminate(1);

    expect(first.UsageStatus).toBe(USAGE_STATUS_VALUES.TERMINATED);
    expect(first.IsActive).toBe(false);
    expect(first.ServiceEndDate).toBe('2026-12-31');
    expect(second).toEqual(first);
  });

  it.each([
    ['before', '2026-12-30T23:59:59.999Z', false],
    ['at', '2026-12-31T00:00:00.000Z', true],
    ['after', '2026-12-31T00:00:00.001Z', true],
  ] as const)('observes the existing UTC date-derived termination path %s the boundary', async (_label, instant, alreadyEnded) => {
    freezeClock(instant);
    const repo = new InMemoryUserRepository([{
      Id: 3,
      UserID: 'U-003',
      FullName: '合成境界確認利用者',
      IsActive: true,
      ServiceEndDate: '2026-12-31',
    }]);
    const before = structuredClone(repo.getSnapshot()[0]);
    const listener = vi.fn();
    const unsubscribe = repo.subscribe(listener);
    try {
      const first = await repo.terminate(3);
      const second = await repo.terminate(3);
      expect(first.ServiceEndDate).toBe('2026-12-31');
      expect(second).toEqual(first);
      expect(await repo.getById(3)).toEqual(first);
      if (alreadyEnded) {
        // Characterize the current date-derived early return; do not prescribe the
        // raw UsageStatus/IsActive values or resolve UTC versus JST business policy.
        expect(before.lifecycleStatus).toBe('terminated');
        expect(first).toEqual(before);
        expect(repo.getSnapshot()).toEqual([before]);
        expect(listener).not.toHaveBeenCalled();
      } else {
        expect(before.lifecycleStatus).toBe('active');
        expect(first.UsageStatus).toBe(USAGE_STATUS_VALUES.TERMINATED);
        expect(first.IsActive).toBe(false);
        expect(listener).toHaveBeenCalledTimes(1);
      }
      await expect(repo.update(3, { FullName: '合成更新拒否' }))
        .rejects.toThrow('契約終了の利用者は編集できません。');
      expect(await repo.getById(3)).toEqual(first);
      expect(listener).toHaveBeenCalledTimes(alreadyEnded ? 0 : 1);
    } finally {
      unsubscribe();
    }
  });

  it('rejects update for terminated user', async () => {
    const repo = new InMemoryUserRepository([
      {
        Id: 2,
        UserID: 'U-002',
        FullName: '更新禁止利用者',
        IsActive: true,
      },
    ]);

    await repo.terminate(2);

    await expect(
      repo.update(2, { FullName: '更新後氏名' }),
    ).rejects.toThrow('契約終了の利用者は編集できません。');
  });
});
