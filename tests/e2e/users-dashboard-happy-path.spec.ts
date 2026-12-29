import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { TESTIDS } from '../../src/testids';
import { bootUsersPage } from './_helpers/bootUsersPage.mts';

/**
 * Deterministic Users happy-path
 * Stage 1 → Stage 2 combined spec.
 *
 * Stage 1: Verify the seeded list renders exactly N rows using the shared JSON fixture.
 * Stage 2: Interact with the detail CTA (embedded panel + `/users/:userId` route).
 *
 * Seeds:
 *   - `tests/e2e/_fixtures/users.master.dev.v1.json`
 * Command:
 *   DEV_SERVER_PORT=5173 npx playwright test tests/e2e/users-dashboard-happy-path.spec.ts --reporter=line
 */

type UsersMasterSeed = {
  users: Array<{
    Id: number;
    UserID: string;
    FullName: string;
    IsActive?: boolean;
  }>;
};

const USERS_MASTER_FIXTURE_PATH = resolve(process.cwd(), 'tests/e2e/_fixtures/users.master.dev.v1.json');
const usersMasterSeed = JSON.parse(readFileSync(USERS_MASTER_FIXTURE_PATH, 'utf-8')) as UsersMasterSeed;
const SEEDED_USERS = usersMasterSeed.users;

const ACTIVE_USERS = SEEDED_USERS.filter((user) => user.IsActive !== false);
const DEMO_USER_IDS = ['I005', 'U-001', 'U-012', 'U-005'];

test.describe('users dashboard happy path (seeded)', () => {
  test('renders seeded list and navigates via detail CTA', async ({ page }) => {
    const usersRequests: string[] = [];
    page.on('request', (request) => {
      if (/\/_api\/.*(?:Users_Master|UserDirectory|UserMaster)/i.test(request.url())) {
        usersRequests.push(request.url());
      }
    });
    expect(SEEDED_USERS.map((user) => user.UserID)).toEqual(['UX-001', 'UX-014', 'UX-020']);
    expect(ACTIVE_USERS.map((user) => user.UserID)).toEqual(['UX-001', 'UX-014']);
    await bootUsersPage(page, { seed: { usersMaster: true, usersRepository: true } });

    const panelRoot = page.getByTestId(TESTIDS['users-panel-root']);
    await expect(panelRoot).toBeVisible();
    await page.getByRole('tab', { name: /利用者一覧/ }).click();
    const listTable = page.getByTestId(TESTIDS['users-list-table']);
    await expect(listTable).toBeVisible();
    const rowHandles = listTable.locator(`[data-testid^="${TESTIDS['users-list-table-row']}-"]`);
    const row = (id: string) => listTable.getByTestId(`${TESTIDS['users-list-table-row']}-${id}`);
    const expectRows = async (expected: typeof SEEDED_USERS) => {
      await expect(rowHandles).toHaveCount(expected.length);
      for (const user of SEEDED_USERS) {
        if (expected.includes(user)) {
          await expect(row(user.UserID)).toBeVisible();
          await expect(row(user.UserID)).toContainText(user.FullName);
          await expect(row(user.UserID)).toContainText(user.UserID);
        } else {
          await expect(row(user.UserID)).toHaveCount(0);
        }
      }
      for (const id of DEMO_USER_IDS) await expect(row(id)).toHaveCount(0);
    };
    await expectRows(ACTIVE_USERS);
    const detailPane = page.getByTestId(TESTIDS['users-detail-pane']);
    const activeUser = ACTIVE_USERS[0];
    await row(activeUser.UserID).getByRole('button', { name: '詳細', exact: true }).click();
    await expect(detailPane).toContainText(activeUser.FullName);
    await expect(detailPane).toContainText(activeUser.UserID);

    // Preserve the original inactive-user detail coverage: it is hidden by
    // default, then becomes selectable when the active-only filter is off.
    const activeFilter = panelRoot.getByTestId(TESTIDS['users-panel-filter-active']);
    await activeFilter.click();
    await expectRows(SEEDED_USERS);
    const targetUser = SEEDED_USERS.find((user) => user.UserID === 'UX-020');
    if (!targetUser) throw new Error('Missing inactive fixture UX-020');
    expect(targetUser.IsActive).toBe(false);
    await row(targetUser.UserID).getByRole('button', { name: '詳細', exact: true }).click();
    await expect(detailPane).toContainText(targetUser.FullName);
    await expect(detailPane).toContainText(targetUser.UserID);

    await page.goto(`/users/${encodeURIComponent(targetUser.UserID)}`, { waitUntil: 'load' });
    await page.waitForLoadState('networkidle');
    await expect(page).toHaveURL(new RegExp(`[?&]selected=${targetUser.UserID}(?:&|$)`));
    await expect(detailPane).toBeVisible();
    await expect(detailPane).toContainText(targetUser.FullName);
    await expect(detailPane).toContainText(targetUser.UserID);
    const detailSections = detailPane.getByTestId(TESTIDS['user-detail-sections']);
    await expect(detailSections).toBeVisible();
    const userCodeLabel = detailSections.locator('dl > dt').filter({ hasText: /^利用者コード$/ });
    await expect(userCodeLabel).toHaveCount(1);
    await expect(userCodeLabel).toBeVisible();
    await expect(userCodeLabel.locator('xpath=following-sibling::*[1][self::dd]')).toHaveText(targetUser.UserID);
    expect(usersRequests).toEqual([]);
  });
});
