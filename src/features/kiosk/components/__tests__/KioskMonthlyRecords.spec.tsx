import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ExecutionRecord } from '@/features/daily/domain/executionRecordTypes';
import { KioskMonthlyRecords } from '../KioskMonthlyRecords';

const tokyoMonth = (date = new Date()): string => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: '2-digit',
}).format(date);

const shiftMonth = (month: string, offset: number): string => {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber - 1 + offset, 1)).toISOString().slice(0, 7);
};

const record = (overrides: Partial<ExecutionRecord> = {}): ExecutionRecord => ({
  id: overrides.id ?? '2026-12-02-U001-slot-1',
  date: overrides.date ?? '2026-12-02',
  userId: overrides.userId ?? 'U001',
  scheduleItemId: overrides.scheduleItemId ?? 'slot-1',
  status: overrides.status ?? 'completed',
  triggeredBipIds: [],
  memo: overrides.memo ?? '',
  recordedBy: '',
  recordedAt: overrides.recordedAt ?? '2026-12-02T01:00:00.000Z',
});

describe('KioskMonthlyRecords', () => {
  it('does not read until the monthly records dialog opens, then shows the current month', async () => {
    const user = userEvent.setup();
    const readRecords = vi.fn(async () => [record({ date: '2026-12-09' }), record({
      id: '2026-12-01-U001-slot-1',
      date: '2026-12-01',
    })]);
    const month = tokyoMonth();

    render(<KioskMonthlyRecords userId="U001" userName="山田" readRecords={readRecords} />);
    expect(readRecords).not.toHaveBeenCalled();
    expect(screen.queryByText(`${month}`)).toBeNull();

    await user.click(screen.getByRole('button', { name: '月別記録' }));

    expect(await screen.findByText('2026-12-09 完了')).toBeInTheDocument();
    expect(screen.getByText(month)).toBeInTheDocument();
    expect(screen.getByText('山田 様の月別記録')).toBeInTheDocument();
    expect(screen.getByText('業務日が確認できない記録は、この一覧に表示されません')).toBeInTheDocument();
    const dates = screen.getAllByText(/2026-12-0[19] 完了/).map((node) => node.textContent);
    expect(dates).toEqual(['2026-12-09 完了', '2026-12-01 完了']);
    expect(readRecords).toHaveBeenCalledTimes(1);
    expect(readRecords.mock.calls[0]?.[0]).toBe('U001');
    expect(readRecords.mock.calls[0]?.[1]).toBe(`${month}-01`);
  });

  it('switches months with the previous and next controls', async () => {
    const user = userEvent.setup();
    const readRecords = vi.fn(async (_userId: string, from: string) => [
      record({ date: from, id: `${from}-U001-slot-1` }),
    ]);
    const month = tokyoMonth();

    render(<KioskMonthlyRecords userId="U001" userName="山田" readRecords={readRecords} />);
    await user.click(screen.getByRole('button', { name: '月別記録' }));
    expect(await screen.findByText(month)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '前月' }));
    const previous = shiftMonth(month, -1);
    expect(await screen.findByText(previous)).toBeInTheDocument();
    expect(readRecords).toHaveBeenLastCalledWith('U001', `${previous}-01`, expect.any(String), expect.any(AbortSignal));

    await user.click(screen.getByRole('button', { name: '翌月' }));
    expect(await screen.findByText(month)).toBeInTheDocument();
    expect(readRecords.mock.calls.at(-1)?.[1]).toBe(`${month}-01`);
  });

  it('keeps an unfinished read distinct from a finished month with no records', async () => {
    const user = userEvent.setup();
    const readRecords = vi.fn()
      .mockRejectedValueOnce(new Error('page 2 failed'))
      .mockResolvedValueOnce([]);

    const view = render(<KioskMonthlyRecords userId="U001" userName="山田" readRecords={readRecords} />);
    await user.click(screen.getByRole('button', { name: '月別記録' }));

    expect(await screen.findByText('取得未完了。月別記録を開き直して再取得してください。')).toBeInTheDocument();
    expect(screen.queryByText('この月に表示できる記録はありません')).toBeNull();
    expect(screen.getByText('業務日が確認できない記録は、この一覧に表示されません')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '閉じる' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    await user.click(screen.getByRole('button', { name: '月別記録' }));
    expect(await screen.findByText('この月に表示できる記録はありません')).toBeInTheDocument();
    expect(screen.queryByText('取得未完了。月別記録を開き直して再取得してください。')).toBeNull();
    view.unmount();
  });

  it('does not read for a different user until that user opens monthly records', async () => {
    const user = userEvent.setup();
    const readRecords = vi.fn(async () => []);
    const view = render(<KioskMonthlyRecords userId="U001" userName="山田" readRecords={readRecords} />);

    view.rerender(<KioskMonthlyRecords userId="U002" userName="佐藤" readRecords={readRecords} />);
    expect(readRecords).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '月別記録' }));
    expect(await screen.findByText('佐藤 様の月別記録')).toBeInTheDocument();
    expect(readRecords).toHaveBeenCalledTimes(1);
    expect(readRecords.mock.calls[0]?.[0]).toBe('U002');
  });

  it('drops the previous user when the open dialog changes users', async () => {
    const user = userEvent.setup();
    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const readRecords = vi.fn(async (userId: string) => {
      if (userId === 'U001') {
        await firstGate;
        return [record({ userId: 'U001', date: '2026-12-03', id: 'u001' })];
      }
      return [record({ userId: 'U002', date: '2026-11-20', id: 'u002', status: 'skipped' })];
    });

    const view = render(<KioskMonthlyRecords userId="U001" userName="山田" readRecords={readRecords} />);
    await user.click(screen.getByRole('button', { name: '月別記録' }));
    expect(await screen.findByText('取得中…')).toBeInTheDocument();

    view.rerender(<KioskMonthlyRecords userId="U002" userName="佐藤" readRecords={readRecords} />);
    expect(await screen.findByText('2026-11-20 スキップ')).toBeInTheDocument();
    expect(screen.queryByText('2026-12-03 完了')).toBeNull();
    expect(screen.getByText('佐藤 様の月別記録')).toBeInTheDocument();

    releaseFirst?.();
    await waitFor(() => {
      expect(screen.queryByText('2026-12-03 完了')).toBeNull();
    });
    expect(screen.getByText('2026-11-20 スキップ')).toBeInTheDocument();
  });
});
