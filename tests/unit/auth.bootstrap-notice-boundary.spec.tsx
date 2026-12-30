import { EventType, type EventMessage, type IPublicClientApplication } from '@azure/msal-browser';
import type { AccountInfo } from '@azure/msal-common';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthRequiredNotice, AuthRedirectingNotice } from '@/app/AuthNotices';
import { __resetIdentityState, claimMsalPca, resolveMsalBootstrap, syncMsalContext } from '@/auth/msalIdentity';
import { wireMsalRoleInvalidation } from '@/auth/msalEvents';

const A: AccountInfo = { homeAccountId: 'synthetic-home-a', localAccountId: 'synthetic-local-a', tenantId: 'synthetic-tenant-a', environment: 'login.microsoftonline.com', username: 'a@example.invalid' };
const B: AccountInfo = { ...A, localAccountId: 'synthetic-local-b', tenantId: 'synthetic-tenant-b', username: 'b@example.invalid' };
type Result = { account?: AccountInfo } | null;
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
};
const client = (initial: AccountInfo | null = A, cached = [A, B]) => {
  let active = initial;
  let callback: ((e: EventMessage) => void) | undefined;
  const pca = {
    getActiveAccount: vi.fn(() => active),
    getAllAccounts: vi.fn(() => cached),
    getConfiguration: vi.fn(() => ({ auth: { clientId: 'synthetic-client', authority: 'https://login.microsoftonline.com/synthetic-tenant' } })),
    setActiveAccount: vi.fn((account: AccountInfo | null) => { active = account; }),
    handleRedirectPromise: vi.fn<() => Promise<Result>>(),
    logoutRedirect: vi.fn().mockResolvedValue(undefined),
    addEventCallback: vi.fn((cb: (e: EventMessage) => void) => { callback = cb; return 'synthetic-callback'; }),
  };
  const instance = pca as unknown as IPublicClientApplication;
  vi.stubGlobal('__MSAL_PUBLIC_CLIENT__', instance);
  expect(claimMsalPca(instance)).toBe(true);
  wireMsalRoleInvalidation(instance, EventType);
  const change = (account: AccountInfo) => {
    pca.setActiveAccount(account);
    callback?.({ eventType: 'msal:activeAccountChanged' as EventType, payload: null } as EventMessage);
  };
  return { pca, instance, change };
};

// R3 shared startup function is now the exact implementation called by main.
async function bootstrap(instance: IPublicClientApplication): Promise<AccountInfo | null> {
  return (await resolveMsalBootstrap(instance)).binding?.account ?? null;
}

