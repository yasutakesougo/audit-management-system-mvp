import { expect, type Page } from '@playwright/test';

type Span = {
  key: string;
  source: string;
  status: string;
  startedAt: number;
  lastHitAt: number;
  meta?: { label?: string; intent?: string };
};

export const prefetchFixturePath = '/tests/e2e/fixtures/prefetch-legacy-links.html';

export const prefetchSpans = (page: Page) => page.evaluate(() =>
  (window as typeof window & { __PREFETCH_HUD__?: { spans?: Span[] } }).__PREFETCH_HUD__?.spans ?? [],
);

export async function setPrefetchOnline(page: Page, value: boolean) {
  // Signal only. The browser remains inside the same loopback-only namespace.
  await page.addInitScript((online) => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
  }, value);
}

export async function openPrefetchHud(page: Page) {
  const hud = page.getByTestId('prefetch-hud');
  const toggle = page.getByTestId('prefetch-hud-toggle');
  await expect.poll(async () => (await hud.isVisible()) || (await toggle.isVisible()), { timeout: 15_000 }).toBe(true);
  if (!(await hud.isVisible())) await toggle.click();
  await expect(hud).toBeVisible();
  return hud;
}

export async function expectIntent(page: Page, key: string, source: string, label?: string) {
  await expect.poll(async () => (await prefetchSpans(page)).some((s) =>
    s.key === key && s.source === source && s.meta?.intent === source
    && (label === undefined || s.meta?.label === label)
    && (s.status === 'completed' || s.status === 'reused'),
  ), { timeout: 15_000 }).toBe(true);
}
