import { expect, test } from '@playwright/test';
import { selectMuiOptionByLabel } from './utils/muiSelect';
import { resetScheduleStore, setupSharePointStubs } from './_helpers/setupSharePointStubs';
import { bootstrapDashboard } from './utils/bootstrapApp';
const TARGET_USER_ID = 'U1001';
const TARGET_USER_NAME = '利用者A';

test.describe('Transport assignments repository flow', () => {
  const targetDateKey = '2026-03-25';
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

  const schedules = [101, 102].map((Id, i) => ({
    Id, Title: '迎え送迎（E2E）', ServiceType: 'transport', Category: 'User',
    EventDate: `${targetDateKey}T08:30:00+09:00`, EndDate: `${targetDateKey}T09:00:00+09:00`,
    Start: `${targetDateKey}T08:30:00+09:00`, End: `${targetDateKey}T09:00:00+09:00`,
    TargetUserId: i === 0 ? TARGET_USER_ID : 'U1002', VehicleId: `車両${i + 1}`,
    AssignedStaffId: null, '@odata.etag': 'W/"1"', Status: 'Planned',
  }));

  test('detects and handles concurrency conflicts via repository ETags', async ({ page }) => {
    await page.route('**/*', route => {
      const { hostname } = new URL(route.request().url());
      return ['127.0.0.1', 'localhost'].includes(hostname) ? route.fallback() : route.abort();
    });
    await setupSharePointStubs(page, {
      lists: [
        {
          name: 'Schedules',
          fields: commonFields.Schedules,
          items: schedules,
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
      ],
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

    const writes: string[] = [];
    page.on('request', request => {
      if (/_api.*items/i.test(request.url()) && !['GET', 'OPTIONS'].includes(request.method())) {
        writes.push(request.method());
      }
    });
    const readVersions = async () => {
      // Match the assignment day (+/- one day), not the page's long lookback query.
      const response = await page.waitForResponse(r => {
        const url = new URL(r.url());
        return /Schedules.*items$/i.test(url.pathname) && r.request().method() === 'GET'
          && !!url.searchParams.get('$filter')?.includes('2026-03-23T15:00:00Z');
      });
      expect(response.ok()).toBe(true);
      const { value } = await response.json();
      return value.map((row: Record<string, unknown>) => [row.Id, row['@odata.etag']]).sort();
    };
    const initial = readVersions();
    await bootstrapDashboard(page, { initialPath: `/transport/assignments?date=${targetDateKey}` });
    await expect(page.getByTestId('transport-assignment-vehicle-card-1')).toBeVisible({ timeout: 60000 });
    await expect(page.getByText(/同期済みドメイン情報:/)).toBeVisible();
    expect(await initial).toEqual([[101, 'W/"1"'], [102, 'W/"1"']]);
    await page.getByTestId('transport-assignment-driver-select-1').click();
    await page.getByRole('option', { name: /佐藤/ }).click();
    const saveButton = page.getByTestId('transport-assignment-save-button');
    const alert = page.getByTestId('concurrency-conflict-alert');
    await expect(saveButton).toBeEnabled();
    await expect(alert).toHaveCount(0);

    const refresh = page.getByRole('button', { name: '最新の情報を取得' });
    const unchanged = readVersions();
    await refresh.click();
    expect(await unchanged).toEqual([[101, 'W/"1"'], [102, 'W/"1"']]);
    await expect(page.getByText(/同期済みドメイン情報:/)).toBeVisible();
    await expect(alert).toHaveCount(0);
    await expect(saveButton).toBeEnabled();

    // Only the external version of the blue vehicle's schedule changes.
    resetScheduleStore([{ ...schedules[0], '@odata.etag': 'W/"updated-by-other"' }, schedules[1]]);
    const refreshed = readVersions();
    await refresh.click();
    expect(await refreshed).toEqual([[101, 'W/"updated-by-other"'], [102, 'W/"1"']]);
    await expect(alert).toContainText('外部でデータが更新されました', { timeout: 30000 });
    await expect(alert).toContainText('ブルー', { timeout: 30000 });
    await expect(alert).not.toContainText('シルバー');
    await expect(saveButton).toBeDisabled();
    await saveButton.scrollIntoViewIfNeeded();
    const box = await saveButton.boundingBox();
    if (!box) throw new Error('Save button is not visible');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(alert).toBeVisible();
    await expect(saveButton).toBeDisabled();
    expect(writes).toEqual([]);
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
