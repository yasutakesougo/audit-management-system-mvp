import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { productionHosts } from './perf-isolation.mjs';

export async function verifyCspPreview(env, root, fetcher = fetch) {
  const origin = 'http://127.0.0.1:4174';
  if (env.CSP_PREVIEW_ORIGIN !== origin || env.CSP_COLLECTOR_ORIGIN !== 'http://127.0.0.1:8787')
    throw new Error('STOP5_CSP_ORIGIN');
  const hosts = productionHosts(JSON.parse(await readFile(env.BROWSER_CI_REFERENCE, 'utf8')));
  const expected = JSON.parse(await readFile(join(root, 'dist/env.runtime.json'), 'utf8'));
  for (const path of ['/', '/env.runtime.json']) {
    const response = await fetcher(origin + path, { redirect: 'error', signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error('STOP5_CSP_PREVIEW_HTTP');
    const body = await response.text();
    if (hosts.some((host) => (body + JSON.stringify([...response.headers])).toLowerCase().includes(host)))
      throw new Error('STOP5_CSP_HOST');
    if (path === '/') {
      if (!response.headers.has('content-security-policy-report-only') && !response.headers.has('content-security-policy'))
        throw new Error('STOP5_CSP_HEADER_MISSING');
    } else {
      const actual = JSON.parse(body);
      try { assert.deepStrictEqual(actual, expected); }
      catch { throw new Error('STOP5_CSP_RUNTIME_MISMATCH'); }
      if (actual.VITE_E2E !== '0' || actual.VITE_FORCE_SHAREPOINT !== '0')
        throw new Error('STOP5_CSP_RUNTIME_MODE');
    }
  }
}
