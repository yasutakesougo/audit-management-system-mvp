import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { TESTIDS } from '../../src/testids';
import { scrollAndClick, waitForAppRoot, waitVisible } from './utils/pageReady';
import { bootUsersPage } from './_helpers/bootUsersPage.mts';

type UsersMasterSeed = {
  users: Array<{
    UserID: string;
    FullName?: string;
    IsActive?: boolean | null;
    IsHighIntensitySupportTarget?: boolean | null;
    severeFlag?: boolean | null;
  }>;
};

const USERS_MASTER_FIXTURE_PATH = resolve(process.cwd(), 'tests/e2e/_fixtures/users.master.dev.v1.json');
const usersMasterSeed = JSON.parse(readFileSync(USERS_MASTER_FIXTURE_PATH, 'utf-8')) as UsersMasterSeed;
const SEEDED_USERS = usersMasterSeed.users;

const activeUsers = SEEDED_USERS.filter((user) => user.IsActive !== false);
const severeUsers = SEEDED_USERS.filter((user) => Boolean(user.severeFlag || user.IsHighIntensitySupportTarget));
const severeActiveUsers = severeUsers.filter((user) => user.IsActive !== false);
const DEMO_USER_IDS = ['I005', 'U-001', 'U-012', 'U-005'];

test.describe('users search & filter (seeded)', () => {
  test('search narrows rows and filters by severity/active flags', async ({ page }, testInfo) => {
    const usersRequests: string[] = [];
    page.on('request', (request) => {
      if (/\/_api\/.*(?:Users_Master|UserDirectory|UserMaster)/i.test(request.url())) {
        usersRequests.push(request.url());
      }
    });
    expect(SEEDED_USERS.map((user) => user.UserID)).toEqual(['UX-001', 'UX-014', 'UX-020']);
    expect(activeUsers.map((user) => user.UserID)).toEqual(['UX-001', 'UX-014']);
    expect(severeUsers.map((user) => user.UserID)).toEqual(['UX-001']);
    await bootUsersPage(page, { seed: { usersMaster: true, usersRepository: true } });

    await waitForAppRoot(page, undefined, { testInfo, label: 'users-search-app' });
    await scrollAndClick(page.getByRole('tab', { name: /利用者一覧/ }), page, {
      testInfo,
      label: 'users-tab-list',
    });

    const panel = page.getByTestId(TESTIDS['users-panel-root']);
    await waitVisible(panel, page, { testInfo, label: 'users-panel-root' });
    const rowHandles = panel.locator(`[data-testid^="${TESTIDS['users-list-table-row']}-"]`);
    const row = (id: string) => panel.getByTestId(`${TESTIDS['users-list-table-row']}-${id}`);
    const expectRows = async (expected: typeof SEEDED_USERS) => {
      await expect(rowHandles).toHaveCount(expected.length);
      for (const user of SEEDED_USERS) {
        if (expected.includes(user)) await expect(row(user.UserID)).toBeVisible();
        else await expect(row(user.UserID)).toHaveCount(0);
      }
      for (const id of DEMO_USER_IDS) await expect(row(id)).toHaveCount(0);
    };

    await expectRows(activeUsers);
    const searchInput = panel.getByTestId(TESTIDS['users-panel-search']).locator('input');
    const targetUser = activeUsers[0];
    await searchInput.fill(targetUser.UserID);
    await expectRows([targetUser]);
    await searchInput.fill('');
    await expectRows(activeUsers);

    const activeFilter = panel.getByTestId(TESTIDS['users-panel-filter-active']);
    const severeFilter = panel.getByTestId(TESTIDS['users-panel-filter-severe']);
    await activeFilter.click();
    await expectRows(SEEDED_USERS);
    await severeFilter.click();
    await expectRows(severeUsers);
    await activeFilter.click();
    await expectRows(severeActiveUsers);
    await severeFilter.click();
    await expectRows(activeUsers);
    expect(usersRequests).toEqual([]);
  });
});
