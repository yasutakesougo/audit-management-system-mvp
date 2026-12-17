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

type TestWindow = Window & { __PW_PREFETCH_EVENTS__?: Span[] };

export const prefetchSpans = (page: Page) => page.evaluate(() =>
  (window as unknown as TestWindow).__PW_PREFETCH_EVENTS__ ?? [],
);

export async function setPrefetchOnline(page: Page, value: boolean) {
  await page.addInitScript((online) => {
    // Pin only the browser API's reported signals, not the network route.
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
    Object.defineProperty(navigator, 'connection', {
      configurable: true, get: () => ({ downlink: 8, rtt: 80, saveData: false, effectiveType: '4g' }),
    });

    // The application publishes a new latest snapshot, keyed by route. Observe
    // published entries before a different intent can overwrite the previous one.
    const events: Span[] = [];
    const seen = new WeakSet<Span>();
    let current: Span[] | undefined;
    const hud = {};
    Object.defineProperty(hud, 'spans', {
      enumerable: true,
      get: () => current,
      set: (entries: Span[]) => {
        current = entries;
        for (const span of entries) {
          if (seen.has(span)) continue;
          seen.add(span);
          events.push({ ...span, meta: span.meta && { ...span.meta } });
        }
      },
    });
    Object.defineProperty(window, '__PREFETCH_HUD__', { configurable: true, value: hud });
    (window as unknown as TestWindow).__PW_PREFETCH_EVENTS__ = events;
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
