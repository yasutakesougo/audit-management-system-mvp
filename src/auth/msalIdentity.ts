import type { IPublicClientApplication } from '@azure/msal-browser';
import type { AccountInfo } from '@azure/msal-common';

// SDK account identity, never a username or legacy stored bearer value.
type Identity = readonly [string, string, string, string];
type Config = readonly [string, string];
type State = {
  serial: number;
  generation: number;
  current: string | null;
  initialized: boolean;
  seenAccount: boolean;
  blocked: boolean;
  login: { generation: number; correlationId: string } | null;
  completedLogin: { generation: number; correlationId: string } | null;
  bootstrapAvailable: boolean;
};
let nextSerial = 0;
let states = new WeakMap<IPublicClientApplication, State>();
let owner: IPublicClientApplication | null = null;
let revision = 0;
const listeners = new Set<() => void>();
const publish = () => { revision++; listeners.forEach(listener => listener()); };
export const subscribeMsalIdentity = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const getMsalIdentityRevision = () => revision;

const nonempty = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.trim() === value;

export function accountKey(account: unknown): string | null {
  if (!account || typeof account !== 'object') return null;
  const { homeAccountId, localAccountId, tenantId, environment } = account as Partial<AccountInfo>;
  if (!nonempty(homeAccountId) || !nonempty(localAccountId) || !nonempty(tenantId) || !nonempty(environment)) return null;
  const identity: Identity = [homeAccountId, localAccountId, tenantId, environment];
  return JSON.stringify(identity);
}

function configKey(instance: IPublicClientApplication): string | null {
  const pca = instance as IPublicClientApplication & { getConfiguration?: () => { auth?: { clientId?: unknown; authority?: unknown } } };
  try {
    const auth = pca.getConfiguration?.().auth;
    if (!nonempty(auth?.clientId) || !nonempty(auth?.authority)) return null;
    return JSON.stringify([auth.clientId, auth.authority] satisfies Config);
  } catch { return null; }
}

const stateOf = (instance: IPublicClientApplication): State => {
  let state = states.get(instance);
  if (!state) {
    state = { serial: ++nextSerial, generation: 0, current: null, initialized: false, seenAccount: false, blocked: false, login: null, completedLogin: null, bootstrapAvailable: true };
    states.set(instance, state);
  }
  return state;
};

const globalPca = () => (globalThis as typeof globalThis & { __MSAL_PUBLIC_CLIENT__?: IPublicClientApplication }).__MSAL_PUBLIC_CLIENT__;
export const hasMsalOwner = () => owner !== null || !!globalPca();
export function isMsalOwner(instance: IPublicClientApplication): boolean {
  const global = globalPca();
  return owner === instance && (!global || global === instance);
}

export function clearLegacyAuthState(instance: IPublicClientApplication) {
  if (!isMsalOwner(instance) || typeof window === 'undefined') return;
  try { window.sessionStorage.removeItem('spToken'); } catch { /* not authority */ }
  try { window.localStorage.removeItem('role'); } catch { /* not authority */ }
}

/** Trusted provider/bootstrap callers only. Events and async completions never claim ownership. */
export function claimMsalPca(instance: IPublicClientApplication): boolean {
  const global = globalPca();
  if (global && global !== instance) return false;
  if (owner === instance) return true;
  const prior = owner;
  if (prior) {
    const previous = stateOf(prior);
    previous.generation++;
    previous.login = null;
    previous.completedLogin = null;
    previous.bootstrapAvailable = false;
  }
  owner = instance;
  const state = stateOf(instance);
  if (prior) {
    state.generation++;
    state.login = null;
    state.completedLogin = null;
    state.bootstrapAvailable = false;
    clearLegacyAuthState(instance);
  }
  publish();
  return true;
}

