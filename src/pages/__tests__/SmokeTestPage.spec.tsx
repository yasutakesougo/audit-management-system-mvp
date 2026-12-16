import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readEnv } from '../../lib/env';
import SmokeTestPage from '../SmokeTestPage';
import { resolveSmokeTestSharePointConfig, smokeTestApiUrl, withSmokeTestTarget } from '../smokeTestSharePointConfig';

const { acquireTokenSilent } = vi.hoisted(() => ({
  acquireTokenSilent: vi.fn(),
}));
vi.mock('@azure/msal-react', () => ({
  useMsal: () => ({
    accounts: [{ username: 'synthetic@example.invalid' }],
    instance: { acquireTokenSilent },
  }),
}));

const origin = 'https://contoso.sharepoint.com';
const scope = origin + '/AllSites.Read';
const fetchStub = vi.fn<typeof fetch>();
const enabledValues = ['1', 'true', ' TRUE ', 'yes', 'on'] as const;
const invalidValues = ['maybe', 'n', 'disabled', '2'] as const;
const disabledValues = ['0', 'false', ' No ', 'off', ''] as const;
const flags = ['VITE_SKIP_LOGIN', 'VITE_SKIP_SHAREPOINT', 'VITE_DEMO_MODE', 'VITE_FORCE_DEMO',
  'VITE_E2E', 'VITE_E2E_MSAL_MOCK', 'VITE_DEMO'] as const;
const buttons = () => [
  screen.getByRole('button', { name: /run smoke test/i }),
  screen.getByRole('button', { name: /24-list health check/i }),
];

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('fetch', fetchStub);
  for (const flag of flags) vi.stubEnv(flag, '0');
  vi.stubEnv('VITE_FORCE_SHAREPOINT', '0');
  vi.stubEnv('VITE_MSAL_CLIENT_ID', 'synthetic-client');
  vi.stubEnv('VITE_MSAL_TENANT_ID', 'synthetic-tenant');
  vi.stubEnv('VITE_SP_RESOURCE', origin);
  vi.stubEnv('VITE_SP_SITE_RELATIVE', '/sites/a');
  vi.stubEnv('VITE_SP_SCOPE_DEFAULT', '');
  acquireTokenSilent.mockReset().mockResolvedValue({ accessToken: 'test-token' });
  fetchStub.mockReset().mockImplementation(async () =>
    new Response(JSON.stringify({ value: [] }), { status: 200 }),
  );
});

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function expectStopped() {
  expect(screen.getByRole('alert')).toHaveTextContent(/diagnostics unavailable/i);
  for (const button of buttons()) expect(button).toBeDisabled();
  expect(acquireTokenSilent).not.toHaveBeenCalled();
  expect(fetchStub).not.toHaveBeenCalled();
}

async function clickDiagnostic(user: ReturnType<typeof userEvent.setup>, button: HTMLElement) {
  // Drain React updates from the async diagnostics handler before asserting the result.
  await act(async () => {
    await user.click(button);
  });
}

async function runBoth() {
  const user = userEvent.setup();
  const view = render(<SmokeTestPage />);
  try {
    const requests = [];
    for (const button of buttons()) {
      expect(button).toBeEnabled();
      const tokenStart = acquireTokenSilent.mock.calls.length;
      const fetchStart = fetchStub.mock.calls.length;
      await clickDiagnostic(user, button);
      await waitFor(() => {
        expect(acquireTokenSilent).toHaveBeenCalledTimes(tokenStart + 1);
        expect(fetchStub.mock.calls.length).toBeGreaterThan(fetchStart);
        expect(button).toBeEnabled();
      });
      const [request] = acquireTokenSilent.mock.calls[tokenStart];
      expect(request.scopes).toEqual([scope]);
      const calls = fetchStub.mock.calls.slice(fetchStart).map(([url, init]) => {
        const parsed = new URL(String(url));
        expect(parsed.origin).toBe(origin);
        expect(parsed.pathname).toMatch(/^\/sites\/a\/_api\/web\/lists/);
        expect(init).toMatchObject({ method: 'GET', redirect: 'error' });
        return { url: parsed.href, method: init?.method, redirect: init?.redirect };
      });
      requests.push({ scopes: request.scopes, calls });
    }
    return requests;
  } finally {
    view.unmount();
  }
}

