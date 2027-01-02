import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { getScheduleKey } from '@/features/daily';
import type { ExecutionRecord } from '@/features/daily/domain/executionRecordTypes';
import { KioskMonthlyRecords } from '../KioskMonthlyRecords';

type ReadRecords = NonNullable<Parameters<typeof KioskMonthlyRecords>[0]['readRecords']>;

const tokyoMonth = (date = new Date()): string => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: '2-digit',
}).format(date);

const shiftMonth = (month: string, offset: number): string => {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber - 1 + offset, 1)).toISOString().slice(0, 7);
};

const dayInMonth = (month: string, day: number): string => (
  `${month}-${String(day).padStart(2, '0')}`
);

// MUI starts the button ripple after 80ms and runs it for 550ms. The dialog
// transition also updates after the click returns. Keep those updates inside act.
const screenSettleMs = 700;

const settleScreen = (): Promise<void> => new Promise((resolve) => {
  setTimeout(resolve, screenSettleMs);
});

const clickAndFinish = async (
  user: { click: (element: Element) => Promise<void> },
  name: string,
): Promise<void> => {
  await act(async () => {
    await user.click(screen.getByRole('button', { name }));
    await settleScreen();
  });
};

const record = (overrides: Partial<ExecutionRecord> = {}): ExecutionRecord => ({
  id: overrides.id ?? '2026-12-02-U001-slot-1',
  date: overrides.date ?? '2026-12-02',
  userId: overrides.userId ?? 'U001',
  scheduleItemId: overrides.scheduleItemId ?? 'slot-1',
  status: overrides.status ?? 'completed',
  ...('supportTitleAtSave' in overrides ? { supportTitleAtSave: overrides.supportTitleAtSave } : {}),
  triggeredBipIds: [],
  memo: overrides.memo ?? '',
  recordedBy: '',
  recordedAt: overrides.recordedAt ?? '2026-12-02T01:00:00.000Z',
});

