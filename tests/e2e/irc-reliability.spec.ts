import { expect, test } from '@playwright/test';
import { isIrcPlanItems, setupIrcV0Fixture } from './_helpers/setupIrcV0Fixture';

/** Canonical IRC V0: verified active lanes remain visible when plan GET fails. */
test.describe('Integrated Resource Calendar Reliability', () => {
  test('Seed Constant Display: lanes remain visible during event fetch failure', async ({ page }) => {
    const fixture = await setupIrcV0Fixture(page, []);
    await page.goto('/admin/integrated-resource-calendar');
    await expect(page.getByText('田中 太郎')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('鈴木 花子')).toBeVisible();
    await expect(page.getByTestId('irc-staff-state')).toHaveText('スタッフ 2件（取得完了）');
    await expect(page.getByTestId('irc-plan-state')).toHaveText('公開計画 0件（取得完了）');
    await fixture.verifyReads();
    fixture.setPlanFault('error');
    await page.reload();
    await expect(page.getByText('田中 太郎')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('鈴木 花子')).toBeVisible();
    await expect(page.getByTestId('irc-error-alert')).toContainText('データの読み込みに失敗しました', { timeout: 10000 });
    await expect(page.getByTestId('irc-plan-state')).toHaveText('予定取得未完了（件数未確認）');
    await fixture.verifyReads(2,{plan:1});
    expect(fixture.receipts.filter(r=>r.kind==='plan-items' && r.status===500)).toHaveLength(1);
    expect(fixture.reads.some(url => isIrcPlanItems(new URL(url)))).toBe(true);
    expect(fixture.writes).toEqual([]);
  });
});