/** A stale mounted hook cannot reclaim another committed provider's PCA. */
export function syncMsalContext(instance: IPublicClientApplication, previous: IPublicClientApplication): void {
  if (!isMsalOwner(instance) && (owner === null || globalPca() === instance || (previous !== instance && owner === previous))) {
    claimMsalPca(instance);
  }
  if (isMsalOwner(instance)) restoreMsalAccount(instance);
}

function currentAccount(instance: IPublicClientApplication): AccountInfo | null {
  const account = instance.getActiveAccount() as AccountInfo | null;
  const key = accountKey(account);
  if (!account || !key) return null;
  const matching = instance.getAllAccounts().filter(candidate => accountKey(candidate) === key);
  return matching.length === 1 ? account : null;
}

function observe(instance: IPublicClientApplication): { state: State; account: AccountInfo | null; config: string | null } {
  const state = stateOf(instance);
  if (!isMsalOwner(instance)) return { state, account: null, config: null };
  const config = configKey(instance);
  const account = currentAccount(instance);
  const identity = accountKey(account);
  const key = identity && config ? JSON.stringify([identity, config]) : null;
  const changed = !state.initialized || key !== state.current;
  if (state.initialized && key !== state.current) {
    state.generation++;
    state.login = null;
    state.completedLogin = null;
    clearLegacyAuthState(instance);
  }
  state.current = key;
  state.initialized = true;
  state.seenAccount ||= !!identity;
  if (changed) publish();
  return { state, account: state.blocked ? null : account, config };
}

/** Only initial unambiguous cache restoration. Never resurrect after logout/removal. */
export function restoreMsalAccount(instance: IPublicClientApplication): AccountInfo | null {
  if (!isMsalOwner(instance)) return null;
  const observed = observe(instance);
  if (!observed.config) return null;
  if (observed.account) return observed.account;
  if (observed.state.blocked || observed.state.seenAccount || instance.getActiveAccount()) return null;
  const all = instance.getAllAccounts();
  if (all.length !== 1 || !accountKey(all[0])) return null;
  instance.setActiveAccount(all[0]);
  return observe(instance).account;
}

function activateVerifiedAccount(instance: IPublicClientApplication, account: unknown): AccountInfo | null {
  if (!isMsalOwner(instance)) return null;
  const key = accountKey(account);
  if (!key || !configKey(instance) || instance.getAllAccounts().filter(candidate => accountKey(candidate) === key).length !== 1) return null;
  const { state, account: prior } = observe(instance);
  if (state.blocked || accountKey(prior) !== key) {
    state.generation++;
    clearLegacyAuthState(instance);
  }
  state.blocked = false;
  state.login = null;
  state.completedLogin = null;
  state.seenAccount = true;
  state.bootstrapAvailable = false;
  instance.setActiveAccount(account);
  const result = observe(instance).account;
  publish();
  return result;
}

export type StartupResolution = {
  returnedNull: boolean;
  hasAccount: boolean;
  binding: IdentitySnapshot | null;
};

/**
 * Own the SDK startup invocation and result in one one-use generation fence.
 * A redirect response is trusted only through MSAL's handleRedirectPromise;
 * during its await, a known principal/owner/config transition cancels the
 * entire startup resolution, including a null-result cache fallback.
 */
export async function resolveMsalBootstrap(instance: IPublicClientApplication): Promise<StartupResolution> {
  const unavailable: StartupResolution = { returnedNull: false, hasAccount: false, binding: null };
  if (!isMsalOwner(instance)) return unavailable;
  const { state, config, account } = observe(instance);
  if (!state.bootstrapAvailable || state.blocked || state.login || !config
      || (instance.getActiveAccount() && !account)) return unavailable;
  const start = { serial: state.serial, generation: state.generation, current: state.current, config };
  state.bootstrapAvailable = false; // reserve before the SDK call, even on failure
  const result = await instance.handleRedirectPromise();
  const outcome: StartupResolution = { returnedNull: result === null, hasAccount: !!result?.account, binding: null };
  if (!isMsalOwner(instance)) return outcome;
  const latest = observe(instance);
  if (latest.state.blocked || latest.state.serial !== start.serial || latest.state.generation !== start.generation
      || latest.state.current !== start.current || latest.config !== start.config) return outcome;
  const selected = result?.account
    ? activateVerifiedAccount(instance, result.account)
    : result === null ? restoreMsalAccount(instance) : null;
  if (selected) outcome.binding = peekMsalIdentity(instance);
  return outcome;
}

