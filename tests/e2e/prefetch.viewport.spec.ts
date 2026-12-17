import { expect, test, type Locator, type Page } from '@playwright/test';

import { prepareHydrationApp } from './_helpers/hydrationHud';
import { expectIntent, openPrefetchHud, prefetchFixturePath, prefetchSpans, setPrefetchOnline } from './_helpers/prefetchBrowser';

async function viewportSnapshot(page: Page, key: string) {
  const span = (await prefetchSpans(page)).find((entry) => entry.key === key && entry.source === 'viewport');
  return span ? { startedAt: span.startedAt, lastHitAt: span.lastHitAt } : null;
}

async function assertNoRepeat(page: Page, link: Locator, key: string) {
  await link.scrollIntoViewIfNeeded();
  await expectIntent(page, key, 'viewport');
  const first = await viewportSnapshot(page, key);
  expect(first).not.toBeNull();
  // Move off screen and back, allowing intersection callbacks to run.
  const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  await page.evaluate(async () => {
    window.scrollTo(0, 0);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await link.scrollIntoViewIfNeeded();
  await page.evaluate(frame);
  expect(await viewportSnapshot(page, key)).toEqual(first);
}

test('viewport fires once for real schedules navigation and for the retired template binding', async ({ page }) => {
  await prepareHydrationApp(page);
  await setPrefetchOnline(page, true);
  await page.goto('/');
  const hud = await openPrefetchHud(page);
  await assertNoRepeat(page, page.getByTestId('nav-schedules'), 'route:schedules:week');
  await expect(hud).toContainText('route:schedules:week');
  await expect(hud).toContainText('intent:viewport');

  // The old template key is no longer used by the actual sidebar. Use the real
  // component in a scrollable fixture to prove the observer disconnects.
  await page.goto(prefetchFixturePath);
  const templates = page.getByTestId('fixture-templates');
  await expect(templates).not.toBeInViewport();
  expect(await viewportSnapshot(page, 'route:admin:templates')).toBeNull();
  await assertNoRepeat(page, templates, 'route:admin:templates');
});
