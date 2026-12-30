import { expect, test } from '@playwright/test';
import { waitForAppShellReady } from './utils/wait';

const COLLAPSED_PARENTS_STORAGE_KEY = 'exception-collapsed-parents';
const SCHEDULES_STORAGE_KEY = 'e2e:schedules.v1';

test.use({ timezoneId: 'Asia/Tokyo' });

test.describe('ExceptionCenter transport missing-driver child flow', () => {
  test('flat/grouped rendering and child deep-link landing remain consistent', async ({ page }) => {
    await page.addInitScript(({ collapsedParentsKey, schedulesKey }) => {
      const w = window as typeof window & { __ENV__?: Record<string, string> };
      w.__ENV__ = {
        ...(w.__ENV__ ?? {}),
        // ユーザー名マッピングを安定化（demo users を利用）
        VITE_FEATURE_USERS_SP: '0',
        VITE_E2E: '1', VITE_SKIP_LOGIN: '1', VITE_E2E_MSAL_MOCK: '1',
        VITE_FORCE_SHAREPOINT: '0', VITE_SKIP_SHAREPOINT: '1', VITE_DATA_PROVIDER: 'memory',
        VITE_DEMO_MODE: '1', VITE_FEATURE_SCHEDULES: '1', VITE_FEATURE_ICEBERG_PDCA: '1',
      };

      const today = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Tokyo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());

      const seeded = [
        {
          id: 'e2e-transport-missing-driver-1',
          title: '迎え送迎（E2E）',
          category: 'User',
          userId: 'U-002',
          userName: '鈴木 美子',
          start: `${today}T08:30:00+09:00`,
          end: `${today}T09:00:00+09:00`,
          serviceType: 'transport',
          vehicleId: '車両2',
          status: 'Planned',
          statusReason: null,
          etag: '"e2e-transport-missing-driver-1"',
        },
        { id: 'e2e-transport-assigned-return', title: '送り送迎（E2E）', category: 'User', userId: 'U-003', userName: '対照利用者', start: `${today}T15:00:00+09:00`, end: `${today}T16:00:00+09:00`, serviceType: 'transport', vehicleId: '車両2', assignedStaffId: 'STF-001', assignedStaffName: '対照担当者', status: 'Planned', etag: '"e2e-transport-assigned-return"' },
      ];

      // Observe the exact SPA target before Today removes the one-shot highlight parameters.
      const original = history.pushState;
      history.pushState = function (...args) {
        if (args[2] != null) sessionStorage.setItem('e2e:transport-observed-route', String(args[2]));
        return original.apply(this, args);
      };

      window.localStorage.setItem('skipLogin', '1');
      window.localStorage.removeItem(collapsedParentsKey);
      window.localStorage.setItem(schedulesKey, JSON.stringify(seeded));
    }, {
      collapsedParentsKey: COLLAPSED_PARENTS_STORAGE_KEY,
      schedulesKey: SCHEDULES_STORAGE_KEY,
    });

    await page.goto('/admin/exception-center', { waitUntil: 'domcontentloaded' });
    await waitForAppShellReady(page, 60_000);
    const today = await page.evaluate(() => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
    const parentTestId = `exception-row-transport-transport-missing-driver-assignment-${today}`;
    const childItemId = `transport-missing-driver-U-002-to-${today}`;
    const childTestId = `exception-row-${childItemId}`;

    await expect(page.getByTestId('exception-table')).toBeVisible();

    await page.getByTestId('exception-filter-category').click();
    await page.getByRole('option', { name: /送迎異常/ }).click();

    // 1) flat: parent 配下に child が表示される
    const parentRow = page.getByTestId(parentTestId);
    const childRow = page.getByTestId(childTestId);
    await expect(parentRow).toBeVisible();
    await expect(childRow).toBeVisible();
    await expect(childRow).toContainText('車両2');
    await expect(page.getByTestId(`exception-row-transport-missing-driver-U-003-from-${today}`)).toHaveCount(0);
    await expect(page.getByTestId('missing-driver-observation')).toContainText('運転者未設定の送迎 1件');

    // 2) grouped: parent 行が二重集約されない
    await page.getByTestId('exception-mode-grouped').click();
    await expect(page.getByTestId(parentTestId)).toHaveCount(0);
    await expect(page.getByTestId(childTestId)).toBeVisible();

    await page.getByTestId('exception-mode-flat').click();

    // 3) child CTA で /today deep link に遷移し、車両警告まで確認する
    await page.getByTestId(`corrective-primary-${childItemId}`).click();
    await expect(page).toHaveURL(/\/today(?:\?|$)/);
    expect(await page.evaluate(() => sessionStorage.getItem('e2e:transport-observed-route'))).toContain('/today?highlight=U-002&direction=to');
    await expect(page.getByTestId('transport-status-card')).toBeVisible();
    await expect(page.getByTestId('transport-tab-to')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('transport-leg-U-002-to')).toBeVisible();

    const vehicleRow = page
      .locator('[data-testid^="transport-vehicle-row-"]')
      .filter({ hasText: '車両2' });
    await expect(vehicleRow).toContainText('運転: 未設定');
    await expect(vehicleRow).toContainText('1名体制');
    await expect(vehicleRow).toContainText('要確認');
  });
});
