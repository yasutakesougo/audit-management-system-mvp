/**
 * Users Fortress E2E Test
 *
 * 目的:
 * - 不正な形式のデータ（Zodバリデーションエラー）が SharePoint から返された場合の
 *   フロントエンドの堅牢性（不時着、クラッシュ防止）を検証する。
 * - Fail Fast 原則により、異常なデータは検出しつつも、UI全体を破壊しないことを保証。
 */

import { expect, test } from '@playwright/test';
import { setupPlaywrightEnv } from './_helpers/setupPlaywrightEnv';
import { setupSharePointStubs } from './_helpers/setupSharePointStubs';
import { bootUsersPage } from './_helpers/bootUsersPage.mjs';

test.describe('Users Fortress - Validation Error Handling', () => {
  test('gracefully handles malformed Id and UserID from SharePoint', async ({ page, baseURL }) => {
    const origin = new URL(baseURL ?? 'http://127.0.0.1:5173');
    expect(['localhost', '127.0.0.1']).toContain(origin.hostname);
    await page.route('**/*', route => {
      const { hostname } = new URL(route.request().url());
      return ['localhost', '127.0.0.1'].includes(hostname) ? route.fallback() : route.abort();
    });
    const writes: string[] = [];
    page.on('request', request => {
      if (/_api.*items/i.test(request.url()) && !['GET', 'OPTIONS'].includes(request.method())) {
        writes.push(request.method());
      }
    });
    const response = page.waitForResponse(res =>
      res.request().method() === 'GET' &&
      decodeURIComponent(new URL(res.url()).pathname).endsWith("/getbytitle('Users_Master')/items"),
    );

    // 1. 不正なデータをシード
    const malformedUsers = [
      {
        Id: 'INVALID', // Should be number
        UserID: 12345, // Should be string
        FullName: '不備データ 太郎',
        IsActive: true,
      },
      { Id: 7, UserID: '12345', FullName: '正常データ 花子', IsActive: true },
    ];

    await setupSharePointStubs(page, {
      currentUser: { status: 200, body: { Id: 101 } },
      fallback: { status: 200, body: { value: [] } },
      lists: [
        {
          name: 'Users_Master',
          items: malformedUsers,
        },
        {
          name: 'Org_Master',
          items: [
            { Id: 501, Title: '磯子区障害者地域活動ホーム', OrgCode: 'ORG-ISO', IsActive: true }
          ],
        }
      ]
    });
    await setupPlaywrightEnv(page, {
      envOverrides: {
        VITE_FEATURE_USERS_SP: '1',
        VITE_FEATURE_USERS_CRUD: '1',
        VITE_DATA_PROVIDER: 'sharepoint',
        VITE_FORCE_SHAREPOINT: '1',
        VITE_SKIP_SHAREPOINT: '0',
        VITE_DEMO_MODE: '0',
        VITE_SP_RESOURCE: origin.origin,
      },
      storageOverrides: { demo: '0', 'feature:usersCrud': '1', 'feature:forceUsersSp': '1' },
    });
    await page.goto('/users');

    const users = await response;
    expect(users.status()).toBe(200);
    expect((await users.json()).value).toEqual(expect.arrayContaining(malformedUsers));

    // 2. クラッシュせずルート要素が表示されることを確認
    await expect(page.getByTestId('users-panel-root')).toBeVisible({ timeout: 15000 });

    // 3. リストタブに遷移
    const listTab = page.getByRole('tab', { name: /利用者一覧/i }).or(page.getByRole('button', { name: /利用者一覧/i })).first();
    await listTab.click();

    // 4. データが表示されている（フォールバックが機能している）ことを確認
    await expect(page.getByText('不備データ 太郎')).toBeVisible({ timeout: 10000 });

    const warning = page.getByTestId('integrity-error-alert');
    await expect(warning).toContainText('識別子不正（操作不可）: 不備データ 太郎');
    await expect(warning.locator('button, a, input, [role="button"]')).toHaveCount(0);
    await expect(page.locator('tr').filter({ hasText: '不備データ 太郎' })).toHaveCount(0);
    const validRow = page.locator('tr').filter({ hasText: '正常データ 花子' });
    await expect(validRow).toHaveCount(1);
    await expect(validRow).toBeVisible();
    expect(writes).toEqual([]);
  });

  test('handles missing essential fields by displaying fallback data', async ({ page }, testInfo) => {
    // FullName が欠落しているデータ
    const missingFieldsUsers = [
      {
        Id: 999,
        UserID: 'MISSING-001',
        FullName: undefined as unknown as string, // 必須
        IsActive: true,
      }
    ];

    await bootUsersPage(page, {
      route: '/users',
      autoNavigate: true,
      sharePoint: {
        debug: true,
        lists: [
          {
            name: 'Users_Master',
            aliases: ['Users', 'UserDirectory', 'UserMaster'],
            items: missingFieldsUsers as unknown as Record<string, unknown>[],
          },
          {
            name: 'Org_Master',
            items: [
              { Id: 501, Title: '磯子区障害者地域活動ホーム', OrgCode: 'ORG-ISO', IsActive: true }
            ],
          }
        ]
      }
    }, testInfo);

    const listTab = page.getByRole('tab', { name: /利用者一覧/i }).or(page.getByRole('button', { name: /利用者一覧/i })).first();
    await listTab.click();

    // UserID は存在するので、行自体は特定可能
    // 完全に欠落している場合、UIは table/grid を表示すべき
    await expect(page.getByTestId('users-panel-root')).toBeVisible();

    // 特定の文字列を検索
    await expect(page.getByText('MISSING-001')).toBeVisible({ timeout: 10000 });
  });
});
