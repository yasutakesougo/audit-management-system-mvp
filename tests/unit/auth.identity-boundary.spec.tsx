import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventType, type EventMessage, type IPublicClientApplication } from '@azure/msal-browser';
import type { AccountInfo } from '@azure/msal-common';
import { useAuth, __resetTokenCache } from '@/auth/useAuth';
import { acquireSpAccessToken } from '@/lib/msal';
import { claimMsalPca, prepareMsalLogin } from '@/auth/msalIdentity';
import { wireMsalRoleInvalidation } from '@/auth/msalEvents';
import { useMsalContext } from '@/auth/MsalProvider';

vi.mock('@/auth/MsalProvider', () => ({ useMsalContext: vi.fn() }));
vi.mock('@/lib/env', async () => ({
  ...await vi.importActual<typeof import('@/lib/env')>('@/lib/env'),
  isE2eMsalMockEnabled: () => false,
  shouldSkipLogin: () => false,
}));

const A: AccountInfo = { homeAccountId: 'home-a', localAccountId: 'local-a', tenantId: 'tenant-a', environment: 'login.microsoftonline.com', username: 'same@example.invalid' };
const B: AccountInfo = { homeAccountId: 'home-a', localAccountId: 'local-b', tenantId: 'tenant-b', environment: 'login.microsoftonline.com', username: 'same@example.invalid' };
const sp = 'https://synthetic.sharepoint.com';
const graph = 'https://graph.microsoft.com';
const reply = (account: AccountInfo, accessToken: string, expiresOn = new Date(Date.now() + 3600_000)) => ({ account, accessToken, expiresOn });
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

const client = (initial: AccountInfo | null = A) => {
  let active = initial;
  let callback: ((e: EventMessage) => void) | undefined;
  const pca = {
    getActiveAccount: vi.fn(() => active),
    getAllAccounts: vi.fn(() => [A, B]),
    getConfiguration: vi.fn(() => ({ auth: { clientId: 'synthetic-client', authority: 'https://login.microsoftonline.com/synthetic-tenant' } })),
    setActiveAccount: vi.fn((account: AccountInfo | null) => { active = account; }),
    acquireTokenSilent: vi.fn(),
    loginRedirect: vi.fn().mockResolvedValue(undefined),
    logoutRedirect: vi.fn().mockResolvedValue(undefined),
    addEventCallback: vi.fn((cb: (e: EventMessage) => void) => { callback = cb; return 'synthetic-callback'; }),
  };
  const instance = pca as unknown as IPublicClientApplication;
  const fire = (eventType: EventType, payload?: unknown) => callback?.({ eventType, payload, timestamp: Date.now(), interactionType: null, error: null } as EventMessage);
  return { pca, instance, fire };
};
const renderAuth = (c: ReturnType<typeof client>) => {
  vi.mocked(useMsalContext).mockReturnValue({ instance: c.instance, accounts: [A, B], inProgress: 'none', authReady: true } as ReturnType<typeof useMsalContext>);
  return renderHook(() => useAuth());
};
const hook = (c: ReturnType<typeof client>) => renderAuth(c).result.current;
const setGlobal = (c: ReturnType<typeof client>) => {
  vi.stubGlobal('__MSAL_PUBLIC_CLIENT__', c.instance);
  expect(claimMsalPca(c.instance)).toBe(true);
};

