import { pathToFileURL } from 'node:url';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { perfEnv, productionHosts, scanDist } from './perf-isolation.mjs';

export function browserEnv(input = process.env) {
  const base = { ...perfEnv, VITE_FEATURE_SCHEDULES: '1', VITE_FEATURE_NURSE: '1', VITE_FORCE_DEMO: '1' };
  if (!input.BROWSER_CI_PROFILE) return base;
  if (input.BROWSER_CI_PROFILE === 'preflight') return {
    ...base,
    VITE_E2E_FORCE_SCHEDULES_WRITE: '1', VITE_FEATURE_SCHEDULES_WEEK_V2: '1',
    VITE_SP_SITE_URL: 'https://perf.invalid/sites/Audit', VITE_SP_SITE_RELATIVE: '/sites/Audit',
    VITE_SP_BASE_URL: 'https://perf.invalid/sites/Audit', VITE_SP_SCOPE_DEFAULT: 'https://perf.invalid/AllSites.Read',
  };
  if (input.BROWSER_CI_PROFILE !== 'deep') fail('STOP5_UNKNOWN_BROWSER_PROFILE');
  const { DEEP_SKIP_SHAREPOINT: skip, DEEP_FORCE_SHAREPOINT: force, DEEP_DATA_PROVIDER: provider,
    DEEP_DEMO_MODE: demo, DEEP_FEATURE_USERS_SP: users } = input;
  const tuple = [skip, force, provider, demo].join(',');
  if (!['0,1,sharepoint,0', '1,0,memory,1'].includes(tuple) || !['0', '1'].includes(users))
    fail('STOP5_INVALID_DEEP_PROFILE');
  return { ...base,
    VITE_E2E: '1', VITE_E2E_MSAL_MOCK: '1', VITE_SKIP_LOGIN: '1',
    VITE_SKIP_SHAREPOINT: skip, VITE_FORCE_SHAREPOINT: force, VITE_DATA_PROVIDER: provider,
    VITE_DEMO_MODE: demo, VITE_FORCE_DEMO: demo, VITE_FEATURE_USERS_SP: users,
    VITE_FEATURE_SCHEDULES_WEEK_V2: '1', VITE_SCHEDULES_TZ: input.VITE_SCHEDULES_TZ ?? 'Asia/Tokyo',
    VITE_E2E_FORCE_SCHEDULES_WRITE: '1', VITE_DEV_HARNESS: '1',
    VITE_SP_RESOURCE: 'https://contoso.sharepoint.com', VITE_SP_SITE_RELATIVE: '/sites/Audit',
    VITE_SP_SCOPE_DEFAULT: 'https://contoso.sharepoint.com/AllSites.Read',
  };
}
function fail(code) { throw new Error(code); }
export function verifyBrowserResponse(body, headers, hosts) {
  if (hosts.some(h => ((body ?? '') + JSON.stringify(headers)).toLowerCase().includes(h))) fail('STOP5_SERVED_HOST');
  const csp = headers['content-security-policy'] ?? headers['content-security-policy-report-only'];
  if (typeof csp !== 'string' || !/(?:^|;)\s*connect-src 'self'(?:;|$)/.test(csp)) fail('STOP5_CSP_INVALID');
  if (body !== null) {
    const parsed = JSON.parse(body);
    if (Object.keys(parsed).length !== Object.keys(browserEnv()).length || Object.entries(browserEnv()).some(([key, value]) => parsed[key] !== value)) fail('STOP5_SERVED_RUNTIME');
  }
}
async function main() {
const [mode, arg] = process.argv.slice(2);
const env = browserEnv();
if (mode === 'env') {
  for (const [k,v] of Object.entries(env)) console.log(k + '=' + v);
} else if (mode === 'stage') {
  productionHosts(JSON.parse(await readFile(arg, 'utf8')));
  await writeFile('public/env.runtime.json', JSON.stringify(env) + '\n');
  await rm('public/env.runtime.json.example', { force: true });
} else if (mode === 'dist') {
  const hosts = productionHosts(JSON.parse(await readFile(process.env.BROWSER_CI_REFERENCE, 'utf8')));
  await scanDist(arg, hosts);
} else if (mode === 'served') {
  const u = new URL(arg);
  if (u.origin !== 'http://127.0.0.1:5173') throw new Error('STOP5_PREVIEW_ORIGIN');
  const hosts = productionHosts(JSON.parse(await readFile(process.env.BROWSER_CI_REFERENCE, 'utf8')));
  for (const path of ['/env.runtime.json', '/']) {
    const r = await fetch(u.origin + path, { redirect: 'error', signal: AbortSignal.timeout(3000) });
    if (!r.ok) throw new Error('STOP5_SERVED_HTTP');
    const headers = Object.fromEntries(r.headers);
    verifyBrowserResponse(path === '/env.runtime.json' ? await r.text() : null, headers, hosts);
  }
  const p = await fetch(u.origin + '/api/sp-proxy-readonly', { redirect: 'error', signal: AbortSignal.timeout(3000) });
  if (p.status !== 403 || p.headers.get('x-ci-proxy') !== 'blocked') throw new Error('STOP5_PROXY_NOT_DISABLED');
} else {
  throw new Error('STOP5_BROWSER_MODE');
}
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