describe('SmokeTestPage SharePoint diagnostics boundary', () => {
  it.each([
    ['VITE_SP_RESOURCE', ''],
    ['VITE_SP_RESOURCE', 'http://contoso.sharepoint.com'],
    ['VITE_SP_RESOURCE', 'https://user@contoso.sharepoint.com'],
    ['VITE_SP_RESOURCE', origin + '/sites/a'],
    ['VITE_SP_RESOURCE', 'https://contoso.sharepoint.com:8443'],
    ['VITE_SP_RESOURCE', 'https://contoso.sharepoint.com.example.invalid'],
    ['VITE_SP_SITE_RELATIVE', ''],
    ['VITE_SP_SITE_RELATIVE', 'https://example.invalid/x'],
    ['VITE_SP_SITE_RELATIVE', '//example.invalid/x'],
    ['VITE_SP_SITE_RELATIVE', '@example.invalid/x'],
    ['VITE_SP_SITE_RELATIVE', '.example.invalid/sites/a'],
    ['VITE_SP_SITE_RELATIVE', ':8443/sites/a'],
    ['VITE_SP_SITE_RELATIVE', '/sites/a/%2E%2E'],
    ['VITE_SP_SCOPE_DEFAULT', 'https://fabrikam.sharepoint.com/AllSites.Read'],
    ['VITE_SP_SCOPE_DEFAULT', 'https://contoso-my.sharepoint.com/AllSites.Read'],
    ['VITE_SP_SCOPE_DEFAULT', 'https://contoso-admin.sharepoint.com/AllSites.Read'],
    ['VITE_SP_SCOPE_DEFAULT', origin + '/AllSites.FullControl'],
    ['VITE_SP_SCOPE_DEFAULT', origin + '/AllSites.Write'],
    ['VITE_SP_SCOPE_DEFAULT', origin + '/AllSites.read'],
    ['VITE_SP_SCOPE_DEFAULT', 'http://contoso.sharepoint.com/AllSites.Read'],
    ['VITE_SP_SCOPE_DEFAULT', scope + '?extra=1'],
    ['VITE_SP_SCOPE_DEFAULT', origin + '/.default'],
    ['VITE_SP_SCOPE_DEFAULT', origin + '/allsites.read'],
    ['VITE_SP_SCOPE_DEFAULT', scope + '/'],
    ['VITE_SP_SCOPE_DEFAULT', scope + ' ' + scope],
    ['VITE_SP_SCOPE_DEFAULT', 'not-a-valid-scope'],
    ['VITE_SP_SCOPE_DEFAULT', scope + ',' + scope],
  ])('stops for invalid %s=%s', (key, value) => {
    vi.stubEnv(key, value);
    render(<SmokeTestPage />);
    expectStopped();
  });

  it.each(flags.flatMap((key) => [0, 1].flatMap((force) => [
    ...enabledValues.map((value) => ({ key, force, value, reason: 'skip-enabled' })),
    ...invalidValues.map((value) => ({ key, force, value, reason: 'invalid-flag' })),
  ])))('stops for $key=$value with force=$force ($reason)', ({ key, force, value, reason }) => {
    vi.stubEnv(key, value);
    vi.stubEnv('VITE_FORCE_SHAREPOINT', String(force));
    render(<SmokeTestPage />);
    expectStopped();
    expect(screen.getByRole('alert')).toHaveTextContent(reason);
  });

  it.each(flags.flatMap((key) => disabledValues.map((value) => ({ key, value }))))(
    'keeps the UI enabled for the false control $key=$value', ({ key, value }) => {
      vi.stubEnv(key, value);
      render(<SmokeTestPage />);
      for (const button of buttons()) expect(button).toBeEnabled();
    },
  );

  it.each(flags.flatMap((key) => disabledValues.map((value) => ({ key, value }))))(
    'matches ordinary requests for the false flag $key=$value', async ({ key, value }) => {
      const ordinary = await runBoth();
      vi.stubEnv(key, value);
      expect(await runBoth()).toEqual(ordinary);
    },
  );

  it.each([
    { value: '1', reason: 'skip-enabled' }, { value: 'true', reason: 'skip-enabled' },
    { value: '', reason: 'invalid-flag' }, { value: 'maybe', reason: 'invalid-flag' },
  ])('stops for localStorage skipLogin=$value ($reason)', ({ value, reason }) => {
    window.localStorage.setItem('skipLogin', value);
    render(<SmokeTestPage />);
    expectStopped();
    expect(screen.getByRole('alert')).toHaveTextContent(reason);
  });

  it.each([null, '0', 'false', ' no ', 'OFF'])(
    'keeps the UI enabled for the localStorage false control %s', (value) => {
      if (value !== null) window.localStorage.setItem('skipLogin', value);
      render(<SmokeTestPage />);
      for (const button of buttons()) expect(button).toBeEnabled();
    },
  );

  it.each([null, '0', 'false', ' no ', 'OFF'])(
    'matches ordinary requests for the false localStorage value %s', async (value) => {
      const ordinary = await runBoth();
      if (value !== null) window.localStorage.setItem('skipLogin', value);
      expect(await runBoth()).toEqual(ordinary);
    },
  );

  it('runs both tools with scope derived from the validated resource', runBoth);

  it('accepts the explicit canonical scope and a known false flag', async () => {
    vi.stubEnv('VITE_SP_SCOPE_DEFAULT', 'https://CONTOSO.sharepoint.com/AllSites.Read');
    vi.stubEnv('VITE_DEMO', ' oFF ');
    window.localStorage.setItem('skipLogin', ' NO ');
    await runBoth();
  });

  it('derives for a whitespace-only scope when no lower value is present', async () => {
    vi.stubEnv('VITE_SP_SCOPE_DEFAULT', ' \t ');
    await runBoth();
  });

  it.each([scope, origin + '/AllSites.FullControl'])(
    'checks a lower scope when a higher scope is blank (%s)', async (lowerValue) => {
      vi.stubEnv('VITE_SP_SCOPE_DEFAULT', lowerValue);
      vi.stubGlobal('__ENV__', { __ALLOW_RUNTIME_FLAG_OVERRIDES__: '1', VITE_SP_SCOPE_DEFAULT: ' \t ' });
      expect(readEnv('VITE_SP_SCOPE_DEFAULT')).toBe(lowerValue);
      if (lowerValue === scope) {
        await runBoth();
      } else {
        render(<SmokeTestPage />);
        expectStopped();
        expect(screen.getByRole('alert')).toHaveTextContent('invalid-scope');
      }
    },
  );

  // U12: fetch-stub behavior only, not proof of browser redirect enforcement.
  it.each([0, 1])('reports a rejected fetch for control %s', async (index) => {
    fetchStub.mockRejectedValue(new TypeError('synthetic redirect rejected'));
    const user = userEvent.setup();
    render(<SmokeTestPage />);
    await clickDiagnostic(user, buttons()[index]);
    await screen.findAllByText(/synthetic redirect rejected/i);
    expect(fetchStub).toHaveBeenCalled();
    for (const [url, init] of fetchStub.mock.calls) {
      expect(new URL(String(url)).origin).toBe(origin);
      expect(init?.redirect).toBe('error');
    }
  });

  it.each([0, 1])('D4: stops from enabled control %s if settings change before activation', async (index) => {
    const user = userEvent.setup();
    render(<SmokeTestPage />);
    const button = buttons()[index];
    expect(button).toBeEnabled();
    vi.stubEnv('VITE_DEMO', '1');
    // No re-render yet: press the still-enabled button.
    expect(button).toBeEnabled();
    await clickDiagnostic(user, button);
    expectStopped();
  });
});

