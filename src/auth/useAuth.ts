import type { IPublicClientApplication } from '@azure/msal-browser';

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { isDebugFlag } from '../lib/debugFlag';
import { auditLog } from '../lib/debugLogger';
import { getAppConfig, isE2eMsalMockEnabled, shouldSkipLogin } from '../lib/env';
import { clearRuntimeListReady } from '../lib/listReadyRuntime';
import { createE2EMsalAccount, persistMsalToken } from '../lib/msal';
import { reportSpHealthEvent } from '@/features/sp/health/spHealthSignalStore';
import { InteractionStatus } from './interactionStatus';
import { GRAPH_RESOURCE, GRAPH_SCOPES, LOGIN_SCOPES, SP_RESOURCE } from './msalConfig';
import { useMsalContext } from './MsalProvider';
import { accountKey, isMsalOwner, peekMsalIdentity, syncMsalContext, subscribeMsalIdentity, getMsalIdentityRevision, captureMsalIdentity, isCurrentMsalIdentity,
  tokenIdentityKey, verifiedMsalResult, clearLegacyAuthState, beginMsalLogout, prepareMsalLogin, isCurrentMsalLogin, __resetIdentityState } from './msalIdentity';

// Simple global metrics object (not exposed on window unless debug)
const tokenMetrics = {
  acquireCount: 0,
  refreshCount: 0,
  lastRefreshEpoch: 0,
};

type SignInOptions = { force?: boolean };
type SignInResult = { success: boolean };

// ③ Cooldown + Singleflight guards to prevent rapid-fire popup loops
// Prevent concurrent/duplicate interactive logins that can open multiple MSAL prompts
type SignInFlight = { instance: IPublicClientApplication; correlationId: string; promise: Promise<SignInResult> };
let signInInFlight: SignInFlight | null = null;
let lastSignInAttemptTimes = new WeakMap<IPublicClientApplication, number>();
const SIGN_IN_COOLDOWN_MS = 30000; // 30 seconds between attempts

// Stable references for skipLogin mode (avoids new function refs each render → infinite loop)
const NOOP_SIGN_IN = () => Promise.resolve({ success: false } as SignInResult);
const NOOP_SIGN_OUT = () => Promise.resolve();
const NOOP_ACQUIRE_TOKEN = () => Promise.resolve(null as string | null);

const authConfig = getAppConfig();
const debugEnabled = isDebugFlag(authConfig.VITE_AUDIT_DEBUG);
function debugLog(...args: unknown[]) {
  auditLog.debug('auth', '[auth]', ...args);
}

type BasicAccountInfo = {
  username?: string;
  homeAccountId?: string;
  /** 表示名（MSAL AccountInfo.name に対応） */
  name?: string;
};

let totalRequestsInWindow = 0;
let lastWindowEpoch = 0;
const RATE_LIMIT_WINDOW_MS = 1000;
const MAX_REQUESTS_PER_WINDOW = 50;

// ══════════════════════════════════════════════════════════════════════════
// 🔒 Singleflight + TTL Token Cache (The Third Loop Breaker)
// ══════════════════════════════════════════════════════════════════════════
// spFetch calls acquireToken on EVERY HTTP request. During bootstrap,
// 50+ concurrent SP requests all call acquireToken simultaneously.
// Without caching, each call hits MSAL acquireTokenSilent → rate limit → cascade failure.
//
// Solution: Cache the token for TOKEN_CACHE_TTL_MS and share in-flight Promises.
const TOKEN_CACHE_TTL_MS = 4 * 60 * 1000; // 4 minutes (tokens typically valid for 60-90 min)
const cachedTokens = new Map<string, { token: string; expiresAt: number }>();
const inFlight = new Map<string, Promise<string | null>>();

/** Reset all token cache state — for tests only. */
export function __resetTokenCache() {
  cachedTokens.clear();
  inFlight.clear();
  __resetIdentityState();
  signInInFlight = null;
  lastSignInAttemptTimes = new WeakMap();
  totalRequestsInWindow = 0;
  lastWindowEpoch = 0;
}

