import { expect, test, type Locator, type Page } from '@playwright/test';

import { prepareHydrationApp } from './_helpers/hydrationHud';
import { expectIntent, openPrefetchHud, prefetchFixturePath, prefetchSpans, setPrefetchOnline } from './_helpers/prefetchBrowser';

function viewportHits(spans: Awaited<ReturnType<typeof prefetchSpans>>, key: string) {
  return spans.filter((entry) => entry.key === key && entry.source === 'viewport' &&
    (entry.status === 'completed' || entry.status === 'reused'));
}

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

async function observeViewport(page: Page, link: Locator, key: string) {
  await link.scrollIntoViewIfNeeded();
  await expect(link).toBeInViewport();
  await expectIntent(page, key, 'viewport');
}

async function waitForIntersection(link: Locator, inside: boolean) {
  // Independently witness the component's actual observer margin.
  await link.evaluate((node, expected) => new Promise<void>((resolve, reject) => {
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some(entry => entry.isIntersecting === expected)) return;
      observer.disconnect();
      clearTimeout(timer);
      resolve();
    }, { rootMargin: '80px' });
    const timer = window.setTimeout(() => {
      observer.disconnect();
      reject(new Error('Expected prefetch intersection transition was not observed'));
    }, 5000);
    observer.observe(node);
  }), inside);
}

async function assertNoRepeat(page: Page, link: Locator, key: string) {
  await observeViewport(page, link, key);
  expect(viewportHits(await prefetchSpans(page), key)).toHaveLength(1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await waitForIntersection(link, false);
  await page.evaluate(frame);
  await link.scrollIntoViewIfNeeded();
  await waitForIntersection(link, true);
  await page.evaluate(frame);
  expect(viewportHits(await prefetchSpans(page), key)).toHaveLength(1);
}

test('viewport fires once for real schedules navigation and for the retired template binding', async ({ page }) => {
  await prepareHydrationApp(page);
  await setPrefetchOnline(page, true);
  await page.goto('/');
  const hud = await openPrefetchHud(page);
  await observeViewport(page, page.getByTestId('nav-schedules'), 'route:schedules:week');
  await expect(hud).toContainText('route:schedules:week');
  await expect(hud).toContainText('intent:viewport');

  // The old template key is no longer used by the actual sidebar. Use the real
  // component in a scrollable fixture to prove the observer disconnects.
  await page.goto(prefetchFixturePath);
  const templates = page.getByTestId('fixture-templates');
  await expect(templates).not.toBeInViewport();
  expect(viewportHits(await prefetchSpans(page), 'route:admin:templates')).toHaveLength(0);
  await assertNoRepeat(page, templates, 'route:admin:templates');
});