describe('KioskMonthlyRecords', () => {
  it('does not read until the monthly records dialog opens, then shows the current month', async () => {
    const user = userEvent.setup();
    const month = tokyoMonth();
    const newerDay = dayInMonth(month, 9);
    const olderDay = dayInMonth(month, 1);
    const readRecords = vi.fn<ReadRecords>(async () => [record({
      date: newerDay,
      id: `${newerDay}-U001-slot-1`,
      recordedAt: `${newerDay}T01:00:00.000Z`,
    }), record({
      id: `${olderDay}-U001-slot-1`,
      date: olderDay,
      recordedAt: `${olderDay}T01:00:00.000Z`,
    })]);

    render(<KioskMonthlyRecords userId="U001" userName="山田" readRecords={readRecords} />);
    expect(readRecords).not.toHaveBeenCalled();
    expect(screen.queryByText(`${month}`)).toBeNull();

    await clickAndFinish(user, '月別記録');

    expect(await screen.findByText(`${newerDay} 完了`)).toBeInTheDocument();
    expect(screen.getByText(month)).toBeInTheDocument();
    expect(screen.getByText('山田 様の月別記録')).toBeInTheDocument();
    expect(screen.getByText('業務日が確認できない記録は、この一覧に表示されません')).toBeInTheDocument();
    const dates = screen.getAllByText(new RegExp(`${month}-0[19] 完了`)).map((node) => node.textContent);
    expect(dates).toEqual([`${newerDay} 完了`, `${olderDay} 完了`]);
    expect(readRecords).toHaveBeenCalledTimes(1);
    expect(readRecords.mock.calls[0]?.[0]).toBe('U001');
    expect(readRecords.mock.calls[0]?.[1]).toBe(`${month}-01`);
  });

  it.each(['09:30', '9:30頃', '10:20〜12:00', '10:20/13:45〜10:25/13:50'])(
    'shows the recorded title from a saved time-and-activity key (%s)', async (timeLabel) => {
      const user = userEvent.setup();
      const date = dayInMonth(tokyoMonth(), 8);
      const scheduleItemId = getScheduleKey(timeLabel, '当時の移動支援');
      const readRecords = vi.fn(async () => [
        record({ id: `${date}-U001-${scheduleItemId}`, date, scheduleItemId }),
      ]);
      render(<KioskMonthlyRecords userId="U001" userName="山田" readRecords={readRecords}
        procedures={[{ id: 'mobility', activity: '現在の移動支援' }]} />);

      await clickAndFinish(user, '月別記録');

      expect(screen.getByRole('heading', { name: '当時の移動支援' })).toBeInTheDocument();
      expect(screen.queryByText('現在の移動支援')).not.toBeInTheDocument();
    },
  );

  it('does not infer a title from a malformed saved time label', async () => {
    const user = userEvent.setup();
    const date = dayInMonth(tokyoMonth(), 8);
    const scheduleItemId = getScheduleKey('10:20〜25:00', '読めない形式の支援名');
    const readRecords = vi.fn(async () => [record({
      id: `${date}-U001-${scheduleItemId}`, date, scheduleItemId,
    })]);

    render(<KioskMonthlyRecords userId="U001" userName="山田" readRecords={readRecords} />);
    await clickAndFinish(user, '月別記録');

    expect(screen.getByRole('heading', { name: '支援タイトル未確認' })).toBeInTheDocument();
    expect(screen.queryByText('読めない形式の支援名')).not.toBeInTheDocument();
  });

  it('shows the saved title for a numbered procedure even if the current title changed', async () => {
    const user = userEvent.setup();
    const date = dayInMonth(tokyoMonth(), 8);
    const readRecords = vi.fn(async () => [record({
      id: `${date}-U001-procedure-2`, date, scheduleItemId: 'procedure-2',
      supportTitleAtSave: '保存時の支援名',
    })]);
    render(<KioskMonthlyRecords userId="U001" userName="山田" readRecords={readRecords}
      procedures={[{ id: 'procedure-2', activity: '並び替え後の支援名' }]} />);
    await clickAndFinish(user, '月別記録');
    expect(screen.getByRole('heading', { name: '保存時の支援名' })).toBeInTheDocument();
    expect(screen.queryByText('並び替え後の支援名')).not.toBeInTheDocument();
  });

  it('labels a uniquely matched stable procedure ID as the current title', async () => {
    const user = userEvent.setup();
    const date = dayInMonth(tokyoMonth(), 8);
    const readRecords = vi.fn(async () => [
      record({ id: `${date}-U001-P002`, date, scheduleItemId: 'P002' }),
    ]);
    render(<KioskMonthlyRecords userId="U001" userName="山田" readRecords={readRecords}
      procedures={[{ id: 'P002', activity: '食事の見守り' }]} />);

    await clickAndFinish(user, '月別記録');

    expect(screen.getByRole('heading', { name: '食事の見守り（現行手順名）' })).toBeInTheDocument();
  });

  it.each(['procedure-2', 'P002', 'P003', '09:30|根拠のない名称'])(
    'does not guess a title for an unverified procedure key: %s', async (scheduleItemId) => {
      const user = userEvent.setup();
      const date = dayInMonth(tokyoMonth(), 8);
      const readRecords = vi.fn(async () => [record({
        id: scheduleItemId.includes('|') ? 'legacy-row-without-title' : `${date}-U001-${scheduleItemId}`,
        date,
        scheduleItemId,
      })]);
      render(<KioskMonthlyRecords userId="U001" userName="山田" readRecords={readRecords}
        procedures={[
          { id: 'procedure-2', activity: '入れ替え後の支援' },
          { id: 'P002', activity: '重複候補1' },
          { id: 'P002', activity: '重複候補2' },
        ]} />);

      await clickAndFinish(user, '月別記録');

      expect(screen.getByRole('heading', { name: '支援タイトル未確認' })).toBeInTheDocument();
      expect(screen.queryByText(/入れ替え後の支援|重複候補|根拠のない名称/)).not.toBeInTheDocument();
    },
  );

  it('shows the verified numeric-ID record and never shows another user', async () => {
    const user = userEvent.setup();
    const date = dayInMonth(tokyoMonth(), 8);
    const readRecords = vi.fn(async (id: string) => id === '21' ? [
      record({ id: 'legacy', userId: '21', date, memo: '旧IDで保存した合成記録' }),
      record({ id: 'foreign', userId: 'U099', date, memo: '別の利用者の合成記録' }),
    ] : []);
    render(<KioskMonthlyRecords userId="U001" verifiedUserIds={['U001', '21', '21']}
      userName="山田" readRecords={readRecords} />);
    expect(readRecords).not.toHaveBeenCalled();

    await clickAndFinish(user, '月別記録');

    expect(screen.getByText('旧IDで保存した合成記録')).toBeInTheDocument();
    expect(screen.queryByText('別の利用者の合成記録')).not.toBeInTheDocument();
    expect(readRecords.mock.calls.map(([id]) => id)).toEqual(['U001', '21']);
  });

  it('does not show partial results if the verified numeric-ID read fails', async () => {
    const user = userEvent.setup();
    const readRecords = vi.fn(async (id: string) => {
      if (id === '21') throw new Error('second ID unavailable');
      return [record({ memo: '一部だけ読み取れた合成記録' })];
    });
    render(<KioskMonthlyRecords userId="U001" verifiedUserIds={['U001', '21']}
      userName="山田" readRecords={readRecords} />);

    await clickAndFinish(user, '月別記録');

    expect(screen.getByText(/取得未完了/)).toBeInTheDocument();
    expect(screen.queryByText('一部だけ読み取れた合成記録')).not.toBeInTheDocument();
    expect(screen.queryByText('この月に表示できる記録はありません')).not.toBeInTheDocument();
  });

  it('switches months with the previous and next controls', async () => {
    const user = userEvent.setup();
    const readRecords = vi.fn(async (_userId: string, from: string) => [
      record({ date: from, id: `${from}-U001-slot-1` }),
    ]);
    const month = tokyoMonth();

    render(<KioskMonthlyRecords userId="U001" userName="山田" readRecords={readRecords} />);
    await clickAndFinish(user, '月別記録');
    expect(await screen.findByText(`${month}-01 完了`)).toBeInTheDocument();
    expect(screen.getByText(month)).toBeInTheDocument();

    await clickAndFinish(user, '前月');
    const previous = shiftMonth(month, -1);
    expect(await screen.findByText(`${previous}-01 完了`)).toBeInTheDocument();
    expect(screen.getByText(previous)).toBeInTheDocument();
    expect(readRecords).toHaveBeenLastCalledWith('U001', `${previous}-01`, expect.any(String), expect.any(AbortSignal));

    await clickAndFinish(user, '翌月');
    expect(await screen.findByText(`${month}-01 完了`)).toBeInTheDocument();
    expect(screen.getByText(month)).toBeInTheDocument();
    expect(readRecords.mock.calls.at(-1)?.[1]).toBe(`${month}-01`);
  });

  it('keeps an unfinished read distinct from a finished month with no records', async () => {
    const user = userEvent.setup();
    const readRecords = vi.fn()
      .mockRejectedValueOnce(new Error('page 2 failed'))
      .mockResolvedValueOnce([]);

    const view = render(<KioskMonthlyRecords userId="U001" userName="山田" readRecords={readRecords} />);
    await clickAndFinish(user, '月別記録');

    expect(await screen.findByText('取得未完了。月別記録を開き直して再取得してください。')).toBeInTheDocument();
    expect(screen.queryByText('この月に表示できる記録はありません')).toBeNull();
    expect(screen.getByText('業務日が確認できない記録は、この一覧に表示されません')).toBeInTheDocument();

    await clickAndFinish(user, '閉じる');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    await clickAndFinish(user, '月別記録');
    expect(await screen.findByText('この月に表示できる記録はありません')).toBeInTheDocument();
    expect(screen.queryByText('取得未完了。月別記録を開き直して再取得してください。')).toBeNull();
    view.unmount();
  });

  it('does not read for a different user until that user opens monthly records', async () => {
    const user = userEvent.setup();
    const readRecords = vi.fn<ReadRecords>(async () => []);
    const view = render(<KioskMonthlyRecords userId="U001" userName="山田" readRecords={readRecords} />);

    view.rerender(<KioskMonthlyRecords userId="U002" userName="佐藤" readRecords={readRecords} />);
    expect(readRecords).not.toHaveBeenCalled();

    await clickAndFinish(user, '月別記録');
    expect(await screen.findByText('佐藤 様の月別記録')).toBeInTheDocument();
    expect(readRecords).toHaveBeenCalledTimes(1);
    expect(readRecords.mock.calls[0]?.[0]).toBe('U002');
  });

  it('drops the previous user when the open dialog changes users', async () => {
    const user = userEvent.setup();
    const month = tokyoMonth();
    const previousMonth = shiftMonth(month, -1);
    const currentUserRecord = `${dayInMonth(month, 3)} 完了`;
    const nextUserRecord = `${dayInMonth(previousMonth, 20)} スキップ`;
    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const readRecords = vi.fn(async (userId: string) => {
      if (userId === 'U001') {
        await firstGate;
        return [record({
          userId: 'U001',
          date: dayInMonth(month, 3),
          id: 'u001',
        })];
      }
      return [record({
        userId: 'U002',
        date: dayInMonth(previousMonth, 20),
        id: 'u002',
        status: 'skipped',
      })];
    });

    const view = render(<KioskMonthlyRecords userId="U001" userName="山田" readRecords={readRecords} />);
    await clickAndFinish(user, '月別記録');
    expect(await screen.findByText('取得中…')).toBeInTheDocument();

    await act(async () => {
      view.rerender(<KioskMonthlyRecords userId="U002" userName="佐藤" readRecords={readRecords} />);
      await settleScreen();
    });
    expect(await screen.findByText(nextUserRecord)).toBeInTheDocument();
    expect(screen.queryByText(currentUserRecord)).toBeNull();
    expect(screen.getByText('佐藤 様の月別記録')).toBeInTheDocument();

    await act(async () => {
      releaseFirst?.();
      await firstGate;
      await settleScreen();
    });
    await waitFor(() => {
      expect(screen.queryByText(currentUserRecord)).toBeNull();
    });
    expect(screen.getByText(nextUserRecord)).toBeInTheDocument();
  });
});