export function beginMsalLogout(instance: IPublicClientApplication): void {
  if (!isMsalOwner(instance)) return;
  const state = stateOf(instance);
  state.generation++;
  state.blocked = true;
  state.login = null;
  state.completedLogin = null;
  state.seenAccount = true;
  state.bootstrapAvailable = false;
  clearLegacyAuthState(instance);
  publish();
}

/** App-issued SDK correlation ID, generated before explicit loginRedirect. */
export function prepareMsalLogin(instance: IPublicClientApplication): string {
  if (!isMsalOwner(instance) || typeof globalThis.crypto?.randomUUID !== 'function') {
    throw new Error('[msal] explicit login correlation unavailable');
  }
  const correlationId = globalThis.crypto.randomUUID();
  const { state } = observe(instance);
  state.generation++;
  state.login = { generation: state.generation, correlationId };
  state.completedLogin = null;
  state.blocked = true;
  state.bootstrapAvailable = false;
  clearLegacyAuthState(instance);
  publish();
  return correlationId;
}

export function isCurrentMsalLogin(instance: IPublicClientApplication, correlationId: string): boolean {
  if (!isMsalOwner(instance)) return false;
  const { state } = observe(instance);
  const pending = state.login;
  const completed = state.completedLogin;
  return (pending?.generation === state.generation && pending.correlationId === correlationId)
    || (completed?.generation === state.generation && completed.correlationId === correlationId);
}

export function noteMsalLoginStart(instance: IPublicClientApplication, correlationId: unknown): void {
  if (!isMsalOwner(instance)) return;
  const state = stateOf(instance);
  if (state.login && correlationId !== state.login.correlationId) {
    // Cannot prove that this SDK START belongs to our still-current request.
    // Never let a later success event reactivate the superseded generation.
    state.generation++;
    state.login = null;
    state.completedLogin = null;
    state.blocked = true;
    clearLegacyAuthState(instance);
    publish();
  }
}

export function confirmMsalLoginEvent(instance: IPublicClientApplication, account: unknown, correlationId: unknown): AccountInfo | null {
  if (!isMsalOwner(instance)) return null;
  const { state } = observe(instance);
  if (!nonempty(correlationId) || !state.login || state.login.generation !== state.generation
      || state.login.correlationId !== correlationId) return null;
  state.login = null; // one-use event, even if the result cannot be verified
  state.completedLogin = null;
  const selected = activateVerifiedAccount(instance, account);
  if (selected && isMsalOwner(instance)) state.completedLogin = { generation: state.generation, correlationId };
  return selected;
}

/** Cross-tab active-account event fences even a completed ABA transition. */
export function noteMsalAccountChanged(instance: IPublicClientApplication): void {
  if (!isMsalOwner(instance)) return;
  const state = stateOf(instance);
  state.generation++;
  state.login = null;
  state.completedLogin = null;
  clearLegacyAuthState(instance);
  observe(instance);
  publish();
}

export function noteMsalAccountRemoved(instance: IPublicClientApplication, account: unknown): void {
  if (!isMsalOwner(instance)) return;
  const removed = accountKey(account);
  const prior = stateOf(instance).current;
  const active = accountKey(instance.getActiveAccount());
  if (removed && active && removed !== active) { observe(instance); return; }
  if (removed && !active && prior && (JSON.parse(prior) as [string, string])[0] !== removed) { observe(instance); return; }
  if (!removed && active) return;
  beginMsalLogout(instance);
}