export const useAuth = () => {
  // ── Determine mode ONCE (these are stable across renders) ──
  const isE2eMock = isE2eMsalMockEnabled();
  const skipLogin = shouldSkipLogin();

  // StrictMode guard: prevent React 18 dev mode double-execution of signIn
  const signInAttemptedRef = useRef<string | null>(null);

  // ── Always call useMsalContext (hooks must be unconditional) ──
  // When in mock/skip mode, the context values won't be used but hooks must be called.
  const { instance, accounts, inProgress, authReady } = useMsalContext();

  // ══════════════════════════════════════════════════════════════════════════
  // Stable Identity Bridge for MSAL Context (The Loop Breaker)
  // ══════════════════════════════════════════════════════════════════════════
  
  // Use a ref to hold the volatile MSAL context values so our functions (acquireToken, etc)
  // can access the LATEST state without needing to change their OWN identity.
  // This breaks the lethal loop: fetch -> msal updates -> component re-renders -> fetch...
  const msalStateRef = useRef({ instance, accounts, inProgress, authReady });
  msalStateRef.current = { instance, accounts, inProgress, authReady };
  const committedInstance = useRef(instance);
  const modeRef = useRef({ isE2eMock, skipLogin });
  modeRef.current = { isE2eMock, skipLogin };

  // Use a read-only snapshot in render; shared owner/events invalidate it.
  // Old callbacks retain their original principal and generation.
  useSyncExternalStore(subscribeMsalIdentity, getMsalIdentityRevision, getMsalIdentityRevision);
  const renderSnapshot = isE2eMock || skipLogin ? null : peekMsalIdentity(instance);
  const renderBinding = renderSnapshot ? tokenIdentityKey(renderSnapshot, '', []) : null;
  const bindingRef = useRef({ key: renderBinding, snapshot: renderSnapshot });
  if (bindingRef.current.key !== renderBinding) bindingRef.current = { key: renderBinding, snapshot: renderSnapshot };
  const boundSnapshot = bindingRef.current.snapshot;
  const stableAccountRef = useRef<BasicAccountInfo | null>(null);
  const activeDisplayAccount = instance.getActiveAccount();
  const rawAccount = renderSnapshot && accountKey(activeDisplayAccount) === renderSnapshot.subject ? activeDisplayAccount as BasicAccountInfo : null;
  if (accountKey(rawAccount) !== accountKey(stableAccountRef.current)) stableAccountRef.current = rawAccount;
  const resolvedAccount = stableAccountRef.current;

  const signInSessionKey = useMemo(
    () => typeof window === 'undefined' ? null : `__msal_signin_attempted__${window.location.origin}`,
    [],
  );

  // --- Effects (always called, guarded internally) ---

  useEffect(() => {
    if (isE2eMock || skipLogin || !isMsalOwner(instance)) return;
    if (!signInSessionKey) return;
    if (authReady || accounts.length > 0) {
      window.sessionStorage.removeItem(signInSessionKey);
    }
  }, [accounts.length, authReady, signInSessionKey, isE2eMock, skipLogin, instance, renderBinding]);

  useEffect(() => {
    if (isE2eMock || skipLogin) return;
    syncMsalContext(instance, committedInstance.current);
    committedInstance.current = instance;
  });

  // --- Shared callbacks (always called) ---

  const getListReadyState = useCallback((): boolean | null => {
    if (typeof window === 'undefined') return null;
    const stored = window.sessionStorage.getItem('__listReady');
    if (stored === 'true') return true;
    if (stored === 'false') return false;
    return null;
  }, []);

  const setListReadyState = useCallback((value: boolean | null) => {
    if (typeof window === 'undefined') return;
    if (value === null) {
      window.sessionStorage.removeItem('__listReady');
    } else {
      window.sessionStorage.setItem('__listReady', String(value));
    }
  }, []);

  // --- E2E Mock acquireToken ---

  const e2eMockAcquireToken = useCallback(async (resource: string = SP_RESOURCE): Promise<string> => {
    const scopeBase = resource.replace(/\/+$/, '');
    const token = `mock-token:${scopeBase}/.default`;
    persistMsalToken(token);
    return token;
  }, []);

  // --- Real acquireToken ---

  const normalizeResource = useCallback((resource: string): string | null => {
    try {
      const url = new URL(resource);
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
      return url.toString().replace(/\/+$/, '');
    } catch { return null; }
  }, []);
  const ensureResource = useCallback(
    (resource?: string): string | null => normalizeResource(resource ?? SP_RESOURCE),
    [normalizeResource],
  );
  const loginScopes = useMemo(() => [...LOGIN_SCOPES], []);

  const realAcquireToken = useCallback(async (resource?: string): Promise<string | null> => {
    const targetResource = ensureResource(resource);
    if (!targetResource) return null;

    const current = { ...msalStateRef.current, loginScopes, authConfig };
    const snapshot = boundSnapshot;
    if (modeRef.current.isE2eMock || modeRef.current.skipLogin
      || (snapshot && (current.instance !== snapshot.instance || !isCurrentMsalIdentity(snapshot)))) return null;
    if (!snapshot) {
      if (peekMsalIdentity(current.instance) || !isMsalOwner(current.instance)) return null;
      auditLog.debug('auth', '[auth-skip] acquireToken skipped: no verified active account');
      reportSpHealthEvent({
        severity: 'watch', reasonCode: 'sp_auth_failed',
        message: 'No active account found. SharePoint IO will be skipped until login.',
        source: 'realtime', occurredAt: new Date().toISOString(),
      });
      return null;
    }
    const scopes = targetResource === GRAPH_RESOURCE ? [...GRAPH_SCOPES] : [`${targetResource}/.default`];
    const key = tokenIdentityKey(snapshot, targetResource, scopes);
    const stillCurrent = () => !modeRef.current.isE2eMock && !modeRef.current.skipLogin
      && msalStateRef.current.instance === snapshot.instance && isCurrentMsalIdentity(snapshot);
    for (const [cacheKey, entry] of cachedTokens) if (Date.now() >= entry.expiresAt) cachedTokens.delete(cacheKey);
    const cached = cachedTokens.get(key);
    if (cached && stillCurrent()) return cached.token;
    const existing = inFlight.get(key);
    if (existing) {
      const token = await existing;
      return stillCurrent() ? token : null;
    }

    // 🛑 3. Synchronous Loop Guard (The Kill Switch)
    const now = Date.now();
    if (now - lastWindowEpoch > RATE_LIMIT_WINDOW_MS) {
      lastWindowEpoch = now;
      totalRequestsInWindow = 0;
    }
    totalRequestsInWindow += 1;

    // 🔍 Debug logging — gated by VITE_AUDIT_DEBUG via auditLog.debug
    auditLog.debug('auth', '[auth-debug] acquireToken MSAL call', {
      callNumber: totalRequestsInWindow,
      resource: targetResource.slice(-30),
      inProgress: msalStateRef.current.inProgress,
      hasAccount: true,
    });

    if (totalRequestsInWindow > MAX_REQUESTS_PER_WINDOW) {
      console.warn('[auth] Rate limit exceeded! Throttling token acquisition to break infinite loop.');
      return null;
    }

    // しきい値（秒）。既定 5 分。
    const thresholdSec = Number(current.authConfig.VITE_MSAL_TOKEN_REFRESH_MIN || '300') || 300;
    const activeAccount = snapshot.account;

    // 🔒 Wrap in singleflight
    const doAcquire = async (): Promise<string | null> => {
    try {
      // 1回目: 通常のサイレント取得
      const first = await current.instance.acquireTokenSilent({
        scopes,
        account: activeAccount,
        forceRefresh: false,
      });
      if (!stillCurrent() || !verifiedMsalResult(snapshot, first)) {
        if (stillCurrent()) clearLegacyAuthState(snapshot.instance);
        return null;
      }
      tokenMetrics.acquireCount += 1;

      const nowSec = Math.floor(Date.now() / 1000);
      const firstResult = first as { expiresOn?: Date | null };
      const expSec = firstResult.expiresOn
        ? Math.floor(firstResult.expiresOn.getTime() / 1000)
        : 0;
      const secondsLeft = expSec ? expSec - nowSec : 0;

      // 有効期限が近い場合だけ 2回目: 強制リフレッシュ
      if (secondsLeft > 0 && secondsLeft < thresholdSec) {
        debugLog('soft refresh triggered', { secondsLeft, thresholdSec });
        const refreshed = await current.instance.acquireTokenSilent({
          scopes,
          account: activeAccount,
          forceRefresh: true,
        });
        if (!stillCurrent() || !verifiedMsalResult(snapshot, refreshed)) {
          if (stillCurrent()) clearLegacyAuthState(snapshot.instance);
          return null;
        }
        tokenMetrics.acquireCount += 1;
        tokenMetrics.refreshCount += 1;
        tokenMetrics.lastRefreshEpoch = nowSec;

        if (debugEnabled) {
          (globalThis as { __TOKEN_METRICS__?: typeof tokenMetrics }).__TOKEN_METRICS__ =
            tokenMetrics;
          debugLog('token metrics', tokenMetrics);
        }

        sessionStorage.setItem('spToken', refreshed.accessToken);
        cachedTokens.set(key, { token: refreshed.accessToken, expiresAt: Math.min(Date.now() + TOKEN_CACHE_TTL_MS, refreshed.expiresOn?.getTime() ?? Infinity) });
        return refreshed.accessToken;
      }

      if (debugEnabled) {
        (globalThis as { __TOKEN_METRICS__?: typeof tokenMetrics }).__TOKEN_METRICS__ =
          tokenMetrics;
        debugLog('token metrics', tokenMetrics);
      }

      sessionStorage.setItem('spToken', first.accessToken);
      // 🔒 Cache the token
      cachedTokens.set(key, { token: first.accessToken, expiresAt: Math.min(Date.now() + TOKEN_CACHE_TTL_MS, first.expiresOn?.getTime() ?? Infinity) });
      return first.accessToken;
    } catch (error: unknown) {
      // Old errors must not mutate the new principal's state or issue prompts.
      if (!stillCurrent()) return null;
      // MSAL エラーの詳細な処理
      const msalError = error as { name?: string; errorCode?: string; message?: string };
      debugLog('acquireTokenSilent failed', {
        errorName: msalError?.name,
        errorCode: msalError?.errorCode,
        message: msalError?.message || 'Unknown error'
      });

      clearLegacyAuthState(snapshot.instance);
      cachedTokens.delete(key);

      console.warn('[auth] acquireTokenSilent failed', error);

      const errorCode = msalError?.errorCode?.toLowerCase() ?? '';
      const errorName = msalError?.name?.toLowerCase() ?? '';
      const interactionRequired =
        errorCode === 'interaction_required' ||
        errorCode === 'consent_required' ||
        errorCode === 'login_required' ||
        errorCode === 'refresh_token_expired' ||
        errorCode === 'monitor_window_timeout' ||
        errorName === 'interactionrequiredautherror';
      if (interactionRequired) {
        debugLog('acquireTokenSilent requires interaction; suppressing auto-redirect and emitting event');
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('msal-interaction-required'));
        }
      } else {
        debugLog('acquireTokenSilent failed without interaction-required error');
      }
      return null;
    }
    }; // end doAcquire

    // 🔒 Execute with singleflight
    const flight = doAcquire().finally(() => {
      if (inFlight.get(key) === flight) inFlight.delete(key);
    });
    inFlight.set(key, flight);
    const token = await flight;
    return stillCurrent() ? token : null;
  // boundSnapshot changes only on principal/PCA/config/generation.
  }, [ensureResource, loginScopes, boundSnapshot]);

  // Interactive controls also belong to the committed render, not a later PCA.
  const matchesRenderedSession = useCallback(() => {
    if (modeRef.current.isE2eMock || modeRef.current.skipLogin ||
        msalStateRef.current.instance !== instance || !isMsalOwner(instance)) return false;
    return boundSnapshot ? isCurrentMsalIdentity(boundSnapshot) : !captureMsalIdentity(instance);
  }, [instance, boundSnapshot]);

  const signIn = useCallback(async (options?: SignInOptions): Promise<SignInResult> => {
    if (!matchesRenderedSession()) return { success: false };
    const current = msalStateRef.current;
    const isForce = options?.force === true;
    const pending = signInInFlight;
    const sameFlight = pending && pending.instance === instance && isCurrentMsalLogin(instance, pending.correlationId);

    if (signInSessionKey) {
      if (isForce) window.sessionStorage.removeItem(signInSessionKey);
      else if (window.sessionStorage.getItem(signInSessionKey) === 'true') {
        debugLog('login skipped (session guard)');
        return { success: false };
      }
      window.sessionStorage.setItem(signInSessionKey, 'true');
    }

    const canInteract = current.inProgress === InteractionStatus.None || current.inProgress === 'none';
    if (!canInteract) return sameFlight ? pending.promise : { success: false };
    if (sameFlight) return pending.promise;
    if (!isForce && signInAttemptedRef.current && isCurrentMsalLogin(instance, signInAttemptedRef.current)) {
      return { success: false };
    }
    const now = Date.now();
    const elapsed = now - (lastSignInAttemptTimes.get(instance) ?? 0);
    if (!isForce && elapsed < SIGN_IN_COOLDOWN_MS) return { success: false };
    lastSignInAttemptTimes.set(instance, isForce ? 0 : now);

    let correlationId: string;
    try {
      correlationId = prepareMsalLogin(instance);
    } catch {
      if (signInSessionKey && isMsalOwner(instance)) window.sessionStorage.removeItem(signInSessionKey);
      return { success: false };
    }
    signInAttemptedRef.current = correlationId;
    const flight: SignInFlight = { instance, correlationId, promise: Promise.resolve({ success: false }) };
    signInInFlight = flight;
    flight.promise = (async () => {
      try {
        await instance.loginRedirect({ scopes: loginScopes, prompt: 'select_account', correlationId });
        return { success: isCurrentMsalLogin(instance, correlationId) };
      } catch (error: unknown) {
        if (isCurrentMsalLogin(instance, correlationId)) {
          const msalError = error as { name?: string; errorCode?: string };
          debugLog('loginRedirect failed', { name: msalError?.name, code: msalError?.errorCode });
          if (signInSessionKey) window.sessionStorage.removeItem(signInSessionKey);
        }
        return { success: false };
      } finally {
        if (signInInFlight === flight) signInInFlight = null;
        if (signInAttemptedRef.current === correlationId) signInAttemptedRef.current = null;
      }
    })();
    return flight.promise;
  }, [loginScopes, signInSessionKey, instance, matchesRenderedSession]);

  const signOut = useCallback(() => {
    if (!matchesRenderedSession()) return Promise.resolve();
    beginMsalLogout(instance);
    if (typeof window !== 'undefined') window.sessionStorage.removeItem('__listReady');
    clearRuntimeListReady('schedules');
    return instance.logoutRedirect();
  }, [instance, matchesRenderedSession]);

  // ══════════════════════════════════════════════════════════════════════════
  // Return based on mode — all hooks have already been called above
  // ══════════════════════════════════════════════════════════════════════════

  const e2eResult = useMemo(() => {
    if (!isE2eMock) return undefined;
    const account = createE2EMsalAccount();
    return {
      isAuthenticated: true,
      account,
      signIn: NOOP_SIGN_IN,
      signOut: NOOP_SIGN_OUT,
      acquireToken: e2eMockAcquireToken,
      loading: false,
      shouldSkipLogin: true,
      getListReadyState,
      setListReadyState,
      tokenReady: true,
      isAuthReady: true,
    };
  }, [isE2eMock, e2eMockAcquireToken, getListReadyState, setListReadyState]);

  const skipLoginResult = useMemo(() => {
    if (!skipLogin) return undefined;
    return {
      isAuthenticated: true,
      account: null as BasicAccountInfo | null,
      signIn: NOOP_SIGN_IN,
      signOut: NOOP_SIGN_OUT,
      acquireToken: NOOP_ACQUIRE_TOKEN,
      loading: false,
      shouldSkipLogin: true,
      getListReadyState,
      setListReadyState,
      tokenReady: true,
      isAuthReady: true,
    };
  }, [skipLogin, getListReadyState, setListReadyState]);

  // 🔒 Use stable primitives for memoization (NOT object references)
  const isAuthenticated = !!resolvedAccount;
  const isInProgressNone = inProgress === InteractionStatus.None || inProgress === 'none';
  const tokenReady = isAuthenticated && isInProgressNone;
  const accountId = accountKey(resolvedAccount);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const all = instance.getAllAccounts();
    const active = instance.getActiveAccount();
    const shouldExpose = authConfig.isDev || isE2eMock;
    if (shouldExpose) {
      (window as Window & {
        __AUTH_STATE__?: {
          isAuthenticated: boolean;
          tokenReady: boolean;
          accounts: number;
          allAccounts: number;
          active: boolean;
          inProgress: string;
        };
      }).__AUTH_STATE__ = {
        isAuthenticated,
        tokenReady,
        accounts: accounts.length,
        allAccounts: all.length,
        active: Boolean(active),
        inProgress: String(inProgress),
      };
      return;
    }
    delete (window as Window & { __AUTH_STATE__?: unknown }).__AUTH_STATE__;
  }, [instance, accounts.length, inProgress, isAuthenticated, tokenReady, isE2eMock]);

  const authFunctions = useMemo(() => ({
    signIn,
    signOut,
    acquireToken: realAcquireToken,
  }), [signIn, signOut, realAcquireToken]);

  const realResult = useMemo(() => ({
    isAuthenticated,
    account: resolvedAccount,
    tokenReady,
    isAuthReady: tokenReady, // 🚀 Standardized Auth Readiness flag
    getListReadyState,
    setListReadyState,
    ...authFunctions,
    loading: !isInProgressNone,
    shouldSkipLogin: false,
  }), [
    isAuthenticated,
    accountId,  // 🔒 primitive string, NOT object reference — prevents re-render loops
    tokenReady,
    getListReadyState,
    setListReadyState,
    authFunctions,
    isInProgressNone,
  ]);

  if (isE2eMock) return e2eResult!;
  if (skipLogin) return skipLoginResult!;
  return realResult;
};

// IDE 補完用に公開フック型を輸出
export type UseAuth = ReturnType<typeof useAuth>;
