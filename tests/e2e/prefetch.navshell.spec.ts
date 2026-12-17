import { expect, test, type Page } from '@playwright/test';

import { prepareHydrationApp } from './_helpers/hydrationHud';
import { expectIntent, openPrefetchHud, prefetchFixturePath, prefetchSpans, setPrefetchOnline } from './_helpers/prefetchBrowser';

// Only these fixed labels are emitted by the CI report checker.
function phase(id: string) {
  test.info().annotations.push({ type: 'fast-prefetch-phase', description: id });
}

async function expectDashboardIntent(page: Page, source: 'hover' | 'kbd') {
  const failedResponses = new Set<string>();
  const track = (response: { url(): string; status(): number }) => {
    const url = new URL(response.url());
    if (url.origin !== new URL(page.url()).origin || response.status() < 400) return;
    if (url.pathname.startsWith('/src/') || url.pathname.includes('/.vite/deps/')) {
      failedResponses.add(response.status() === 504 ? 'module-http-504' : 'module-http-error');
    }
  };
  page.on('response', track);

  try {
    if (source === 'hover') await page.getByTestId('fixture-dashboard').hover();
    else await page.getByTestId('fixture-dashboard').press('ArrowDown');
    await expectIntent(page, 'route:dashboard', source, '運営状況');
  } catch (error) {
    for (const response of failedResponses) {
      test.info().annotations.push({ type: 'fast-prefetch-signal', description: response });
    }
    const span = (await prefetchSpans(page).catch(() => []))
      .filter((item) => item.key === 'route:dashboard' && item.source === source).at(-1);
    const description = !span ? 'span-absent' : span.status === 'pending' ? 'span-pending'
      : span.status === 'completed' || span.status === 'reused' ? 'span-complete' : 'span-other';
    test.info().annotations.push({ type: 'fast-prefetch-signal', description });
    throw error;
  } finally {
    page.off('response', track);
  }
}

test('real navigation and the retired bindings exercise hover bundles and keyboard intent', async ({ page }) => {
  phase('shell-open');
  await prepareHydrationApp(page);
  await setPrefetchOnline(page, true);
  await page.goto('/');
  const hud = await openPrefetchHud(page);
  phase('shell-schedules-hover');
  const schedules = page.getByTestId('nav-schedules');
  await expect(schedules).toHaveAttribute('href', '/schedules/week');
  await schedules.hover();
  for (const key of ['route:schedules:week', 'mui:forms', 'mui:overlay']) {
    await expectIntent(page, key, 'hover', '週間予定');
    await expect(hud).toContainText(key);
  }
  await expect(hud).toContainText('intent:hover');
  phase('shell-schedules-keyboard');
  await schedules.press('ArrowDown');
  await expectIntent(page, 'route:schedules:week', 'kbd', '週間予定');

  phase('shell-real-navigation');
  // The actual shell now links to these views without the retired preload props.
  await expect(page.getByTestId('nav-dashboard')).toHaveAttribute('href', '/dashboard');
  await expect(page.getByRole('link', { name: '管理ツール', exact: true })).toHaveAttribute('href', '/admin');
  const audit = page.getByTestId('nav-audit');
  await expect(audit).toHaveAttribute('href', '/audit');
  await audit.press('Enter');
  await expect(page).toHaveURL(/\/audit(?:[/?#]|$)/);

  // No product routes are re-wired. The same live component and real registry
  // cover the old dashboard/template bundle combinations and audit keyboard preload.
  phase('fixture-open');
  await page.goto(prefetchFixturePath);
  const fixtureDashboard = page.getByTestId('fixture-dashboard');
  await expect(fixtureDashboard).toBeVisible();
  await page.mouse.move(0, 0);
  phase('fixture-dashboard-hover');
  await expectDashboardIntent(page, 'hover');
  phase('fixture-dashboard-bundles');
  for (const key of ['mui:data', 'mui:feedback']) {
    await expectIntent(page, key, 'hover', '運営状況');
  }
  phase('fixture-templates-hover');
  await page.getByTestId('fixture-templates').hover();
  for (const key of ['route:admin:templates', 'mui:forms', 'mui:overlay']) {
    await expectIntent(page, key, 'hover', '管理テンプレート');
  }
  phase('fixture-audit-keyboard');
  await page.getByTestId('fixture-audit').press('Enter');
  await expectIntent(page, 'route:audit', 'kbd');
  await expect(page.getByTestId('fixture-location')).toHaveText('/audit');
});

test('offline signal records no successful prefetch for the same configured link', async ({ page }) => {
  await setPrefetchOnline(page, false);
  phase('fixture-open');
  await page.goto(prefetchFixturePath);
  phase('offline-negative');
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  const dashboard = page.getByTestId('fixture-dashboard');
  await dashboard.press('ArrowDown');
  expect((await prefetchSpans(page)).filter((span) => span.key === 'route:dashboard')).toEqual([]);
  phase('offline-online-positive');
  // Positive control, same browser and link, without opening network egress.
  await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true }));
  await expectDashboardIntent(page, 'kbd');
});
