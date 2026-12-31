import { expect, test } from '@playwright/test';
import { setupIrcV0Fixture } from './_helpers/setupIrcV0Fixture';

/** IRC V0 intentionally replaces editable PvsA/actual and synthetic warning contracts. See docs/testing/irc-v0-contract.md. */
test.describe('IntegratedResourceCalendarPage', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('smoke: renders page shell and calendar', async ({ page }) => {
    const fixture = await setupIrcV0Fixture(page);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/admin/integrated-resource-calendar');
    await expect(page.getByTestId('irc-page')).toBeVisible();
    await expect(page.getByRole('heading', { name: '統合リソースカレンダー' })).toBeVisible();
    await expect(page.locator('.fc-toolbar')).toBeVisible();
    await expect(page.getByTestId('irc-day')).toHaveValue(fixture.day);
    await expect(page.getByTestId('irc-plan-101')).toBeVisible();
    await expect(page.getByTestId('irc-plan-102')).toBeVisible();
    expect(errors).toEqual([]);
    await fixture.verifyReads();
    expect(fixture.writes).toEqual([]);
  });

  test('shows only verified active staff and public planned events; no actualized/edit actions', async ({ page }) => {
    const fixture = await setupIrcV0Fixture(page);
    await page.goto('/admin/integrated-resource-calendar');
    await expect(page.getByText('田中 太郎')).toBeVisible();
    await expect(page.getByText('鈴木 花子')).toBeVisible();
    await expect(page.getByText('非活動職員')).toHaveCount(0);
    await expect(page.getByTestId('irc-plan-state')).toHaveText('公開計画 2件（取得完了）');
    await expect(page.getByText('非公開タイトル')).toHaveCount(0);
    await expect(page.getByText('チーム限定タイトル')).toHaveCount(0);
    await expect(page.getByText('キャンセルタイトル')).toHaveCount(0);
    await page.getByTestId('irc-plan-101').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /編集|削除|作成/ })).toHaveCount(0);
    await expect(page.getByTestId('irc-event-locked')).toHaveCount(0);
    await fixture.verifyReads();
    expect(fixture.writes).toEqual([]);
  });

  test('prevents dragging of all planned events and preserves their exact time and lane', async ({ page }) => {
    const fixture = await setupIrcV0Fixture(page);
    await page.goto('/admin/integrated-resource-calendar');
    const event = page.getByTestId('irc-plan-101');
    await expect(event).toBeVisible();
    await expect(event).toHaveAttribute('data-start', '09:00');
    await expect(event).toHaveAttribute('data-end', '18:30');
    const position = await event.boundingBox();
    if (!position) throw new Error('Read-only planned event missing layout');
    await event.hover();
    await page.mouse.down();
    await page.mouse.move(position.x + 100, position.y + 30, { steps: 4 });
    await page.mouse.up();
    await expect(event).toHaveAttribute('data-start', '09:00');
    await expect(event).toHaveAttribute('data-end', '18:30');
    expect(await event.boundingBox()).toEqual(position);
    await fixture.verifyReads();
    expect(fixture.writes).toEqual([]);
  });

  test('does not synthesize warnings for long plans; date is JST in a different browser timezone', async ({ page }) => {
    const fixture = await setupIrcV0Fixture(page);
    await page.goto('/admin/integrated-resource-calendar');
    await expect(page.getByTestId('irc-day')).toHaveValue(fixture.day);
    await expect(page.getByTestId('irc-plan-101')).toContainText('09:00–18:30 公開計画A');
    await expect(page.getByTestId('irc-resource-warning-staff-2')).toHaveCount(0);
    await expect(page.getByText(/⚠️|実績が更新されました/)).toHaveCount(0);
    await page.getByRole('button', { name: '翌日' }).click();
    await expect(page.getByTestId('irc-plan-state')).toHaveText('公開計画 0件（取得完了）');
    await expect(page.getByTestId('irc-plan-101')).toHaveCount(0);
    await expect(page.getByText('田中 太郎')).toBeVisible();
    await fixture.verifyReads(2);
    expect(fixture.writes).toEqual([]);
  });

  test('unexpected private plan response is never displayed and cannot be called empty', async ({ page }) => {
    const fixture = await setupIrcV0Fixture(page);
    fixture.setPlanFault('private');
    await page.goto('/admin/integrated-resource-calendar');
    await expect(page.getByText('田中 太郎')).toBeVisible();
    await expect(page.getByTestId('irc-plan-state')).toHaveText('予定取得未完了（件数未確認）');
    await expect(page.getByText('秘密タイトル')).toHaveCount(0);
    await fixture.verifyReads();
    expect(fixture.writes).toEqual([]);
  });

  test('staff GET failure never displays fake empty lanes or plan titles', async ({ page }) => {
    const fixture = await setupIrcV0Fixture(page);
    fixture.setStaffFault('error');
    await page.goto('/admin/integrated-resource-calendar');
    await expect(page.getByTestId('irc-staff-state')).toHaveText('スタッフ取得未完了（件数未確認）');
    await expect(page.getByTestId('irc-plan-state')).toHaveText('予定取得未完了（件数未確認）');
    await expect(page.getByTestId('irc-plan-101')).toHaveCount(0);
    await expect(page.locator('.fc-toolbar')).toHaveCount(0);
    await fixture.verifyReads(1,{staff:1});
    expect(fixture.writes).toEqual([]);
  });
});
