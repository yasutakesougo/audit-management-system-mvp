import { expect, test } from '@playwright/test';
import { selectMuiOptionByLabel } from './utils/muiSelect';
import { setupSharePointStubs } from './_helpers/setupSharePointStubs';
import { bootstrapDashboard } from './utils/bootstrapApp';
import { toLocalDateISO } from '../../src/utils/getNow';
import { normalizeToWeekdayDate } from '../../src/pages/transport-assignment/TransportAssignmentPage.logic';

const TARGET_USER_ID = 'U1001';
const TARGET_USER_NAME = '利用者A';

test.describe('Transport assignments repository flow', () => {
  const today = toLocalDateISO();
  const targetDateKey = normalizeToWeekdayDate(today);

  test.setTimeout(120000);

  const commonFields = {
    Schedules: [
      { InternalName: 'Id', Title: 'Id' },
      { InternalName: 'Title', Title: 'Title' },
      { InternalName: 'EventDate', Title: 'EventDate' },
      { InternalName: 'EndDate', Title: 'EndDate' },
      { InternalName: 'ServiceType', Title: 'ServiceType' },
      { InternalName: 'Category', Title: 'Category' },
      { InternalName: 'UserCode', Title: 'UserCode' },
      { InternalName: 'TargetUserId', Title: 'TargetUserId' },
      { InternalName: 'Vehicle', Title: 'Vehicle' },
      { InternalName: 'Status', Title: 'Status' },
    ],
    Users_Master: [
      { InternalName: 'Id', Title: 'Id' },
      { InternalName: 'UserID', Title: 'UserID' },
      { InternalName: 'FullName', Title: 'FullName' },
      { InternalName: 'FullNameKana', Title: 'FullNameKana' },
      { InternalName: 'IsActive', Title: 'IsActive' },
      { InternalName: 'UsageStatus', Title: 'UsageStatus' },
      { InternalName: 'RecipientCertNumber', Title: 'RecipientCertNumber' },
    ],
    Staff_Master: [
      { InternalName: 'Id', Title: 'Id' },
      { InternalName: 'StaffID', Title: 'StaffID' },
      { InternalName: 'FullName', Title: 'FullName' },
      { InternalName: 'FullNameKana', Title: 'FullNameKana' },
      { InternalName: 'IsActive', Title: 'IsActive' },
      { InternalName: 'RBACRole', Title: 'RBACRole' },
      { InternalName: 'Role', Title: 'Role' },
      { InternalName: 'Department', Title: 'Department' },
    ],
    UserBenefit_Profile: [
      { InternalName: 'Id', Title: 'Id' },
      { InternalName: 'UserID', Title: 'UserID' },
      { InternalName: 'RecipientCertNumber', Title: 'RecipientCertNumber' },
      { InternalName: 'BenefitCutoverStage', Title: 'BenefitCutoverStage' },
    ],
    UserBenefit_Profile_Ext: [
      { InternalName: 'Id', Title: 'Id' },
      { InternalName: 'UserID', Title: 'UserID' },
      { InternalName: 'RecipientCertNumber', Title: 'RecipientCertNumber' },
    ],
    UserTransport_Settings: [
      { InternalName: 'Id', Title: 'Id' },
      { InternalName: 'UserID', Title: 'UserID' },
      { InternalName: 'TransportToDays', Title: 'TransportToDays' },
      { InternalName: 'TransportFromDays', Title: 'TransportFromDays' },
    ],
    Org_Master: [
      { InternalName: 'Id', Title: 'Id' },
      { InternalName: 'OrgCode', Title: 'OrgCode' },
      { InternalName: 'OrgType', Title: 'OrgType' },
      { InternalName: 'Audience', Title: 'Audience' },
    ],
    SupportPlanningSheet_Master: [
      { InternalName: 'Id', Title: 'Id' },
      { InternalName: 'Title', Title: 'Title' },
      { InternalName: 'UserCode', Title: 'UserCode' },
      { InternalName: 'Status', Title: 'Status' },
    ],
  };

  const setupBaseStubs = async (page: any, overrides: any[] = []) => {
    await setupSharePointStubs(page, {
      lists: [
        {
          name: 'Schedules',
          fields: commonFields.Schedules,
          items: [
            { 
              Id: 101, 
              Title: 'UserU1001 Transport',
              ServiceType: 'transport',
              Category: 'transport',
              EventDate: `${targetDateKey}T08:30:00+09:00`,
              EndDate: `${targetDateKey}T09:00:00+09:00`,
              TargetUserId: TARGET_USER_ID,
              Vehicle: 'ブルー',
              '@odata.etag': 'W/"1"',
              Status: '予定'
            },
            { 
              Id: 102, 
              Title: 'UserU1002 Transport',
              ServiceType: 'transport',
              Category: 'transport',
              EventDate: `${targetDateKey}T08:45:00+09:00`,
              EndDate: `${targetDateKey}T09:15:00+09:00`,
              TargetUserId: 'U1002',
              Vehicle: 'シルバー',
              '@odata.etag': 'W/"1"',
              Status: '予定'
            }
          ]
        },
        { 
          name: 'Users_Master', 
          fields: commonFields.Users_Master,
          items: [
            { Id: 1001, UserID: TARGET_USER_ID, FullName: TARGET_USER_NAME, IsActive: true, UsageStatus: '利用中' },
            { Id: 1002, UserID: 'U1002', FullName: '利用者B', IsActive: true, UsageStatus: '利用中' }
          ]
        },
        { 
          name: 'Staff_Master', 
          fields: commonFields.Staff_Master,
          items: [
            { Id: 1, StaffID: 'S001', FullName: '佐藤', IsActive: true, Role: 'driver' },
            { Id: 2, StaffID: 'S002', FullName: '鈴木', IsActive: true, Role: 'driver' }
          ] 
        },
        { 
          name: 'Org_Master', 
          fields: commonFields.Org_Master,
          items: [{ 
            Id: 1, 
            OrgCode: 'ORG001',
            OrgType: 'office',
            Audience: 'common'
          }] 
        },
        { name: 'UserTransport_Settings', fields: commonFields.UserTransport_Settings, items: [] },
        { name: 'Holiday_Master', items: [] },
        { name: 'User_Feature_Flags', items: [] },
        { name: 'DriftEventsLog_v2', items: [] },
        { name: 'SupportTemplates', items: [] },
        { name: 'UserBenefit_Profile', fields: commonFields.UserBenefit_Profile, items: [] },
        { name: 'UserBenefit_Profile_Ext', fields: commonFields.UserBenefit_Profile_Ext, items: [] },
        { name: 'SupportPlanningSheet_Master', fields: commonFields.SupportPlanningSheet_Master, items: [] },

        ...overrides
      ]
    });
  };

  test('detects and handles concurrency conflicts via repository ETags', async ({ page }) => {
    await setupBaseStubs(page);
    await bootstrapDashboard(page, { initialPath: '/transport/assignments' });
    
    // Wait for hydration
    await expect(page.getByTestId('transport-assignment-vehicle-card-1')).toBeVisible({ timeout: 60000 });

    // 1. Initial setup: Assign a driver
    await page.getByTestId('transport-assignment-driver-select-1').click();
    await page.getByRole('option', { name: /佐藤/ }).click();

    // 2. Inject conflict
    await page.route(/.*Schedules.*items.*/, async (route) => {
      if (route.request().method() === 'GET' && !route.request().url().includes('items(')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            value: [{
              Id: 101,
              Title: 'UserU1001 Transport',
              EventDate: `${targetDateKey}T08:30:00+09:00`,
              EndDate: `${targetDateKey}T09:00:00+09:00`,
              ServiceType: 'transport',
              Category: 'transport',
              TargetUserId: TARGET_USER_ID,
              Vehicle: 'ブルー',
              '@odata.etag': 'W/"updated-by-other"',
              Status: '予定'
            },
            { 
              Id: 102, 
              Title: 'UserU1002 Transport',
              EventDate: `${targetDateKey}T08:45:00+09:00`,
              EndDate: `${targetDateKey}T09:15:00+09:00`,
              ServiceType: 'transport',
              Category: 'transport',
              TargetUserId: 'U1002',
              Vehicle: 'シルバー',
              '@odata.etag': 'W/"1"',
              Status: '予定'
            }]
          })
        });
      } else {
        await route.continue();
      }
    });

    // 3. Trigger refetch
    const refetchButton = page.getByRole('button', { name: '最新の情報を取得' });
    const responsePromise = page.waitForResponse(resp => resp.url().includes('Schedules') && resp.request().method() === 'GET');
    await refetchButton.click();
    await responsePromise;
    
    // 4. Verify conflict alert
    // Use loose text check to avoid selector issues
    await expect(page.locator('main')).toContainText('外部でデータが更新されました', { timeout: 30000 });
    await expect(page.locator('main')).toContainText('ブルー', { timeout: 30000 });

    // 5. Verify Save button is disabled
    const saveButton = page.getByTestId('transport-assignment-save-button');
    await expect(saveButton).toBeDisabled();
  });

  test('blocks save when coordination errors are present', async ({ page }) => {
    // Only this page needs the stub's item ETags for the positive save control.
    const date = '2026-03-25';
    const drivers = ['佐藤', '鈴木'];
    const users = ['利用者A', '利用者B'];
    // Register first so unmatched requests cannot leave loopback after stub fallback.
    await page.route('**/*', route => {
      const { hostname } = new URL(route.request().url());
      return ['127.0.0.1', 'localhost'].includes(hostname) ? route.fallback() : route.abort();
    });
    await setupSharePointStubs(page, {
      currentUser: { status: 200, body: { Id: 401, Title: 'Transport Operator' } },
      lists: [
        { name: 'Staff_Master', items: drivers.map((FullName, i) => ({
          Id: i + 1, StaffId: `S00${i + 1}`, FullName, IsActive: true,
        })) },
        { name: 'Users_Master', items: users.map((FullName, i) => ({
          Id: i + 1, UserID: `U00${i + 1}`, FullName, IsActive: true, Modified: date,
        })) },
        {
          name: 'Schedules',
          aliases: ['ScheduleEvents', 'Schedules_Master', 'SupportSchedule'],
          items: users.map((name, i) => ({
            Id: 101 + i, Title: '迎え送迎（E2E）', Category: 'User', ServiceType: 'transport',
            EventDate: `${date}T08:30:00+09:00`, EndDate: `${date}T09:00:00+09:00`,
            Start: `${date}T08:30:00+09:00`, End: `${date}T09:00:00+09:00`,
            Status: 'Planned', TargetUserId: `U00${i + 1}`, cr014_personName: name,
            AssignedStaffId: null, VehicleId: null, '@odata.etag': `"g2-${101 + i}"`,
          })),
        },
      ],
      fallback: { status: 200, body: { value: [] } },
    });
    // The shared contextinfo handler continues non-POST requests to the network.
    await page.route('**/_api/contextinfo', route =>
      route.request().method() === 'POST' ? route.fallback() : route.abort());
    await page.addInitScript(() => {
      const w = window as typeof window & { __ENV__?: Record<string, string> };
      w.__ENV__ = {
        ...w.__ENV__, VITE_FORCE_SHAREPOINT: '1', VITE_DATA_PROVIDER: 'sharepoint',
        VITE_SKIP_SHAREPOINT: '0', VITE_DEMO_MODE: '0', VITE_FEATURE_USERS_SP: '1',
      };
      localStorage.setItem('skipLogin', '1');
      localStorage.setItem('demo', '0');
    });

    const writes: { id: string; method: string; etag?: string; ifMatch: string }[] = [];
    const reads = new Map<string, string>();
    page.on('response', response => {
      const id = response.url().match(/Schedules.*items\((\d+)\)/i)?.[1];
      if (id && response.request().method() === 'GET' && response.ok()) {
        reads.set(id, response.headers().etag);
      }
    });
    page.on('request', request => {
      if (!/_api.*items/i.test(request.url()) || ['GET', 'OPTIONS'].includes(request.method())) return;
      const id = request.url().match(/Schedules.*items\((\d+)\)/i)?.[1] ?? '';
      const headers = request.headers();
      writes.push({ id, method: headers['x-http-method'], etag: reads.get(id), ifMatch: headers['if-match'] });
    });
    await bootstrapDashboard(page, { initialPath: `/transport/assignments?date=${date}` });
    const control = (id: string) => page.getByTestId(`transport-assignment-${id}`);
    const saveButton = control('save-button');
    const driver = async (vehicle: number, label: RegExp) => {
      expect(await selectMuiOptionByLabel(page, control(`driver-select-${vehicle}`), label)).toBe(true);
    };
    await expect(control('vehicle-card-1')).toBeVisible({ timeout: 60000 });
    for (const vehicle of [1, 2]) {
      await expect(control(`add-user-select-${vehicle}`)).toBeVisible();
      expect(await selectMuiOptionByLabel(page, control(`add-user-select-${vehicle}`), new RegExp(users[vehicle - 1]))).toBe(true);
      await control(`vehicle-card-${vehicle}`).getByRole('button', { name: '追加' }).click();
    }
    await expect(control('insight-missing_driver')).toBeVisible();
    await expect(saveButton).toBeEnabled();
    await driver(1, /佐藤/);
    await driver(2, /鈴木/);
    await expect(saveButton).toBeEnabled();

    await driver(2, /佐藤/);
    await expect(control('insight-conflict')).toBeVisible();
    await expect(control('payload-count')).toContainText('2件');
    await expect(saveButton).toBeDisabled();
    await saveButton.scrollIntoViewIfNeeded();
    const box = await saveButton.boundingBox();
    if (!box) throw new Error('Save button is not visible');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    expect(writes).toEqual([]);

    await driver(2, /鈴木/);
    await expect(control('insight-conflict')).toHaveCount(0);
    await expect(saveButton).toBeEnabled();
    expect(writes).toEqual([]);
    reads.clear();
    await saveButton.click();
    await expect(page.getByText(/^保存済み \(/).first()).toBeVisible();
    expect(writes).toHaveLength(2);
    for (const id of ['101', '102']) {
      const etag = `"g2-${id}"`;
      expect(writes).toContainEqual({ id, method: 'MERGE', etag, ifMatch: etag });
    }
  });
});
