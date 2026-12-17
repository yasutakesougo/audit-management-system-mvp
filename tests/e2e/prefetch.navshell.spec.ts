import { expect, test } from '@playwright/test';

import { prepareHydrationApp } from './_helpers/hydrationHud';
import { expectIntent, openPrefetchHud, prefetchFixturePath, prefetchSpans, setPrefetchOnline } from './_helpers/prefetchBrowser';

test('real navigation and the retired bindings exercise hover bundles and keyboard intent', async ({ page }) => {
  await prepareHydrationApp(page);
  await setPrefetchOnline(page, true);
  await page.goto('/');
  const hud = await openPrefetchHud(page);
  const schedules = page.getByTestId('nav-schedules');
  await expect(schedules).toHaveAttribute('href', '/schedules/week');
  await schedules.hover();
  for (const key of ['route:schedules:week', 'mui:forms', 'mui:overlay']) {
    await expectIntent(page, key, 'hover', '週間予定');
    await expect(hud).toContainText(key);
  }
  await expect(hud).toContainText('intent:hover');
  await schedules.press('ArrowDown');
  await expectIntent(page, 'route:schedules:week', 'kbd', '週間予定');

  // The actual shell now links to these views without the retired preload props.
  await expect(page.getByTestId('nav-dashboard')).toHaveAttribute('href', '/dashboard');
  await expect(page.getByRole('link', { name: '管理ツール', exact: true })).toHaveAttribute('href', '/admin');
  const audit = page.getByTestId('nav-audit');
  await expect(audit).toHaveAttribute('href', '/audit');
  await audit.press('Enter');
  await expect(page).toHaveURL(/\/audit(?:[/?#]|$)/);

  // No product routes are re-wired. The same live component and real registry
  // cover the old dashboard/template bundle combinations and audit keyboard preload.
  await page.goto(prefetchFixturePath);
  const fixtureDashboard = page.getByTestId('fixture-dashboard');
  await expect(fixtureDashboard).toBeVisible();
  await page.mouse.move(0, 0);
  await fixtureDashboard.hover();
  for (const key of ['route:dashboard', 'mui:data', 'mui:feedback']) {
    await expectIntent(page, key, 'hover', '運営状況');
  }
  await page.getByTestId('fixture-templates').hover();
  for (const key of ['route:admin:templates', 'mui:forms', 'mui:overlay']) {
    await expectIntent(page, key, 'hover', '管理テンプレート');
  }
  await page.getByTestId('fixture-audit').press('Enter');
  await expectIntent(page, 'route:audit', 'kbd');
  await expect(page.getByTestId('fixture-location')).toHaveText('/audit');
});

test('offline signal records no successful prefetch for the same configured link', async ({ page }) => {
  await setPrefetchOnline(page, false);
  await page.goto(prefetchFixturePath);
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  const dashboard = page.getByTestId('fixture-dashboard');
  await dashboard.press('ArrowDown');
  expect((await prefetchSpans(page)).filter((span) => span.key === 'route:dashboard')).toEqual([]);
  // Positive control, same browser and link, without opening network egress.
  await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true }));
  await dashboard.press('ArrowDown');
  await expectIntent(page, 'route:dashboard', 'kbd', '運営状況');
});
