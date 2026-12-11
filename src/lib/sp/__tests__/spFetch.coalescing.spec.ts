import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EnvRecord } from '@/lib/env';
import { createSpFetch } from '../spFetch';

function createTestEnv(): EnvRecord {
  return {
    VITE_SKIP_LOGIN: '0',
    VITE_SKIP_SHAREPOINT: '0',
    VITE_FORCE_SHAREPOINT: '1',
    VITE_DEMO_MODE: '0',
    VITE_E2E_MSAL_MOCK: '0',
    VITE_AUDIT_DEBUG: '0',
  } as unknown as EnvRecord;
}

function createFetcher() {
  return createSpFetch({
    acquireToken: async () => 'test-token',
    baseUrl: 'https://example.sharepoint.com/sites/welfare/_api/web',
    config: createTestEnv(),
    retrySettings: { maxAttempts: 1, baseDelay: 1, capDelay: 1 },
    debugEnabled: false,
    spSiteLegacy: '/sites/welfare',
    throwOnError: true,
  });
}

describe('spFetch in-flight GET coalescing', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('coalesces concurrent identical GET requests and lets each caller read the body', async () => {
    let resolveFetch!: (response: Response) => void;
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const spFetch = createFetcher();
    const p1 = spFetch("/lists/getbytitle('Users_Master')/items");
    const p2 = spFetch("/lists/getbytitle('Users_Master')/items");

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    resolveFetch(
      new Response(JSON.stringify({ value: [{ Id: 1 }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(await r1.json()).toEqual({ value: [{ Id: 1 }] });
    expect(await r2.json()).toEqual({ value: [{ Id: 1 }] });
  });

  it('does not cache across sequential GET requests after completion', async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ value: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const spFetch = createFetcher();
    await spFetch("/lists/getbytitle('Users_Master')/items");
    await spFetch("/lists/getbytitle('Users_Master')/items");

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not coalesce POST requests or GETs with custom AbortSignal', async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const spFetch = createFetcher();
    const ac1 = new AbortController();
    const ac2 = new AbortController();

    await Promise.all([
      spFetch("/lists/getbytitle('Users_Master')/items", { signal: ac1.signal }),
      spFetch("/lists/getbytitle('Users_Master')/items", { signal: ac2.signal }),
      spFetch("/lists/getbytitle('Users_Master')/items", { method: 'POST', body: '{}' }),
      spFetch("/lists/getbytitle('Users_Master')/items", { method: 'POST', body: '{}' }),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
