import { readEnv } from '../lib/env';

const stopFlags = [
  'VITE_SKIP_LOGIN', 'VITE_SKIP_SHAREPOINT', 'VITE_DEMO_MODE', 'VITE_FORCE_DEMO',
  'VITE_DEMO', 'VITE_E2E', 'VITE_E2E_MSAL_MOCK',
] as const;

const falseValues = new Set(['0', 'false', 'no', 'off']);
const trueValues = new Set(['1', 'true', 'yes', 'y', 'on', 'enabled']);
const normalizeFlag = (value: string) => value.trim().toLowerCase();

type StopReason = 'invalid-resource' | 'invalid-site' | 'invalid-scope' | 'different-origin'
  | 'skip-enabled' | 'invalid-flag' | 'config-read-failed';

type Stopped = { ok: false; reason: StopReason; key: string };
type Target = { ok: true; origin: string; scope: string; siteBaseUrl: string };
const stop = (reason: StopReason, key: string): Stopped => ({ ok: false, reason, key });

function parseSharePointOrigin(value: string): string | null {
  if (!/^https:\/\/[a-z\d.-]+(?::443)?\/?$/i.test(value)) return null;
  const url = new URL(value);
  const labels = url.hostname.split('.');
  if (labels.length < 3 || labels.slice(-2).join('.') !== 'sharepoint.com') return null;
  if (!labels.every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(label))) return null;
  return url.origin;
}

function validSiteRelative(path: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//') || /[\\@:#?\s]/u.test(path)) return false;
  try {
    return path.split('/').every((segment) => {
      const decoded = decodeURIComponent(segment);
      return decoded !== '.' && decoded !== '..' && !/[/%\\@:#?\p{Cc}]/u.test(decoded);
    });
  } catch {
    return false;
  }
}

export function resolveSmokeTestSharePointConfig(
  read: (key: string) => string = readEnv,
  readSkipLogin: () => string | null = () => window.localStorage.getItem('skipLogin'),
): Target | Stopped {
  let key = 'skipLogin';
  try {
    for (const flag of stopFlags) {
      key = flag;
      const value = normalizeFlag(read(flag));
      if (value && !falseValues.has(value)) {
        return stop(trueValues.has(value) ? 'skip-enabled' : 'invalid-flag', flag);
      }
    }
    key = 'skipLogin';
    const stored = readSkipLogin();
    if (stored !== null) {
      const value = normalizeFlag(stored);
      if (!falseValues.has(value)) {
        return stop(trueValues.has(value) ? 'skip-enabled' : 'invalid-flag', key);
      }
    }

    key = 'VITE_SP_RESOURCE';
    const origin = parseSharePointOrigin(read(key).trim());
    if (!origin) return stop('invalid-resource', key);

    key = 'VITE_SP_SCOPE_DEFAULT';
    const explicitScope = read(key).trim();
    if (explicitScope) {
      const match = /^(https:\/\/[^/]+)\/AllSites\.Read$/.exec(explicitScope);
      const scopeOrigin = match ? parseSharePointOrigin(match[1]) : null;
      if (!scopeOrigin) return stop('invalid-scope', key);
      if (scopeOrigin !== origin) return stop('different-origin', key);
    }

    key = 'VITE_SP_SITE_RELATIVE';
    const relative = read(key).trim();
    if (!validSiteRelative(relative)) return stop('invalid-site', key);
    const site = new URL(relative, origin);
    if (site.origin !== origin) return stop('different-origin', key);
    return {
      ok: true,
      origin,
      scope: origin + '/AllSites.Read',
      siteBaseUrl: site.href.replace(/\/+$/, ''),
    };
  } catch {
    return stop('config-read-failed', key);
  }
}

export function smokeTestApiUrl(target: Target, path: string): string {
  if (!path.startsWith('/_api/web/')) throw new Error('Invalid diagnostic request path');
  const url = new URL(target.siteBaseUrl + path);
  if (url.origin !== target.origin || !url.pathname.startsWith(new URL(target.siteBaseUrl).pathname.replace(/\/$/, '') + '/_api/web/') || url.hash) {
    throw new Error('Unapproved diagnostic request URL');
  }
  return url.href;
}

/** Bind the activation-time guard to the diagnostic action, independently of UI state. */
export function withSmokeTestTarget(
  resolve: () => Target | Stopped,
  run: (target: Target) => Promise<void>,
): () => Promise<void> {
  return async () => {
    const target = resolve();
    if (!target.ok) return;
    await run(target);
  };
}