describe('startup redirect and auth notice render-generation boundary (synthetic)', () => {
  beforeEach(() => { __resetIdentityState(); sessionStorage.clear(); localStorage.clear(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); sessionStorage.clear(); localStorage.clear(); });

  it('rejects delayed startup result A after active-account event changes to B', async () => {
    const c = client(A);
    const pending = deferred<Result>(); c.pca.handleRedirectPromise.mockReturnValue(pending.promise);
    const start = bootstrap(c.instance);
    c.change(B);
    pending.resolve({ account: A });
    expect(await start).toBeNull();
    expect(c.pca.getActiveAccount()).toEqual(B);
    expect(c.pca.setActiveAccount).toHaveBeenCalledTimes(1);
  });

  it('rejects old bootstrap result on a completed observed B→A→B transition', async () => {
    const c = client(B);
    const pending = deferred<Result>(); c.pca.handleRedirectPromise.mockReturnValue(pending.promise);
    const start = bootstrap(c.instance);
    c.change(A); c.change(B);
    pending.resolve({ account: A });
    expect(await start).toBeNull();
    expect(c.pca.getActiveAccount()).toEqual(B);
    expect(c.pca.setActiveAccount).toHaveBeenCalledTimes(2);
  });

  it('does not mark stale null startup response as current-account readiness', async () => {
    const c = client(A);
    const pending = deferred<Result>(); c.pca.handleRedirectPromise.mockReturnValue(pending.promise);
    const start = bootstrap(c.instance);
    c.change(B);
    pending.resolve(null);
    expect(await start).toBeNull();
    expect(c.pca.getActiveAccount()).toEqual(B);
  });

  it('checks the current actual account even if the active-account notification has not been delivered', async () => {
    const c = client(A);
    const pending = deferred<Result>(); c.pca.handleRedirectPromise.mockReturnValue(pending.promise);
    const start = bootstrap(c.instance);
    c.pca.setActiveAccount(B); // SDK cache changed, event delivery pending
    pending.resolve({ account: A });
    expect(await start).toBeNull();
    expect(c.pca.getActiveAccount()).toEqual(B);
    expect(c.pca.setActiveAccount).toHaveBeenCalledTimes(1);
  });

  it('accepts first verified explicit startup result at unchanged generation', async () => {
    const c = client(null);
    c.pca.handleRedirectPromise.mockResolvedValue({ account: A });
    expect(await bootstrap(c.instance)).toEqual(A);
    expect(c.pca.setActiveAccount).toHaveBeenCalledExactlyOnceWith(A);
  });

  it('accepts explicit startup account selection B at unchanged A start generation', async () => {
    const c = client(A);
    const pending = deferred<Result>(); c.pca.handleRedirectPromise.mockReturnValue(pending.promise);
    const start = bootstrap(c.instance);
    pending.resolve({ account: B });
    expect(await start).toEqual(B);
    expect(c.pca.setActiveAccount).toHaveBeenCalledExactlyOnceWith(B);
  });

  it('restores sole cached account for legitimate null initial result', async () => {
    const c = client(null, [A]); c.pca.handleRedirectPromise.mockResolvedValue(null);
    expect(await bootstrap(c.instance)).toEqual(A);
    expect(c.pca.setActiveAccount).toHaveBeenCalledExactlyOnceWith(A);
  });

  it('reserves one startup invocation before await, and does not retrigger SDK or accept a second callback', async () => {
    const c = client(null);
    const pending = deferred<Result>(); c.pca.handleRedirectPromise.mockReturnValue(pending.promise);
    const first = bootstrap(c.instance);
    expect(await bootstrap(c.instance)).toBeNull();
    expect(c.pca.handleRedirectPromise).toHaveBeenCalledTimes(1);
    pending.resolve({ account: A });
    expect(await first).toEqual(A);
    expect(await bootstrap(c.instance)).toBeNull();
    expect(c.pca.handleRedirectPromise).toHaveBeenCalledTimes(1);
  });

  it('does not restore cached account from a malformed non-null redirect result', async () => {
    const c = client(null, [A]); c.pca.handleRedirectPromise.mockResolvedValue({});
    expect(await bootstrap(c.instance)).toBeNull();
    expect(c.pca.setActiveAccount).not.toHaveBeenCalled();
  });

  it.each([AuthRequiredNotice, AuthRedirectingNotice])('old rendered notice cannot clear or logout after same-PCA account change', async Notice => {
    const c = client(A); syncMsalContext(c.instance, c.instance);
    render(<Notice pendingPath="/schedules/week" fallbackPath="/" msalInstance={c.instance} />);
    act(() => c.change(B));
    sessionStorage.setItem('msal.synthetic-cache', 'B-cache');
    sessionStorage.setItem('spToken', 'B-placeholder-token');
    localStorage.setItem('role', 'B-placeholder-role');
    const oldButton = screen.getByRole('button', { name: 'キャッシュクリアして再ログイン' });
    expect(oldButton).toBeDisabled();
    fireEvent.click(oldButton);
    expect(c.pca.logoutRedirect).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('msal.synthetic-cache')).toBe('B-cache');
    expect(sessionStorage.getItem('spToken')).toBe('B-placeholder-token');
    expect(localStorage.getItem('role')).toBe('B-placeholder-role');
  });

  it('rejects stale click even before event delivery/rerender disables the old notice', async () => {
    const c = client(A); syncMsalContext(c.instance, c.instance);
    const onSignIn = vi.fn().mockResolvedValue({ success: true });
    render(<AuthRequiredNotice pendingPath="/schedules/week" fallbackPath="/" msalInstance={c.instance} onSignIn={onSignIn} />);
    c.pca.setActiveAccount(B); // no published generation event yet
    sessionStorage.setItem('msal.synthetic-cache', 'B-cache');
    sessionStorage.setItem('spToken', 'B-placeholder-token');
    localStorage.setItem('role', 'B-placeholder-role');
    const oldButton = screen.getByRole('button', { name: 'キャッシュクリアして再ログイン' });
    expect(oldButton).toBeEnabled();
    fireEvent.click(oldButton);
    fireEvent.click(screen.getByRole('button', { name: '強制再ログイン' }));
    expect(c.pca.logoutRedirect).not.toHaveBeenCalled();
    expect(onSignIn).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('msal.synthetic-cache')).toBe('B-cache');
    expect(sessionStorage.getItem('spToken')).toBe('B-placeholder-token');
    expect(localStorage.getItem('role')).toBe('B-placeholder-role');
  });

  it('old notice cannot clear after a completed A→B→A change; legitimate fresh notice can', async () => {
    const c = client(A); syncMsalContext(c.instance, c.instance);
    const old = render(<AuthRequiredNotice pendingPath="/schedules/week" fallbackPath="/" msalInstance={c.instance} />);
    act(() => { c.change(B); c.change(A); });
    sessionStorage.setItem('msal.synthetic-cache', 'fresh-A-cache');
    const oldButton = screen.getByRole('button', { name: 'キャッシュクリアして再ログイン' });
    expect(oldButton).toBeDisabled();
    fireEvent.click(oldButton);
    expect(c.pca.logoutRedirect).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('msal.synthetic-cache')).toBe('fresh-A-cache');
    old.unmount();
    render(<AuthRequiredNotice pendingPath="/schedules/week" fallbackPath="/" msalInstance={c.instance} />);
    fireEvent.click(screen.getByRole('button', { name: 'キャッシュクリアして再ログイン' }));
    await waitFor(() => expect(c.pca.logoutRedirect).toHaveBeenCalledTimes(1));
    expect(sessionStorage.getItem('msal.synthetic-cache')).toBeNull();
  });

  it('current signed-out owner can legitimately use clear-cache recovery', async () => {
    const c = client(null, []); syncMsalContext(c.instance, c.instance);
    sessionStorage.setItem('msal.synthetic-cache', 'old-cache');
    render(<AuthRequiredNotice pendingPath="/schedules/week" fallbackPath="/" msalInstance={c.instance} />);
    fireEvent.click(screen.getByRole('button', { name: 'キャッシュクリアして再ログイン' }));
    await waitFor(() => expect(c.pca.logoutRedirect).toHaveBeenCalledTimes(1));
    expect(sessionStorage.getItem('msal.synthetic-cache')).toBeNull();
  });
});
