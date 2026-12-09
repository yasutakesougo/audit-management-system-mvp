import { describe, expect, it, vi } from 'vitest';
import { SharePointExecutionRecordRepository } from '../SharePointExecutionRecordRepository';
import { __clearDailyRecordSchemaResolverCachesForTests } from '../modules/SchemaResolver';

type Row = {
  Id: number;
  Title: string;
  User_x0020_ID: string;
  Status: string;
};

const ok = (body: unknown) => ({
  ok: true,
  json: async () => body,
});

const row = (id: number, userId: string, date: string, status = 'completed'): Row => ({
  Id: id,
  Title: `${date}-${userId}-slot-${id}`,
  User_x0020_ID: userId,
  Status: status,
});

const lastIdOf = (url: string): number => {
  const match = decodeURIComponent(url).match(/ID gt (\d+)/);
  return match ? Number(match[1]) : -1;
};

const isRangeQuery = (url: string): boolean => {
  const decoded = decodeURIComponent(url);
  return decoded.includes('ID gt') && decoded.includes('User_x0020_ID eq');
};

const createRepo = (
  pages: (url: string, init?: RequestInit) => Promise<{ ok: boolean; json: () => Promise<unknown> }>,
) => {
  const spFetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('lists?$select=Title') || url.includes('/fields')) return ok({ value: [] });
    if (isRangeQuery(url)) return pages(url, init);
    return ok({ value: [] });
  });
  __clearDailyRecordSchemaResolverCachesForTests();
  return {
    spFetch,
    repo: new SharePointExecutionRecordRepository({ spFetch }),
  };
};

describe('SharePointExecutionRecordRepository monthly range', () => {
  it('reads every page and keeps only the requested user', async () => {
    const { repo, spFetch } = createRepo(async (url) => {
      const lastId = lastIdOf(url);
      if (lastId === 0) return ok({ value: [row(4, 'U001', '2026-12-01')], 'odata.nextLink': 'https://evil.example/next' });
      if (lastId === 4) {
        return ok({
          value: [row(8, 'U002', '2026-12-02'), row(9, 'U001', '2026-12-15', 'skipped')],
        });
      }
      return ok({ value: [] });
    });

    const records = await repo.getCompleteRecordsInRange('U001', '2026-12-01', '2026-12-31');

    expect(records.map((record) => record.date).sort()).toEqual(['2026-12-01', '2026-12-15']);
    expect(records.every((record) => record.userId === 'U001')).toBe(true);
    expect(spFetch.mock.calls.map(([url]) => String(url)).some((url) => url.includes('evil.example'))).toBe(false);
    expect(spFetch.mock.calls.map(([url]) => String(url)).some((url) => decodeURIComponent(url).includes('ID gt 9'))).toBe(true);
  });

  it('resolves an empty array only after the completion page', async () => {
    const { repo } = createRepo(async () => ok({ value: [] }));

    await expect(repo.getCompleteRecordsInRange('U001', '2026-12-01', '2026-12-31')).resolves.toEqual([]);
  });

  it('rejects a failed later page instead of returning the rows already read', async () => {
    const { repo } = createRepo(async (url) => {
      const lastId = lastIdOf(url);
      if (lastId === 0) return ok({ value: [row(1, 'U001', '2026-12-01')] });
      return { ok: false, status: 500, statusText: 'Server Error', json: async () => ({}) };
    });

    await expect(repo.getCompleteRecordsInRange('U001', '2026-12-01', '2026-12-31'))
      .rejects.toThrow(/Range lookup failed: 500/);
  });

  it('stops an aborted page walk without returning the first page', async () => {
    const controller = new AbortController();
    const { repo, spFetch } = createRepo(async (url, init) => {
      const lastId = lastIdOf(url);
      if (lastId === 0) {
        controller.abort();
        return ok({ value: [row(1, 'U001', '2026-12-01')] });
      }
      if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
      return ok({ value: [row(2, 'U001', '2026-12-02')] });
    });

    await expect(repo.getCompleteRecordsInRange('U001', '2026-12-01', '2026-12-31', controller.signal))
      .rejects.toMatchObject({ name: 'AbortError' });
    const rangeCalls = spFetch.mock.calls.filter(([url]) => isRangeQuery(String(url)));
    expect(rangeCalls.length).toBeLessThanOrEqual(2);
    expect(rangeCalls.some(([url]) => lastIdOf(String(url)) > 1)).toBe(false);
  });

  it('keeps a real title date, including a leap day, and ignores save timestamps', async () => {
    const { repo } = createRepo(async (url) => {
      const lastId = lastIdOf(url);
      if (lastId !== 0) return ok({ value: [] });
      return ok({
        value: [
          row(1, 'U001', '2024-02-29'),
          { ...row(2, 'U001', '2024-02-01'), Title: '2025-02-29-U001-slot-2' },
          { ...row(3, 'U001', '2024-02-01'), Title: '2024-02-30-U001-slot-3' },
          { ...row(4, 'U001', '2024-02-01'), Title: '2024-02-2' },
          { ...row(5, 'U001', '2024-02-01'), Title: '' },
          {
            ...row(6, 'U001', '2024-02-01'),
            Title: 'saved-later',
            Created: '2024-02-15T00:00:00Z',
            Recorded_x0020_At: '2024-02-15T00:00:00Z',
          },
          {
            ...row(7, 'U001', '2026-11-30'),
            Created: '2026-12-01T00:00:00Z',
            Recorded_x0020_At: '2026-12-01T00:00:00Z',
          },
          row(8, 'U002', '2024-02-29'),
        ],
      });
    });

    const leapMonth = await repo.getCompleteRecordsInRange('U001', '2024-02-01', '2024-02-29');
    expect(leapMonth.map((record) => record.date)).toEqual(['2024-02-29']);
    expect(leapMonth.every((record) => record.userId === 'U001')).toBe(true);

    const november = await repo.getCompleteRecordsInRange('U001', '2026-11-01', '2026-11-30');
    expect(november.map((record) => record.date)).toEqual(['2026-11-30']);

    const december = await repo.getCompleteRecordsInRange('U001', '2026-12-01', '2026-12-31');
    expect(december).toEqual([]);
  });

  it('rejects when another data page still arrives after the page cap', async () => {
    const { repo } = createRepo(async (url) => {
      const lastId = lastIdOf(url);
      return ok({ value: [row(lastId + 1, 'U001', '2026-12-01')] });
    });

    await expect(repo.getCompleteRecordsInRange('U001', '2026-12-01', '2026-12-31'))
      .rejects.toThrow(/page limit exceeded/);
  });
});
