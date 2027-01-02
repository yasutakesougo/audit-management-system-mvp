import { expect, test, type Page, type Request } from '@playwright/test';
import { TESTIDS } from '../../src/testids';
import { bootNursePage } from './_helpers/bootNursePage';

/**
 * /daily/health is the current HealthObservationPage / ObservationBridge route.
 * The legacy seeded three-task dashboard is not a contract for this route.
 * Keep its seed as an explicit negative control; do not register or sync
 * observation records. Re-activating a nurse dashboard is a separate product decision.
 */
test.use({ serviceWorkers: 'block' });

const isReadMethod = (method: string) => ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
const isOutbound = (request: Request) => {
  const url = new URL(request.url());
  return (url.protocol === 'http:' || url.protocol === 'https:') &&
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
};
type RequestAudit = {
  observedMutations: string[];
  observedOutbound: string[];
  blockedMutations: string[];
  blockedOutbound: string[];
};
const audits = new WeakMap<Page, RequestAudit>();

// The observer starts before boot and stays registered through the context's
// lifetime. Assert again in afterEach; actual context-close traffic is outside
// this assertion, so enforced OS-level loopback isolation remains mandatory.
test.afterEach(({ page }) => {
  const audit = audits.get(page);
  if (!audit) return; // a fixture/setup failure is already a failed test
  expect(audit.observedMutations, 'unexpected non-read request attempts').toEqual([]);
  expect(audit.observedOutbound, 'unexpected non-loopback request attempts').toEqual([]);
  expect(audit.blockedMutations, 'unexpected blocked non-read requests').toEqual([]);
  expect(audit.blockedOutbound, 'unexpected blocked non-loopback requests').toEqual([]);
});

test.describe('Nurse observation route – non-submitting fixture path', () => {
  test('renders the current observation form without reviving the seeded dashboard or writing records', async ({ page }) => {
    const audit: RequestAudit = {
      observedMutations: [],
      observedOutbound: [],
      blockedMutations: [],
      blockedOutbound: [],
    };
    audits.set(page, audit);
    page.context().on('request', (request) => {
      const method = request.method().toUpperCase();
      if (!isReadMethod(method)) audit.observedMutations.push(method);
      if (isOutbound(request)) audit.observedOutbound.push(method);
    });
    await bootNursePage(page, {
      seed: { nurseDashboard: true },
    });

    // Register after the boot stubs so mutations cannot be silently fulfilled.
    // This is a test-level guard; actual browser execution also requires the
    // existing loopback-only CI/isolated runtime.
    await page.route('**/*', async (route) => {
      const request = route.request();
      const method = request.method().toUpperCase();
      if (!isReadMethod(method)) {
        audit.blockedMutations.push(method);
        await route.abort('blockedbyclient');
        return;
      }
      if (isOutbound(request)) {
        audit.blockedOutbound.push(method);
        await route.abort('blockedbyclient');
        return;
      }
      await route.fallback();
    });

    await page.goto('/daily/health');
    await expect(page).toHaveURL(/\/daily\/health$/);

    // ObservationBridge and HealthObservationForm currently share this ID.
    // Scope the outer root, then assert the unique, actual form controls.
    const observation = page.getByTestId(TESTIDS.NURSE_OBS_PAGE).first();
    await expect(observation).toBeVisible();
    await expect(observation.getByTestId(TESTIDS.NURSE_OBS_USER)).toBeVisible();

    const panel = observation.getByTestId(TESTIDS.NURSE_BP_PANEL);
    await expect(panel).toHaveCount(1);
    await expect(panel).toBeVisible();

    // The old dashboard seed must be present for the negative control to count.
    expect(await page.evaluate(() => window.localStorage.getItem('nurse.dashboard.dev.v1') !== null)).toBe(true);
    for (const id of [
      TESTIDS['nurse-dashboard-root'],
      TESTIDS['nurse-dashboard-summary-total'],
      TESTIDS['nurse-dashboard-summary-pending'],
      TESTIDS['nurse-dashboard-summary-in-progress'],
      TESTIDS['nurse-dashboard-summary-completed'],
      TESTIDS['nurse-dashboard-task-row'],
      TESTIDS.NURSE_HOME_PAGE,
      TESTIDS.NURSE_HOME_TASK_ITEM,
    ]) {
      await expect(page.getByTestId(id)).toHaveCount(0);
    }

    const readQueue = () => page.evaluate(() => window.localStorage.getItem('nurse.queue.v2'));
    const initialQueue = await readQueue();
    expect(initialQueue).toBe('[]');

    const pulse = panel.getByTestId(TESTIDS.NURSE_BP_INPUT_PULSE);
    const systolic = panel.getByTestId(TESTIDS.NURSE_BP_INPUT_SYS);
    const diastolic = panel.getByTestId(TESTIDS.NURSE_BP_INPUT_DIA);
    for (const input of [pulse, systolic, diastolic]) {
      await expect(input).toHaveCount(1);
      await expect(input).toBeVisible();
      await expect(input).toBeEditable();
    }
    await expect(pulse).toHaveValue('76');
    await expect(systolic).toHaveValue('118');
    await expect(diastolic).toHaveValue('72');

    // A genuine form-state interaction, not a save or a sync operation.
    await panel.getByRole('button', { name: '脈拍を増やす' }).click();
    await expect(pulse).toHaveValue('77');
    await expect(systolic).toHaveValue('118');
    await expect(diastolic).toHaveValue('72');
    await panel.getByRole('button', { name: '脈拍を減らす' }).click();
    await expect(pulse).toHaveValue('76');

    const memoToggle = observation.getByTestId(TESTIDS.NURSE_MEMO_TOGGLE);
    const memoPanel = observation.getByTestId(TESTIDS.NURSE_MEMO_PANEL);
    await expect(memoToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(memoPanel).toHaveCount(0);
    await memoToggle.click();
    await expect(memoToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(memoPanel.getByTestId(TESTIDS.NURSE_OBS_MEMO)).toBeVisible();
    await memoToggle.click();
    await expect(memoToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(memoPanel).toHaveCount(0);

    const actions = observation.getByTestId(TESTIDS.NURSE_ACTION_BAR);
    await expect(actions).toBeVisible();
    await expect(actions.getByTestId(TESTIDS.NURSE_OBS_SAVE)).toBeVisible();
    // Save / force-save / sync buttons must not be clicked in this spec.
    expect(await readQueue()).toBe(initialQueue);
    expect(audit.observedMutations).toEqual([]);
    expect(audit.observedOutbound).toEqual([]);
  });
});