describe('SmokeTestPage direct defenses (not ordinary UI evidence)', () => {
  // D3: 通常UIでは未到達。共通ガードを直接試し、実ボタンの再判定は通常UIのD4で確認。
  it('D3: does not run a guarded action when directly invoked with stopped settings', async () => {
    const action = vi.fn(async () => {
      await acquireTokenSilent({ scopes: [scope] });
      await fetchStub(origin);
    });
    const handler = withSmokeTestTarget(
      () => ({ ok: false, reason: 'skip-enabled', key: 'VITE_DEMO' }),
      action,
    );
    await handler();
    expect(action).not.toHaveBeenCalled();
    expect(acquireTokenSilent).not.toHaveBeenCalled();
    expect(fetchStub).not.toHaveBeenCalled();
  });

  // D6: 通常UIでは未到達。ストレージ例外を注入する防御テスト。
  it('D6: stops on a localStorage read error', () => {
    const getItem = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key) {
      if (key === 'skipLogin') throw new Error('synthetic read failure');
      return getItem.call(this, key);
    });
    render(<SmokeTestPage />);
    expectStopped();
    expect(screen.getByRole('alert')).toHaveTextContent('config-read-failed');
  });

  const source = {
    VITE_SP_RESOURCE: origin,
    VITE_SP_SITE_RELATIVE: '/sites/a',
  };
  const resolve = (overrides: Record<string, string> = {}, storage: () => string | null = () => null) =>
    resolveSmokeTestSharePointConfig((key) => ({ ...source, ...overrides })[key] ?? '', storage);

  it('uses a validated scope and a canonical site URL', () => {
    expect(resolve({ VITE_SP_RESOURCE: origin + '/', VITE_SP_SCOPE_DEFAULT: scope })).toEqual({
      ok: true, origin, scope, siteBaseUrl: origin + '/sites/a',
    });
  });

  it('stops without reflecting the malformed input', () => {
    expect(resolve({ VITE_SP_SCOPE_DEFAULT: 'bad-value' })).toEqual({
      ok: false, reason: 'invalid-scope', key: 'VITE_SP_SCOPE_DEFAULT',
    });
    expect(resolve({}, () => { throw new Error('private value'); })).toEqual({
      ok: false, reason: 'config-read-failed', key: 'skipLogin',
    });
  });

  // D5: 通常UIでは未到達。呼び出し元が渡さない絶対URLを直接与える。
  it('rejects absolute destinations at the diagnostic request boundary', () => {
    const target = resolve();
    expect(target.ok).toBe(true);
    if (!target.ok) throw new Error('Expected a validated target');
    expect(() => smokeTestApiUrl(target, 'https://example.invalid/')).toThrow('Invalid diagnostic request path');
  });
});