export type IdentitySnapshot = {
  instance: IPublicClientApplication;
  account: AccountInfo;
  subject: string;
  config: string;
  generation: number;
  serial: number;
};

export type NoticeIdentitySnapshot = {
  instance: IPublicClientApplication;
  serial: number;
  generation: number;
  config: string;
  subject: string | null;
  blocked: boolean;
};

/** Read-only recovery-screen binding; unlike token snapshots, a verified
 * current signed-out/blocked owner can deliberately choose cache recovery. */
export function peekNoticeIdentity(instance: IPublicClientApplication): NoticeIdentitySnapshot | null {
  if (!isMsalOwner(instance)) return null;
  const state = states.get(instance);
  const config = configKey(instance);
  const raw = instance.getActiveAccount();
  const subject = accountKey(currentAccount(instance));
  if (!state || !config || (raw && !subject)) return null;
  const current = subject ? JSON.stringify([subject, config]) : null;
  if (state.initialized && state.current !== current) return null;
  return { instance, serial: state.serial, generation: state.generation, config, subject, blocked: state.blocked };
}

/** Pure comparison: a stale recovery click must not clear any newer storage. */
export function isCurrentNoticeIdentity(snapshot: NoticeIdentitySnapshot): boolean {
  const current = peekNoticeIdentity(snapshot.instance);
  return !!current && current.serial === snapshot.serial && current.generation === snapshot.generation
    && current.config === snapshot.config && current.subject === snapshot.subject && current.blocked === snapshot.blocked;
}

/** Read-only render snapshot. React commits/callbacks perform observation and notify. */
export function peekMsalIdentity(instance: IPublicClientApplication): IdentitySnapshot | null {
  if (!isMsalOwner(instance)) return null;
  const state = states.get(instance);
  const account = currentAccount(instance);
  const subject = accountKey(account);
  const config = configKey(instance);
  return state?.initialized && !state.blocked && account && subject && config && state.current === JSON.stringify([subject, config])
    ? { instance, account: { ...account }, subject, config, generation: state.generation, serial: state.serial } : null;
}

export function captureMsalIdentity(instance: IPublicClientApplication): IdentitySnapshot | null {
  if (!isMsalOwner(instance)) return null;
  restoreMsalAccount(instance);
  stateOf(instance).bootstrapAvailable = false;
  return peekMsalIdentity(instance);
}

export function isCurrentMsalIdentity(snapshot: IdentitySnapshot): boolean {
  if (!isMsalOwner(snapshot.instance)) return false;
  const { account, config, state } = observe(snapshot.instance);
  return !state.blocked && state.serial === snapshot.serial && state.generation === snapshot.generation
    && accountKey(account) === snapshot.subject && config === snapshot.config;
}

export function tokenIdentityKey(snapshot: IdentitySnapshot, resource: string, scopes: string[]): string {
  const canonicalScopes = [...new Set(scopes.map(scope => scope.trim()))].sort();
  return JSON.stringify([snapshot.serial, snapshot.generation, snapshot.subject, snapshot.config, resource, canonicalScopes]);
}

export function verifiedMsalResult(snapshot: IdentitySnapshot, result: unknown): result is { account: AccountInfo; accessToken: string; expiresOn?: Date | null } {
  if (!result || typeof result !== 'object' || !isCurrentMsalIdentity(snapshot)) return false;
  const value = result as { account?: unknown; accessToken?: unknown; expiresOn?: Date | null; tenantId?: unknown };
  return accountKey(value.account) === snapshot.subject && nonempty(value.accessToken)
    && (value.tenantId === undefined || value.tenantId === snapshot.account.tenantId)
    && (value.expiresOn == null || value.expiresOn instanceof Date && value.expiresOn.getTime() > Date.now());
}

export function __resetIdentityState() { states = new WeakMap(); owner = null; revision++; }
