import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fcpFromLhr, perfEnv, productionHosts, scanDist, verifyServed } from './perf-isolation.mjs';

const hosts = ['test-production.sharepoint.com'];
const good = { 'content-security-policy-report-only': "default-src 'self'; connect-src 'self'; object-src 'none'" };
const requestedUrl = 'http://127.0.0.1:4173/analysis/dashboard';
const finalDisplayedUrl = 'http://localhost:4173/analysis/dashboard';
const lhr = { requestedUrl, finalDisplayedUrl, audits: { 'first-contentful-paint': { numericValue: 610 } } };

test('derives only production detector hostnames from the committed reference; missing reference is not allowed', () => {
  assert.deepEqual(productionHosts({ a: 'https://Test-Production.sharepoint.com/sites/a', b: 'https://example.invalid' }), hosts);
  assert.throws(() => productionHosts({ b: 'https://example.invalid' }), /STOP5_REFERENCE_MISSING/);
});
test('checks both ordinary and legacy outputs using case-insensitive byte scan and rejects symlinks', async () => {
  const d = await mkdtemp(join(tmpdir(), 'perf-dist-'));
  try {
    const p = join(d, 'assets');
    await mkdir(p);
    await writeFile(join(p, 'main.js'), 'https://perf.invalid');
    await writeFile(join(p, 'main-legacy.js'), 'https://PERF.invalid');
    await scanDist(d, hosts);
    await writeFile(join(p, 'main-legacy.js'), 'https://TEST-PRODUCTION.SharePoint.com/');
    await assert.rejects(scanDist(d, hosts), /STOP5_PRODUCTION_HOST/);
    await rm(join(p, 'main-legacy.js'));
    await symlink(join(p, 'main.js'), join(p, 'linked.js'));
    await assert.rejects(scanDist(d, hosts), /STOP5_UNEXPECTED_FILE_TYPE/);
  } finally { await rm(d, { recursive: true, force: true }); }
});
test('served config and CSP must each pass independently', () => {
  assert.doesNotThrow(() => verifyServed(JSON.stringify(perfEnv), good, hosts));
  assert.throws(() => verifyServed(JSON.stringify({ ...perfEnv, VITE_FORCE_SHAREPOINT: '1' }), good, hosts), /STOP5_RUNTIME_INVALID/);
  assert.throws(() => verifyServed(JSON.stringify(perfEnv), {}, hosts), /STOP5_CSP_INVALID/);
  assert.throws(() => verifyServed(JSON.stringify(perfEnv), { ...good, 'report-to': hosts[0] }, hosts), /STOP5_PRODUCTION_HOST/);
});
test('report is restricted to current route and requires real finite FCP without runtime errors', () => {
  assert.equal(fcpFromLhr(lhr), 610);
  assert.throws(() => fcpFromLhr({ ...lhr, runtimeError: { code: 'NO_FCP' } }), /STOP3/);
  assert.throws(() => fcpFromLhr({ ...lhr, finalDisplayedUrl: 'http://localhost:4173/' }), /STOP3/);
  assert.throws(() => fcpFromLhr({ ...lhr, audits: {} }), /STOP3_FCP_MISSING/);
  assert.throws(() => fcpFromLhr({ ...lhr, audits: { 'first-contentful-paint': { numericValue: 0 } } }), /STOP3_FCP_MISSING/);
});
