import { buildMsalScopes } from '@/auth/scopes';
import type { PublicClientApplication } from '@azure/msal-browser';
import type { AccountInfo } from '@azure/msal-common';
import { restoreMsalAccount, captureMsalIdentity, tokenIdentityKey, isCurrentMsalIdentity, verifiedMsalResult, clearLegacyAuthState, prepareMsalLogin, claimMsalPca } from '@/auth/msalIdentity';

import { getRuntimeEnv } from '@/env';
import { getAppConfig, getSharePointResource, isE2eMsalMockEnabled, readEnv, shouldSkipLogin } from '@/lib/env';

const { isDev } = getAppConfig();

type GlobalCarrier = typeof globalThis & { __MSAL_PUBLIC_CLIENT__?: PublicClientApplication };

export const createE2EMsalAccount = (): AccountInfo => ({
  homeAccountId: 'e2e-home-account',
  localAccountId: 'e2e-local-account',
  environment: 'e2e-mock',
  tenantId: 'e2e-tenant',
  username: 'e2e.user@example.com',
  name: 'E2E Mock User',
});

export const persistMsalToken = (token: string): void => {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem('spToken', token);
  } catch {
    /* ignore storage errors in sandboxed environments */
  }
};

const parseScopes = (raw: string): string[] =>
  raw
    .split(/[\s,]+/)
    .map((scope) => scope.trim())
    .filter(Boolean);

export const getSharePointScopes = (): string[] => {
  const configured = buildMsalScopes();
  if (configured.length > 0) {
    return configured;
  }
  const resource = getSharePointResource().trim().replace(/\/?$/, '');
  return resource ? [`${resource}/.default`] : [];
};

const ensureScopes = (scopes?: string[]): string[] => {
  const explicit = Array.isArray(scopes) && scopes.length ? scopes : parseScopes(readEnv('VITE_MSAL_SCOPES', '').trim());
  const resolved = explicit.length ? explicit : getSharePointScopes();
  if (!resolved.length) {
    throw new Error('SharePoint scopes are not configured. Set VITE_MSAL_SCOPES or VITE_SP_RESOURCE.');
  }
  return resolved;
};

const getPca = (): PublicClientApplication => {
  if (typeof window === 'undefined') {
    throw new Error('MSAL client is only available in the browser runtime.');
  }
  const instance = (globalThis as GlobalCarrier).__MSAL_PUBLIC_CLIENT__;
  if (!instance) {
    throw new Error('[msal] PublicClientApplication is not initialized. Ensure <MsalProvider> completed setup.');
  }
  return instance;
};


export const ensureMsalSignedIn = async (scopes?: string[]): Promise<AccountInfo> => {
  // 🔥 CRITICAL FIX: Always read runtime env to respect env.runtime.json override
  const runtimeEnv = getRuntimeEnv() as Record<string, string>;
  if (isE2eMsalMockEnabled(runtimeEnv) || shouldSkipLogin(runtimeEnv)) {
    if (isDev) {
      console.info('[msal] using E2E/dummy account');
    }
    return createE2EMsalAccount();
  }
  const instance = getPca();
  if (!claimMsalPca(instance)) throw new Error('[msal] PCA ownership unavailable');
  const resolvedScopes = ensureScopes(scopes);
  const cached = restoreMsalAccount(instance);
  if (cached) return cached;

  // Use redirect instead of popup (COOP-friendly)
  const correlationId = prepareMsalLogin(instance);
  await instance.loginRedirect({ scopes: resolvedScopes, prompt: 'select_account', correlationId });
  // Note: Does not return; page redirects to AAD
  throw new Error('[msal] loginRedirect initiated');
};

const spFlights = new Map<string, Promise<string>>();

export const acquireSpAccessToken = async (scopes?: string[]): Promise<string> => {
  // 🔥 CRITICAL FIX: Always read runtime env to respect env.runtime.json override
  const runtimeEnv = getRuntimeEnv() as Record<string, string>;
  if (isE2eMsalMockEnabled(runtimeEnv) || shouldSkipLogin(runtimeEnv)) {
    // モックモード: トークン取得をスキップしてエラーを投げる（SharePointに偽トークンを送らない）
    const errorMsg = '[msal] SkipLogin/E2E mode: acquireSpAccessToken disabled. Real SharePoint access requires VITE_SKIP_LOGIN=0';
    if (isDev) {
      console.error(errorMsg);
    }
    throw new Error(errorMsg);
  }

  const instance = getPca();
  if (!claimMsalPca(instance)) throw new Error('[msal] PCA ownership unavailable');
  const resolvedScopes = ensureScopes(scopes);
  const snapshot = captureMsalIdentity(instance);
  if (!snapshot) throw new Error('[msal] no verified signed-in account');
  const key = tokenIdentityKey(snapshot, 'bootstrap-scopes', resolvedScopes);
  const stillCurrent = () => {
    const currentEnv = getRuntimeEnv() as Record<string, string>;
    return !isE2eMsalMockEnabled(currentEnv) && !shouldSkipLogin(currentEnv)
      && getPca() === instance && isCurrentMsalIdentity(snapshot);
  };
  let flight = spFlights.get(key);
  if (!flight) {
    const created = (async () => {
      try {
        const result = await instance.acquireTokenSilent({ account: snapshot.account, scopes: resolvedScopes });
        if (!stillCurrent() || !verifiedMsalResult(snapshot, result)) {
          if (stillCurrent()) clearLegacyAuthState(instance);
          throw new Error('[msal] token subject or session changed');
        }
        persistMsalToken(result.accessToken);
        return result.accessToken;
      } catch (error: unknown) {
        if (!stillCurrent()) throw new Error('[msal] token session changed');
        clearLegacyAuthState(instance);
        const code = (error as { errorCode?: string })?.errorCode;
        if (code === 'interaction_required' || code === 'consent_required' || code === 'login_required') {
          throw Object.assign(new Error('[msal] interaction required for token acquisition'), { errorCode: code });
        }
        throw error;
      }
    })().finally(() => {
      if (spFlights.get(key) === created) spFlights.delete(key);
    });
    spFlights.set(key, created);
    flight = created;
  }
  const token = await flight;
  if (!stillCurrent()) throw new Error('[msal] token session changed');
  return token;
};

export const getMsalInstance = (): PublicClientApplication => getPca();
