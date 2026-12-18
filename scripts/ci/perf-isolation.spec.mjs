const { test } = process.env.VITEST ? await import('vitest') : await import('node:test');
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { classifyError, generatedFrames, projectReport } from './perf-bootstrap-probe.mjs';
import { isolateSourceMaps, mapProbeFrames, lhciEvidence, fcpFromLhr, perfEnv, productionHosts, scanDist, verifyServed } from './perf-isolation.mjs';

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

test('LHCI diagnostics distinguish startup, browser and collect without exporting raw text', () => {
  assert.deepEqual(lhciEvidence({ error: {code: 'ENOENT'}, status: null }, 0, 1),
    { outcome: 'spawn-error', phase: 'unknown', browser: 'unknown', reports: 0, expectedReports: 1 });
  assert.equal(lhciEvidence({ status: 1, stdout: '❌  Chrome installation not found\nHealthcheck failed!\n' }, 0, 1).browser, 'not-found');
  assert.equal(lhciEvidence({ status: 1, stdout: 'Healthcheck passed!\nRun #1...failed!\n',
    stderr: 'No usable sandbox!\nprivate value' }, 0, 1).browser, 'sandbox-error');
  assert.equal(lhciEvidence({ status: 1, stdout: 'Healthcheck passed!\nRun #1...failed!\n',
    stderr: 'Runtime error encountered: NO_FCP' }, 0, 1).browser, 'no-fcp');
  assert.equal(lhciEvidence({ status: 1, stdout: 'Healthcheck passed!\nRun #1...failed!\n' }, 0, 1).phase, 'collect');
  assert.equal(lhciEvidence({ status: 1, stdout: 'Done running Lighthouse!\nassert command failed. Exiting with status code 1.\n' }, 1, 1).phase, 'assert');
  assert.equal(lhciEvidence({ status: 0, stdout: 'Done running autorun.\n' }, 0, 1).phase, 'report-count');
  assert.equal(lhciEvidence({ status: null, error: {code: 'ETIMEDOUT'} }, 0, 1).outcome, 'timeout');
  const serialized = JSON.stringify(lhciEvidence({ status: 1, stderr: 'https://example.invalid SECRET raw message' }, 0, 1));
  assert.doesNotMatch(serialized, /example|SECRET|raw message/);
});

test('bootstrap probe reports only classified errors and exact allowlisted span states', () => {
  assert.equal(classifyError('[bootstrap error] Error: [config] MSAL startup configuration is invalid. https://example.invalid'), 'config-msal');
  assert.equal(classifyError('[config] VITE_SKIP_SHAREPOINT=1 is not allowed in PROD.'), 'config-sharepoint');
  assert.equal(classifyError('Cannot access SECRET before initialization'), 'module-init-order');
  assert.equal(classifyError('Failed to fetch dynamically imported module: private-url'), 'module-load');
  assert.equal(classifyError('person-name internal debug'), 'other');
  const safe = projectReport({ status: 'observed', chrome: '158.0.0.0', ip: {
    firstError: 'https://example.invalid SECRET', finalHost: 'secret.local', exactPath: '/secret',
    renderCalled: true, nonLoopbackRequests: 1001, spans: {
      'bootstrap:env': 'complete', 'bootstrap:app-module': 'pending', 'bootstrap:render': 'app secret', 'raw-url': 'complete',
    }, secretKey: 'secret-value',
  }});
  assert.equal(safe.chrome, '158.0.0.0');
  assert.equal(safe.ip.spans['bootstrap:env'], 'complete');
  assert.equal(safe.ip.spans['bootstrap:app-module'], 'pending');
  assert.equal(safe.ip.spans['bootstrap:render'], 'unknown');
  assert.equal(safe.ip.exactPath, false);
  assert.equal(safe.ip.nonLoopbackRequests, 999);
  assert.doesNotMatch(JSON.stringify(safe), /secret|example|raw-url/i);
  assert.deepEqual(projectReport(safe), safe);
});

test('bootstrap stack maps only local built assets to existing source files', async () => {
  assert.equal(classifyError("TypeError: Cannot read properties of undefined (reading 'secret')"), 'undefined-property');
  const frames = generatedFrames('Error: secret\n    at w (http://localhost:4173/assets/App-R1.js:1:1)\n    at http://example.invalid/assets/Private.js:1:1');
  assert.deepEqual(frames, [{asset: 'App-R1.js', line: 1, column: 1}]);
  const temp = await mkdtemp(join(tmpdir(), 'perf-maps-'));
  try {
    await mkdir(join(temp, 'dist/assets'), {recursive: true});
    await mkdir(join(temp, 'src'));
    await writeFile(join(temp, 'src/App.tsx'), '');
    const asset = join(temp, 'dist/assets/App-R1.js.map');
    await writeFile(asset, JSON.stringify({version: 3, sources: ['../../src/App.tsx'],
      sourcesContent: ['private-body'], names: [], mappings: 'AAAA'}));
    await assert.rejects(scanDist(join(temp, 'dist'), hosts), /STOP5_PUBLIC_SOURCEMAP/);
    await mkdir(join(temp, 'dist/assets/nested'), {recursive: true});
    await writeFile(join(temp, 'dist/assets/nested/theme.css.map'), '{}');
    await writeFile(join(temp, 'dist/special@chunk.JS.MAP'), '{}');
    await assert.rejects(isolateSourceMaps(join(temp,'dist'), join(temp,'dist/private')), /STOP5_DEBUG_MAP_NOT_PRIVATE/);
    assert.equal(await isolateSourceMaps(join(temp,'dist'), join(temp,'private')), 3);
    await scanDist(join(temp, 'dist'), hosts);
    const report = await mapProbeFrames({ip: {frames}}, join(temp,'private'), temp);
    assert.deepEqual(report.ip.sourceFrames, [{path: 'src/App.tsx', line: 1}]);
    assert.equal(report.ip.mapping.source, 1);
    await writeFile(join(temp,'private/assets/App-R1.js.map'), JSON.stringify({
      version: 3, sources: ['../../other/private.ts'], names: [], mappings: 'AAAA'}));
    const one = await mapProbeFrames({ip:{frames}},join(temp,'private'),temp);
    assert.deepEqual(one.ip.sourceFrames, []);
    assert.equal(one.ip.mapping['out-of-scope'], 1);
    const more = await mapProbeFrames({ip:{frames:[{asset:'absent.js',line:1,column:1},{asset:'App-R1.js',line:99,column:1}]}},join(temp,'private'),temp);
    assert.equal(more.ip.mapping['map-missing'],1);
    assert.equal(more.ip.mapping['no-position'],1);
    await writeFile(join(temp,'private/assets/App-R1.js.map'), JSON.stringify({
      version:3,sources:['../../node_modules/@scope/package/index.js'],names:[],mappings:'AAAA'}));
    const dep = await mapProbeFrames({ip:{frames}},join(temp,'private'),temp);
    assert.deepEqual(dep.ip.dependencyPackages,['@scope/package']);
    assert.equal(dep.ip.mapping.dependency,1);
  } finally { await rm(temp,{recursive:true,force:true}); }
});
