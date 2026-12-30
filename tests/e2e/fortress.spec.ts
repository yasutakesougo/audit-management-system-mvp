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

test.describe('Users Fortress - Validation Error Handling', () => {
  test('gracefully handles malformed Id and UserID from SharePoint', async ({ page, baseURL }) => {
    const origin = new URL(baseURL ?? 'http://127.0.0.1:5173');
    expect(['localhost', '127.0.0.1']).toContain(origin.hostname);
    await page.route('**/*', route => {
      const { hostname } = new URL(route.request().url());
      return ['localhost', '127.0.0.1'].includes(hostname) ? route.fallback() : route.abort();
    });
    const writes: string[] = [];
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(String(error)));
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
        UsageStatus: '利用中',
      },
      { Id: 7, UserID: '12345', FullName: '正常データ 花子', IsActive: true, UsageStatus: '利用中' },
    ];

    await setupSharePointStubs(page, {
      currentUser: { status: 200, body: { Id: 101 } },
      fallback: { status: 200, body: { value: [] } },
      lists: [
        {
          name: 'Users_Master',
          aliases: ['Users', 'UserDirectory', 'UserMaster'],
          items: malformedUsers,
          fields: ['Id', 'UserID', 'FullName', 'IsActive', 'UsageStatus'].map(InternalName => ({ InternalName })),
        },
        {
          name: 'Org_Master',
          items: [
            { Id: 501, Title: '合成事業所', OrgCode: 'ORG-TEST', OrgType: 'Center', Audience: 'Staff,User', IsActive: true }
          ],
        }
      ]
    });
    // Reject even synthetic list/field mutations; record item write attempts.
    await page.route('**/_api/web/**', route => {
      if (['GET', 'OPTIONS'].includes(route.request().method())) return route.fallback();
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Fortress read-only fixture' }),
      });
    });
    await setupPlaywrightEnv(page, {
      envOverrides: {
        VITE_FEATURE_USERS_SP: '1',
        VITE_FEATURE_USERS_CRUD: '1',
        VITE_DATA_PROVIDER: 'sharepoint',
        VITE_FORCE_SHAREPOINT: '1',
        VITE_FORCE_DEMO: '0',
        VITE_SKIP_SHAREPOINT: '0',
        VITE_DEMO_MODE: '0',
        VITE_SKIP_PROVISIONING: '1',
        VITE_SP_RESOURCE: origin.origin,
      },
      storageOverrides: { demo: '0', 'feature:usersCrud': '1', 'feature:forceUsersSp': '1' },
    });
    await page.goto('/users');

    const users = await response;
    expect(users.status()).toBe(200);
    const { value } = await users.json();
    expect(value).toHaveLength(2);
    expect(value).toEqual(expect.arrayContaining(malformedUsers));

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
    const table = page.getByTestId('users-list-table');
    const validRow = table.getByTestId('users-list-table-row-12345');
    await expect(validRow).toHaveCount(1);
    await expect(validRow.getByRole('cell', { name: '12345', exact: true })).toHaveCount(1);
    await expect(validRow.getByRole('cell', { name: '正常データ 花子', exact: true })).toBeVisible();
    await expect(validRow.getByRole('button', { name: '詳細', exact: true })).toBeVisible();
    expect(pageErrors).toEqual([]);
    expect(writes).toEqual([]);
  });

  test('handles missing essential fields by displaying fallback data', async ({ page, baseURL }) => {
    const origin = new URL(baseURL ?? 'http://127.0.0.1:5173');
    expect(['localhost', '127.0.0.1']).toContain(origin.hostname);
    // Permit only loopback fallback traffic; synthetic SharePoint requests
    // must be fulfilled by the explicit stub rather than a live endpoint.
    await page.route('**/*', route => {
      const { hostname } = new URL(route.request().url());
      return ['localhost', '127.0.0.1'].includes(hostname) ? route.fallback() : route.abort();
    });
    const writes: string[] = [];
    const pageErrors: string[] = [];
    page.on('request', request => {
      if (/_api.*items/i.test(request.url()) && !['GET', 'OPTIONS'].includes(request.method())) {
        writes.push(request.method());
      }
    });
    page.on('pageerror', error => pageErrors.push(String(error)));

    // Missing field value is distinct from a missing field definition.
    const missingUser = { Id: 999, UserID: 'MISSING-001', IsActive: true, UsageStatus: '利用中' };
    const normalUser = { Id: 7, UserID: '12345', FullName: '正常対照 花子', IsActive: true, UsageStatus: '利用中' };
    await setupSharePointStubs(page, {
      currentUser: { status: 200, body: { Id: 101 } },
      fallback: { status: 200, body: { value: [] } },
      lists: [
        {
          name: 'Users_Master',
          aliases: ['Users', 'UserDirectory', 'UserMaster'],
          items: [missingUser, normalUser],
          fields: ['Id', 'UserID', 'FullName', 'IsActive', 'UsageStatus'].map(InternalName => ({ InternalName })),
        },
        {
          name: 'Org_Master',
          items: [{ Id: 501, Title: '合成事業所', OrgCode: 'ORG-TEST', OrgType: 'Center', Audience: 'Staff,User', IsActive: true }],
        },
      ],
    });
    // Reject even synthetic list/field mutations; record item write attempts.
    await page.route('**/_api/web/**', route => {
      if (['GET', 'OPTIONS'].includes(route.request().method())) return route.fallback();
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Fortress read-only fixture' }),
      });
    });
    await setupPlaywrightEnv(page, {
      envOverrides: {
        VITE_FEATURE_USERS_SP: '1',
        VITE_FEATURE_USERS_CRUD: '1',
        VITE_DATA_PROVIDER: 'sharepoint',
        VITE_FORCE_SHAREPOINT: '1',
        VITE_FORCE_DEMO: '0',
        VITE_SKIP_SHAREPOINT: '0',
        VITE_DEMO_MODE: '0',
        VITE_SKIP_PROVISIONING: '1',
        VITE_SP_RESOURCE: origin.origin,
      },
      storageOverrides: { demo: '0', 'feature:usersCrud': '1', 'feature:forceUsersSp': '1' },
    });
    const usersResponse = page.waitForResponse(response =>
      response.request().method() === 'GET' &&
      decodeURIComponent(new URL(response.url()).pathname).endsWith("/getbytitle('Users_Master')/items"),
    );
    await page.goto('/users');

    const response = await usersResponse;
    expect(response.status()).toBe(200);
    const { value } = await response.json();
    expect(value).toHaveLength(2);
    expect(value).toEqual(expect.arrayContaining([missingUser, normalUser]));
    const missingRaw = value.find((row: { Id: number }) => row.Id === 999);
    expect(missingRaw).not.toHaveProperty('FullName');

    await expect(page.getByTestId('users-panel-root')).toBeVisible();
    const listTab = page.getByRole('tab', { name: /利用者一覧/i }).or(page.getByRole('button', { name: /利用者一覧/i })).first();
    await listTab.click();

    const table = page.getByTestId('users-list-table');
    await expect(table).toBeVisible();
    const missingRow = table.getByTestId('users-list-table-row-MISSING-001');
    await expect(missingRow).toHaveCount(1);
    await expect(missingRow).toBeVisible();
    await expect(missingRow.getByRole('cell', { name: 'MISSING-001', exact: true })).toHaveCount(1);
    // The product retains the valid identity and displays a blank name;
    // do not invent a name or hide the row.
    await expect(missingRow.getByRole('cell').nth(2)).toHaveText('');
    const normalRow = table.getByTestId('users-list-table-row-12345');
    await expect(normalRow).toHaveCount(1);
    await expect(normalRow.getByRole('cell', { name: '12345', exact: true })).toHaveCount(1);
    await expect(normalRow.getByRole('cell', { name: '正常対照 花子', exact: true })).toBeVisible();
    expect(pageErrors).toEqual([]);
    expect(writes).toEqual([]);
  });
});