describe('shared authentication identity boundary – synthetic subjects only', () => {
  beforeEach(() => { __resetTokenCache(); sessionStorage.clear(); localStorage.clear(); });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('hook separates same username/home but distinct tenant/local identities before cache hit', async () => {
    const c = client(); const rendered = renderAuth(c);
    c.pca.acquireTokenSilent.mockResolvedValueOnce(reply(A, 'A1')).mockResolvedValueOnce(reply(B, 'B1'));
    expect(await rendered.result.current.acquireToken(sp)).toBe('A1');
    c.pca.setActiveAccount(B); rendered.rerender();
    expect(await rendered.result.current.acquireToken(sp)).toBe('B1');
    expect(c.pca.acquireTokenSilent).toHaveBeenCalledTimes(2);
  });

  it('hook rejects old pending result and does not piggyback a different subject', async () => {
    const c = client(); const rendered = renderAuth(c); const pending = deferred<ReturnType<typeof reply>>();
    c.pca.acquireTokenSilent.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(reply(B, 'B1'));
    const old = rendered.result.current.acquireToken(sp);
    c.pca.setActiveAccount(B); rendered.rerender();
    const newer = rendered.result.current.acquireToken(sp);
    pending.resolve(reply(A, 'A1'));
    expect(await old).toBeNull();
    expect(await newer).toBe('B1');
    expect(sessionStorage.getItem('spToken')).toBe('B1');
  });

  it('hook checks returned subject before cache or storage', async () => {
    const c = client(); const auth = hook(c);
    c.pca.acquireTokenSilent.mockResolvedValue(reply(B, 'WRONG'));
    expect(await auth.acquireToken(sp)).toBeNull();
    expect(sessionStorage.getItem('spToken')).not.toBe('WRONG');
  });

  it('hook logout-start invalidates pending work before SDK settles', async () => {
    const c = client(); const auth = hook(c); const pending = deferred<ReturnType<typeof reply>>();
    c.pca.acquireTokenSilent.mockReturnValueOnce(pending.promise);
    const old = auth.acquireToken(sp);
    await act(async () => { await auth.signOut(); });
    pending.resolve(reply(A, 'A1'));
    expect(await old).toBeNull();
    expect(sessionStorage.getItem('spToken')).not.toBe('A1');
  });

  it('hook rejects stale A→B→A result and stale finally cannot evict new A flight', async () => {
    const c = client(); const rendered = renderAuth(c);
    const oldA = deferred<ReturnType<typeof reply>>(); const newA = deferred<ReturnType<typeof reply>>();
    c.pca.acquireTokenSilent.mockReturnValueOnce(oldA.promise).mockResolvedValueOnce(reply(B, 'B1')).mockReturnValueOnce(newA.promise);
    const first = rendered.result.current.acquireToken(sp);
    c.pca.setActiveAccount(B); rendered.rerender();
    expect(await rendered.result.current.acquireToken(graph)).toBe('B1');
    c.pca.setActiveAccount(A); rendered.rerender();
    const fresh = rendered.result.current.acquireToken(sp);
    oldA.resolve(reply(A, 'stale'));
    expect(await first).toBeNull();
    const joined = rendered.result.current.acquireToken(sp);
    newA.resolve(reply(A, 'fresh'));
    expect(await fresh).toBe('fresh');
    expect(await joined).toBe('fresh');
    expect(c.pca.acquireTokenSilent).toHaveBeenCalledTimes(3);
  });

  it('lib scope keys isolate concurrent requests', async () => {
    const c = client(); setGlobal(c);
    const p = deferred<ReturnType<typeof reply>>();
    c.pca.acquireTokenSilent.mockReturnValueOnce(p.promise).mockResolvedValueOnce(reply(A, 'two'));
    const first = acquireSpAccessToken([sp + '/.default']);
    const second = acquireSpAccessToken(['User.Read']);
    p.resolve(reply(A, 'one'));
    expect(await first).toBe('one');
    expect(await second).toBe('two');
  });

  it('lib rejects stale subject and serves new subject with own request', async () => {
    const c = client(); setGlobal(c);
    const p = deferred<ReturnType<typeof reply>>();
    c.pca.acquireTokenSilent.mockReturnValueOnce(p.promise).mockResolvedValueOnce(reply(B, 'B1'));
    const old = acquireSpAccessToken([sp + '/.default']).catch(() => null);
    c.pca.setActiveAccount(B);
    const fresh = acquireSpAccessToken([sp + '/.default']);
    p.resolve(reply(A, 'A1'));
    expect(await old).toBeNull();
    expect(await fresh).toBe('B1');
    expect(sessionStorage.getItem('spToken')).toBe('B1');
  });

  it('lib rejects returned account mismatch', async () => {
    const c = client(); setGlobal(c);
    c.pca.acquireTokenSilent.mockResolvedValue(reply(B, 'WRONG'));
    await expect(acquireSpAccessToken([sp + '/.default'])).rejects.toThrow();
    expect(sessionStorage.getItem('spToken')).not.toBe('WRONG');
  });

  it('rejects stale bootstrap A→other PCA→A even when original active account did not change', async () => {
    const c = client(); const replacement = client(); setGlobal(c);
    const old = deferred<ReturnType<typeof reply>>();
    c.pca.acquireTokenSilent.mockReturnValueOnce(old.promise).mockResolvedValueOnce(reply(A, 'fresh-A'));
    replacement.pca.acquireTokenSilent.mockResolvedValue(reply(A, 'replacement'));
    const first = acquireSpAccessToken([sp + '/.default']).catch(() => null);
    setGlobal(replacement);
    expect(await acquireSpAccessToken([sp + '/.default'])).toBe('replacement');
    setGlobal(c);
    const fresh = acquireSpAccessToken([sp + '/.default']);
    old.resolve(reply(A, 'stale-A'));
    expect(await first).toBeNull();
    expect(await fresh).toBe('fresh-A');
  });

  it('preserves same principal singleflight and 4-minute cache, while resource scopes remain separate', async () => {
    const c = client(); const auth = hook(c);
    const p = deferred<ReturnType<typeof reply>>();
    c.pca.acquireTokenSilent.mockReturnValueOnce(p.promise).mockResolvedValueOnce(reply(A, 'graph')).mockResolvedValueOnce(reply(A, 'sp2'));
    const first = auth.acquireToken(sp); const joined = auth.acquireToken(sp + '/');
    p.resolve(reply(A, 'sp1'));
    expect(await first).toBe('sp1'); expect(await joined).toBe('sp1');
    expect(await auth.acquireToken(sp)).toBe('sp1');
    expect(await auth.acquireToken(graph)).toBe('graph');
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 240_001);
    expect(await auth.acquireToken(sp)).toBe('sp2');
    clock.mockRestore();
    expect(c.pca.acquireTokenSilent).toHaveBeenCalledTimes(3);
  });

  it('old failure cannot clear newer token, role or emit an interaction prompt', async () => {
    const c = client(); const rendered = renderAuth(c); const pending = deferred<ReturnType<typeof reply>>();
    c.pca.acquireTokenSilent.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(reply(B, 'new-B'));
    const old = rendered.result.current.acquireToken(sp);
    c.pca.setActiveAccount(B); rendered.rerender();
    expect(await rendered.result.current.acquireToken(sp)).toBe('new-B');
    localStorage.setItem('role', 'B-role');
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    pending.reject(Object.assign(new Error('synthetic old failure'), { errorCode: 'interaction_required' }));
    expect(await old).toBeNull();
    expect(sessionStorage.getItem('spToken')).toBe('new-B');
    expect(localStorage.getItem('role')).toBe('B-role');
    expect(dispatch.mock.calls.some(([e]) => e.type === 'msal-interaction-required')).toBe(false);
  });

  it('cross-tab observed active change fences A→B→A with no intervening request', async () => {
    const c = client(); setGlobal(c); wireMsalRoleInvalidation(c.instance, EventType);
    const pending = deferred<ReturnType<typeof reply>>();
    c.pca.acquireTokenSilent.mockReturnValueOnce(pending.promise);
    const old = acquireSpAccessToken([sp + '/.default']).catch(() => null);
    c.pca.setActiveAccount(B); c.fire('msal:activeAccountChanged' as EventType);
    c.pca.setActiveAccount(A); c.fire('msal:activeAccountChanged' as EventType);
    pending.resolve(reply(A, 'stale'));
    expect(await old).toBeNull();
  });

  it('account removal and logout-start prevent restoration from cached accounts', async () => {
    const c = client(); setGlobal(c); wireMsalRoleInvalidation(c.instance, EventType);
    c.fire(EventType.ACCOUNT_REMOVED, A);
    await expect(acquireSpAccessToken([sp + '/.default'])).rejects.toThrow();
    expect(c.pca.acquireTokenSilent).not.toHaveBeenCalled();
    const correlationId = prepareMsalLogin(c.instance);
    c.fire('msal:loginStart' as EventType, { correlationId });
    c.fire(EventType.LOGIN_SUCCESS, { account: B, correlationId });
    c.pca.acquireTokenSilent.mockResolvedValue(reply(B, 'B1'));
    expect(await acquireSpAccessToken([sp + '/.default'])).toBe('B1');
    c.fire('msal:logoutStart' as EventType, { account: B });
    await expect(acquireSpAccessToken([sp + '/.default'])).rejects.toThrow();
  });

  it('does not revive logged out identity from old interactive event without a new login start', async () => {
    const c = client(); setGlobal(c); wireMsalRoleInvalidation(c.instance, EventType);
    c.fire('msal:logoutStart' as EventType);
    c.fire(EventType.LOGIN_SUCCESS, { account: A });
    await expect(acquireSpAccessToken([sp + '/.default'])).rejects.toThrow();
    expect(c.pca.acquireTokenSilent).not.toHaveBeenCalled();
  });

  it('validates soft-refresh result account before returning and caching', async () => {
    const c = client(); const auth = hook(c);
    c.pca.acquireTokenSilent.mockResolvedValueOnce(reply(A, 'near', new Date(Date.now() + 60_000)))
      .mockResolvedValueOnce(reply(B, 'wrong-refresh'));
    expect(await auth.acquireToken(sp)).toBeNull();
    expect(c.pca.acquireTokenSilent).toHaveBeenCalledTimes(2);
    expect(sessionStorage.getItem('spToken')).toBeNull();
  });

  it('holds unknown identity and ambiguous initial cache without MSAL acquisition', async () => {
    const ambiguous = client(null); setGlobal(ambiguous);
    await expect(acquireSpAccessToken([sp + '/.default'])).rejects.toThrow();
    expect(ambiguous.pca.setActiveAccount).not.toHaveBeenCalled();
    expect(ambiguous.pca.acquireTokenSilent).not.toHaveBeenCalled();
    const unknown = client({ ...A, tenantId: '' }); setGlobal(unknown);
    await expect(acquireSpAccessToken([sp + '/.default'])).rejects.toThrow();
    expect(unknown.pca.acquireTokenSilent).not.toHaveBeenCalled();
  });

  it('separates changed configured authority even with same account and PCA', async () => {
    const c = client(); const rendered = renderAuth(c);
    c.pca.acquireTokenSilent.mockResolvedValueOnce(reply(A, 'first')).mockResolvedValueOnce(reply(A, 'second'));
    const old = rendered.result.current.acquireToken;
    expect(await old(sp)).toBe('first');
    c.pca.getConfiguration.mockReturnValue({ auth: { clientId: 'synthetic-client', authority: 'https://login.microsoftonline.com/new-authority' } });
    await act(async () => { expect(await old(sp)).toBeNull(); });
    rendered.rerender();
    expect(await rendered.result.current.acquireToken(sp)).toBe('second');
  });

  it('does not accept a late login result after a different interactive request started, but accepts the exact new result', async () => {
    const c = client(B); setGlobal(c); wireMsalRoleInvalidation(c.instance, EventType);
    const rendered = renderAuth(c);
    await act(async () => { await rendered.result.current.signIn({ force: true }); });
    const first = c.pca.loginRedirect.mock.calls[0][0].correlationId;
    expect(first).toEqual(expect.any(String));
    act(() => { c.fire('msal:loginStart' as EventType, { correlationId: first }); });
    rendered.rerender();
    await act(async () => { await rendered.result.current.signIn({ force: true }); });
    const second = c.pca.loginRedirect.mock.calls[1][0].correlationId;
    expect(second).toEqual(expect.any(String));
    expect(second).not.toBe(first);
    act(() => {
      c.fire('msal:loginStart' as EventType, { correlationId: second });
      c.fire(EventType.LOGIN_SUCCESS, { account: A, correlationId: first });
      c.fire(EventType.LOGIN_SUCCESS, { account: A });
    });
    expect(c.pca.getActiveAccount()).toEqual(B);
    expect(c.pca.setActiveAccount).not.toHaveBeenCalled();
    act(() => { c.fire(EventType.LOGIN_SUCCESS, { account: B, correlationId: second }); });
    expect(c.pca.setActiveAccount).toHaveBeenCalledExactlyOnceWith(B);
    act(() => { c.fire(EventType.LOGIN_SUCCESS, { account: A, correlationId: second }); });
    expect(c.pca.getActiveAccount()).toEqual(B);
  });

  it('old PCA events after replacement cannot clear current token or role', async () => {
    const old = client(A); const current = client(B);
    setGlobal(old); wireMsalRoleInvalidation(old.instance, EventType);
    old.pca.acquireTokenSilent.mockResolvedValue(reply(A, 'old-A'));
    await acquireSpAccessToken([sp + '/.default']);
    setGlobal(current); wireMsalRoleInvalidation(current.instance, EventType);
    current.pca.acquireTokenSilent.mockResolvedValue(reply(B, 'fresh-B'));
    expect(await acquireSpAccessToken([sp + '/.default'])).toBe('fresh-B');
    localStorage.setItem('role', 'B-role');
    old.fire('msal:logoutStart' as EventType, { account: A });
    old.fire(EventType.ACCOUNT_REMOVED, A);
    old.fire('msal:activeAccountChanged' as EventType);
    expect(sessionStorage.getItem('spToken')).toBe('fresh-B');
    expect(localStorage.getItem('role')).toBe('B-role');
  });

  it('a callback from rendered A cannot request B until a fresh B render', async () => {
    const c = client(A);
    vi.mocked(useMsalContext).mockReturnValue({ instance: c.instance, accounts: [A, B], inProgress: 'none', authReady: true } as ReturnType<typeof useMsalContext>);
    const rendered = renderHook(() => useAuth());
    const old = rendered.result.current.acquireToken;
    c.pca.acquireTokenSilent.mockResolvedValue(reply(B, 'fresh-B'));
    await act(async () => {
      c.pca.setActiveAccount(B);
      expect(await old(sp)).toBeNull();
    });
    expect(c.pca.acquireTokenSilent).not.toHaveBeenCalled();
    rendered.rerender();
    expect(await rendered.result.current.acquireToken(sp)).toBe('fresh-B');
  });

  it('a callback from rendered A cannot be reused after an observed A→B→A render sequence', async () => {
    const c = client(A);
    vi.mocked(useMsalContext).mockReturnValue({ instance: c.instance, accounts: [A, B], inProgress: 'none', authReady: true } as ReturnType<typeof useMsalContext>);
    const rendered = renderHook(() => useAuth());
    const stale = rendered.result.current.acquireToken;
    c.pca.setActiveAccount(B); rendered.rerender();
    c.pca.setActiveAccount(A); rendered.rerender();
    c.pca.acquireTokenSilent.mockResolvedValue(reply(A, 'fresh-A'));
    expect(await stale(sp)).toBeNull();
    expect(c.pca.acquireTokenSilent).not.toHaveBeenCalled();
    expect(await rendered.result.current.acquireToken(sp)).toBe('fresh-A');
  });

  it('accepts the current correlated SDK completion even if delivered before explicit signIn settles', async () => {
    const c = client(A); setGlobal(c); wireMsalRoleInvalidation(c.instance, EventType);
    const auth = hook(c);
    c.pca.loginRedirect.mockImplementation(async request => {
      c.fire('msal:loginStart' as EventType, { correlationId: request.correlationId });
      c.fire(EventType.LOGIN_SUCCESS, { account: B, correlationId: request.correlationId });
    });
    await act(async () => {
      expect(await auth.signIn({ force: true })).toEqual({ success: true });
    });
    expect(c.pca.getActiveAccount()).toEqual(B);
  });

  it('a stale PCA sign-in flight cannot block the current PCA or report late success', async () => {
    const old = client(A); setGlobal(old); const oldAuth = hook(old);
    const pending = deferred<void>();
    old.pca.loginRedirect.mockReturnValue(pending.promise);
    let stale!: ReturnType<typeof oldAuth.signIn>;
    // Start the old request inside act, without awaiting the intentionally pending SDK.
    act(() => { stale = oldAuth.signIn({ force: true }); });
    const current = client(B);
    act(() => { setGlobal(current); });
    const auth = hook(current);
    let fresh!: ReturnType<typeof auth.signIn>;
    act(() => { fresh = auth.signIn({ force: true }); });
    await act(async () => {
      pending.resolve(undefined);
      expect(await stale).toEqual({ success: false });
      expect(await fresh).toEqual({ success: true });
    });
    expect(current.pca.loginRedirect).toHaveBeenCalledTimes(1);
  });

  it('an old PCA signOut callback cannot invoke SDK logout against new owner', async () => {
    const old = client(A); setGlobal(old); const oldAuth = hook(old);
    const current = client(B);
    act(() => { setGlobal(current); });
    hook(current);
    sessionStorage.setItem('spToken', 'fresh-B');
    await act(async () => { await oldAuth.signOut(); });
    expect(old.pca.logoutRedirect).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('spToken')).toBe('fresh-B');
  });

  it('events do not activate old silent success or remove role for uncorrelated failure', () => {
    const c = client(B); setGlobal(c);
    wireMsalRoleInvalidation(c.instance, EventType);
    localStorage.setItem('role', 'synthetic-B-role');
    c.fire(EventType.ACQUIRE_TOKEN_SUCCESS, { account: A });
    c.fire(EventType.ACQUIRE_TOKEN_FAILURE);
    expect(c.pca.getActiveAccount()).toEqual(B);
    expect(localStorage.getItem('role')).toBe('synthetic-B-role');
  });
});
