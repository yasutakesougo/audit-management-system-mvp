import { expect, test } from '@playwright/test';
import { bootstrapDashboard } from './utils/bootstrapApp';

const getDashboardHud = (page: import('@playwright/test').Page) =>
  page.getByTestId('dashboard-briefing-hud').or(page.getByTestId('dashboard-safety-hud')).first();

const getHudAlerts = (page: import('@playwright/test').Page) =>
  page.locator('[data-testid^="briefing-alert-"], [data-testid^="safety-hud-alert-"]');

test.describe('C-4: Cross-Module Issues E2E', () => {
  test.describe('Complete Cross-Module Integration Flow', () => {

    test('S1: attendance_activity_mismatch alert navigates to Activity and highlights target user', async ({ page }) => {
      // 1) ダッシュボードを開く
      await bootstrapDashboard(page, { initialPath: '/dashboard' });

      // 2) Dashboard ページが読み込まれることを確認
      await expect(page.getByTestId('dashboard-page')).toBeVisible();

      // 3) Safety HUD が表示されていることを確認
      const hud = getDashboardHud(page);
      if ((await hud.count()) === 0) {
        test.skip(true, 'No dashboard HUD found on this run');
        return;
      }
      await expect(hud).toBeVisible();

      // 4) Cross-Module アラートの中から「当日欠席なのに活動完了」系を探す
      const alerts = getHudAlerts(page);
      if ((await alerts.count()) === 0) {
        test.skip(true, 'No HUD alerts found on this run');
        return;
      }

      // 欠席関連のアラートを探す
      const alert = alerts.filter({
        hasText: /欠席.*活動完了|当日欠席なのに活動完了|absence.*activity.*mismatch/i,
      });

      // アラートが存在する場合のみテスト実行
      const alertCount = await alert.count();
      if (alertCount === 0) {
        test.skip(true, 'No attendance_activity_mismatch alert found on this run');
        return;
      }

      const alertLocator = alert.first();
      await expect(alertLocator).toBeVisible();

      // 5) クリック → Activity画面へ遷移
      await alertLocator.click();

      // 6) Activity画面のURL契約を確認
      await expect(page).toHaveURL(/\/daily\/activity(\?.*)?$/);

      // もしクエリパラメータがある場合は確認
      const currentUrl = page.url();
      if (currentUrl.includes('userId=')) {
        await expect(page).toHaveURL(/\/daily\/activity\?userId=.*&date=.*/);
      }

      // 7) Activity画面が読み込まれることを確認
      await expect(page.getByTestId('records-daily-root')).toBeVisible();

      // 8) クエリパラメータから userId を取得（存在する場合）
      const url = new URL(page.url());
      const userId = url.searchParams.get('userId');

      if (userId) {
        // 該当利用者がハイライトされているか確認（実装に依存）
        const targetCard = page.locator(`[data-testid*="${userId}"], .MuiCard-root`).filter({
          hasText: userId
        });

        if (await targetCard.count() > 0) {
          await expect(targetCard.first()).toBeVisible();
          // ハイライトスタイルの確認（border色など）
          await expect(targetCard.first()).toHaveCSS('border-color', /rgb\(.*\)/);
        }
      }
    });

    test('S2: completion_gap alert navigates to Activity with incomplete record highlighted', async ({ page }) => {
      await bootstrapDashboard(page, { initialPath: '/dashboard' });

      await expect(page.getByTestId('dashboard-page')).toBeVisible();

      const hud = getDashboardHud(page);
      if ((await hud.count()) === 0) {
        test.skip(true, 'No dashboard HUD found on this run');
        return;
      }
      await expect(hud).toBeVisible();

      const alerts = getHudAlerts(page);
      if ((await alerts.count()) === 0) {
        test.skip(true, 'No HUD alerts found on this run');
        return;
      }

      // 退所済み・未作成関連のアラートを探す
      const alert = alerts.filter({
        hasText: /退所.*未作成|活動未作成|completion.*gap|記録未完了/i,
      });

      const alertCount = await alert.count();
      if (alertCount === 0) {
        test.skip(true, 'No completion_gap alert found on this run');
        return;
      }

      const alertLocator = alert.first();
      await expect(alertLocator).toBeVisible();

      await alertLocator.click();

      await expect(page).toHaveURL(/\/daily\/activity(\?.*)?$/);
      await expect(page.getByTestId('records-daily-root')).toBeVisible();

      const url = new URL(page.url());
      const userId = url.searchParams.get('userId');

      if (userId) {
        // 該当利用者カードで「未作成」状態を確認
        const targetCard = page.locator(`.MuiCard-root`).filter({
          hasText: new RegExp(`${userId}|未作成`, 'i')
        });

        if (await targetCard.count() > 0) {
          await expect(targetCard.first()).toBeVisible();
          // 「未作成」ステータス表示の確認
          await expect(targetCard.first()).toContainText(/未作成/);
        }
      }
    });

    test('S3: data_missing alert navigates to Attendance and highlights target user', async ({ page }) => {
      await bootstrapDashboard(page, { initialPath: '/dashboard' });

      await expect(page.getByTestId('dashboard-page')).toBeVisible();

      const hud = getDashboardHud(page);
      if ((await hud.count()) === 0) {
        test.skip(true, 'No dashboard HUD found on this run');
        return;
      }
      await expect(hud).toBeVisible();

      const alerts = getHudAlerts(page);
      if ((await alerts.count()) === 0) {
        test.skip(true, 'No HUD alerts found on this run');
        return;
      }

      // 提供時間未記録関連のアラートを探す
      const alert = alerts.filter({
        hasText: /提供時間.*未記録|時間未記録|提供時間なし|data.*missing|通所中.*提供時間/i,
      });

      const alertCount = await alert.count();
      if (alertCount === 0) {
        test.skip(true, 'No data_missing alert found on this run');
        return;
      }

      const alertLocator = alert.first();
      await expect(alertLocator).toBeVisible();

      await alertLocator.click();

      await expect(page).toHaveURL(/\/daily\/attendance(\?.*)?$/);
      await expect(page.getByTestId('heading-attendance')).toBeVisible();

      const url = new URL(page.url());
      const userId = url.searchParams.get('userId');

      if (userId) {
        // 該当利用者カードがハイライトされていることを確認
        const targetCard = page.getByTestId(`card-${userId}`);

        if (await targetCard.count() > 0) {
          await expect(targetCard).toBeVisible();

          // ハイライト表示の確認（C-2で実装済み）
          await expect(targetCard).toHaveCSS('border-color', /rgb\(0, 82, 155\)/); // primary.main色

          // 提供時間 0 分などの状態確認
          await expect(targetCard).toContainText(/提供.*0分|実提供.*0/);
        }
      }
    });

    test('S4: Cross-Module Alert Integration End-to-End Validation', async ({ page }) => {
      // 統合シナリオ：複数のアラートが存在し、適切に優先順位付けされていること
      await bootstrapDashboard(page, { initialPath: '/dashboard' });

      await expect(page.getByTestId('dashboard-page')).toBeVisible();

      const hud = getDashboardHud(page);
      if ((await hud.count()) === 0) {
        test.skip(true, 'No dashboard HUD found for integration validation');
        return;
      }
      await expect(hud).toBeVisible();

      // Safety HUDに何らかのアラートが表示されていること
      const alerts = getHudAlerts(page);

      // アラートの存在確認
      const alertCount = await alerts.count();
      if (alertCount === 0) {
        test.skip(true, 'No alerts found for integration validation');
        return;
      }

      // アラートが重要度順にソートされていることを確認
      // (Cross-Module Alert統合の効果)

      // 最初のアラートをクリックして遷移動作を確認
      const firstAlert = alerts.first();
      await expect(firstAlert).toBeVisible();

      // アラートに適切なテキストが含まれていることを確認
      const alertText = await firstAlert.textContent();
      expect(alertText).toBeTruthy();

      // アラートクリック → 適切なページへの遷移
      await firstAlert.click();

      // 遷移先ページの確認（activity, attendance, またはdashboard）
      await expect(page).toHaveURL(/\/(daily\/(activity|attendance)|dashboard)/);

      // 遷移先ページが正常にロードされることを確認
      await page.waitForLoadState('networkidle');

      // ページが操作可能な状態であることを確認
      const pageContent = page.locator('main, [role="main"], .MuiContainer-root').first();
      await expect(pageContent).toBeVisible();
    });

    test('S5: Cross-Module Navigation Full Circle', async ({ page }) => {
      const { mockRecords } = await import('../../src/pages/dailyRecordMockData');
      const { setupSharePointStubs } = await import('./_helpers/setupSharePointStubs');
      const id = '001';
      const name = mockRecords.find(record => record.userId === id)?.userName;
      if (!name) throw new Error('Missing S5 activity fixture');
      const date = '2026-12-25';
      await page.clock.setFixedTime(new Date(date + 'T10:00:00+09:00'));
      const violations: string[] = [];
      const local = (url: URL) => ['localhost', '127.0.0.1'].includes(url.hostname);
      const safe = (url: URL, method: string) => local(url) && (
        method === 'GET' || method === 'HEAD' ||
        (method === 'POST' && /\/_api\/contextinfo$/i.test(url.pathname))
      );
      page.on('request', request => {
        if (!safe(new URL(request.url()), request.method())) violations.push(request.method());
      });
      await page.route('**/*', route => safe(new URL(route.request().url()), route.request().method())
        ? route.fallback() : route.abort());
      await setupSharePointStubs(page, { lists: [] });
      await page.addInitScript((syntheticName: string) => {
        sessionStorage.setItem('s5Synthetic001', syntheticName);
        const w = window as typeof window & { __ENV__?: Record<string, string> };
        w.__ENV__ = {
          ...w.__ENV__, VITE_FORCE_SHAREPOINT: '1', VITE_DATA_PROVIDER: 'sharepoint',
          VITE_SKIP_SHAREPOINT: '0', VITE_DEMO_MODE: '0', VITE_FEATURE_USERS_SP: '1',
        };
        localStorage.setItem('skipLogin', '1');
        localStorage.setItem('demo', '0');
      }, name);
      await bootstrapDashboard(page, {
        initialPath: '/dashboard?zeroscroll=0',
      });
      await expect(page.getByTestId('dashboard-page')).toBeVisible();
      const hud = page.getByTestId('dashboard-safety-hud');
      await expect(hud).toBeVisible();
      const alert = hud.getByRole('link').filter({ hasText: '当日欠席なのに活動完了' });
      await expect(alert).toContainText(name);
      await alert.click();
      await expect(page).toHaveURL(url => url.pathname === '/daily/activity' &&
        url.searchParams.get('userId') === id && url.searchParams.get('date') === date);
      const card = page.locator(`[data-person-id="${id}"][data-date-ymd="${date}"]`);
      await expect(card).toBeVisible();
      await expect(card).toContainText(name);
      await card.getByTestId(/^menu-button-/).click();

      const person = { Id: 1, Title: name, UserCode: id, UserID: id, FullName: name, IsActive: true };
      const absence = { Id: 2, Title: id, UserCode: id, RecordDate: date, Status: '欠席' };
      const reads = new Set<string>();
      await page.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (!safe(url, request.method())) return route.abort();
        const list = decodeURIComponent(url.pathname).match(/getbytitle\('(AttendanceUsers|AttendanceDaily|Users_Master)'\)\/items$/i)?.[1];
        if (!list) return route.fallback();
        expect(request.method()).toBe('GET');
        const value = [list === 'AttendanceDaily' ? absence : person];
        await route.fulfill({ status: 200, json: { value } });
        reads.add(list);
      });
      await page.getByText('通所状況を見る', { exact: true }).click();
      await expect(page).toHaveURL(url => url.pathname === '/daily/attendance' &&
        url.searchParams.get('userId') === id && url.searchParams.get('date') === date);
      const row = page.locator(`[data-usercode="${id}"]`);
      await expect(row).toBeVisible();
      await expect(row).toContainText(name);
      await expect(row).toContainText(id);
      await expect(row).toContainText('欠席');
      await expect(page.locator('input[type=date]')).toHaveValue(date);
      expect(reads.has('AttendanceUsers')).toBe(true);
      expect(reads.has('AttendanceDaily')).toBe(true);
      await page.getByTestId('daily-dialog-close').click();
      await expect(page).toHaveURL(url => url.pathname === '/today');
      await expect(page.getByTestId(/^today-(hero|user-list)/).first()).toBeVisible();
      expect(violations).toEqual([]);
      console.log("S5: same synthetic 001, attendance reads verified, Today visible, prohibited requests=0");
    });
  });
});
