import { spawn, spawnSync } from 'node:child_process';

import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { createSocket } from 'node:dgram';
import { lstat, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { projectReport } from './perf-bootstrap-probe.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const target = 'http://127.0.0.1:4173/analysis/dashboard';
const localhost = 'http://localhost:4173';
export const perfEnv = Object.freeze({
  VITE_E2E: '1', VITE_SKIP_LOGIN: '1', VITE_E2E_MSAL_MOCK: '1',
  VITE_SKIP_SHAREPOINT: '1', VITE_DEMO_MODE: '1', VITE_FORCE_SHAREPOINT: '0',
  VITE_DATA_PROVIDER: 'memory',
  VITE_FEATURE_SCHEDULES: 'true', VITE_SCHEDULE_FIXTURES: '1',
  VITE_FEATURE_SCHEDULE_WEEK_MONTH_TAB: '1',
  VITE_MSAL_CLIENT_ID: '00000000-0000-4000-8000-000000000001',
  VITE_MSAL_TENANT_ID: '00000000-0000-4000-8000-000000000002',
  VITE_SP_RESOURCE: 'https://perf.invalid',
  VITE_SP_SITE_URL: 'https://perf.invalid/sites/perf',
  VITE_SP_SITE_RELATIVE: '/sites/perf',
  VITE_SP_BASE_URL: 'https://perf.invalid/sites/perf',
});

function requireCondition(test, code) {
  if (!test) throw new Error(code);
}

export function productionHosts(config) {
  const hosts = new Set();
  for (const value of Object.values(config)) {
    if (typeof value !== 'string') continue;
    try {
      const { hostname } = new URL(value);
      if (hostname.toLowerCase().endsWith('.sharepoint.com')) hosts.add(hostname.toLowerCase());
    } catch { /* not a URL */ }
  }
  requireCondition(hosts.size > 0, 'STOP5_REFERENCE_MISSING');
  return [...hosts];
}

function verifyHostAbsent(bytes, hosts) {
  const lower = (typeof bytes === 'string' ? bytes : bytes.toString('latin1')).toLowerCase();
  requireCondition(!hosts.some((host) => lower.includes(host)), 'STOP5_PRODUCTION_HOST');
}

export async function scanDist(dist, hosts) {
  for (const entry of await readdir(dist, { withFileTypes: true })) {
    verifyHostAbsent(entry.name, hosts);
    requireCondition(!/\.map$/i.test(entry.name), 'STOP5_PUBLIC_SOURCEMAP');
    const path = join(dist, entry.name);
    if (entry.isDirectory()) await scanDist(path, hosts);
    else {
      requireCondition(entry.isFile(), 'STOP5_UNEXPECTED_FILE_TYPE');
      verifyHostAbsent(await readFile(path), hosts);
    }
  }
}


export async function isolateSourceMaps(dist, privateMaps) {
  const target = relative(dist, privateMaps);
  requireCondition(isAbsolute(target) || target === '..' || target.startsWith('../'), 'STOP5_DEBUG_MAP_NOT_PRIVATE');
  await mkdir(privateMaps, { mode: 0o700 });
  let count = 0;
  async function visit(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const from = join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(from);
      } else if (/\.map$/i.test(entry.name)) {
        requireCondition((await lstat(from)).isFile(), 'STOP5_DEBUG_MAP_UNEXPECTED_TYPE');
        const dest = join(privateMaps, relative(dist, from));
        await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
        await rename(from, dest);
        count++;
      }
    }
  }
  await visit(dist);
  requireCondition(count > 0, 'STOP5_DEBUG_MAP_MISSING');
  return count;
}

function relativeInside(rootPath, candidate) {
  const norm = relative(rootPath, candidate);
  return norm && !isAbsolute(norm) && norm !== '..' && !norm.startsWith('..' + sep)
    ? norm.split(sep).join('/') : null;
}

export async function mapProbeFrames(report, privateMaps, repoRoot, dist = resolve(privateMaps, '../dist')) {
  const req = createRequire(import.meta.url);
  const { TraceMap, originalPositionFor } = req('@jridgewell/trace-mapping');
  const maps = new Map();
  for (const k of ['ip', 'localhost']) {
    if (!report[k]) continue;
    const { frames = [] } = report[k];
    delete report[k].frames;
    const sourceFrames = [];
    const dependencyPackages = new Set();
    const mapping = { source: 0, dependency: 0, 'map-missing': 0, 'no-position': 0, 'map-error': 0, 'out-of-scope': 0 };
    for (const frame of frames) {
      if (!/^[a-zA-Z0-9_-]{1,180}\.js$/.test(frame.asset)) { mapping['out-of-scope']++; continue; }
      if (!maps.has(frame.asset)) {
        const filename = frame.asset + '.map';
        try {
          const bytes = await readFile(join(privateMaps, 'assets', filename), 'utf8');
          // Sources were emitted relative to their original build location, not their private storage location.
          maps.set(frame.asset, new TraceMap(bytes, pathToFileURL(join(dist, 'assets', filename)).href));
        } catch (error) { maps.set(frame.asset, error?.code === 'ENOENT' ? 'map-missing' : 'map-error'); }
      }
      const map = maps.get(frame.asset);
      if (typeof map === 'string') { mapping[map]++; continue; }
      try {
        const mapped = originalPositionFor(map, { line: frame.line, column: frame.column - 1 });
        if (!mapped.source || mapped.line === null) { mapping['no-position']++; continue; }
        const path = mapped.source.startsWith('file:') ? relativeInside(repoRoot, fileURLToPath(mapped.source)) : null;
        if (path && /^src\/(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+\.[cm]?[jt]sx?$/.test(path)
          && (await stat(join(repoRoot, path)).catch(() => null))?.isFile()) {
          sourceFrames.push({ path, line: mapped.line });
          mapping.source++;
          continue;
        }
        const dep = path?.match(/(?:^|\/)node_modules\/((?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*)(?:\/|$)/i)?.[1];
        if (dep && dep.length <= 100) {
          dependencyPackages.add(dep);
          mapping.dependency++;
        } else mapping['out-of-scope']++;
      } catch { mapping['map-error']++; }
    }
    report[k].framesFound = frames.length;
    report[k].sourceFrames = sourceFrames;
    report[k].dependencyPackages = [...dependencyPackages];
    report[k].mapping = mapping;
  }
  return report;
}

export function verifyServed(runtimeText, headers, hosts) {
  verifyHostAbsent(runtimeText, hosts);
  verifyHostAbsent(JSON.stringify(headers), hosts);
  const csp = headers['content-security-policy'] ?? headers['content-security-policy-report-only'];
  requireCondition(typeof csp === 'string' && /(?:^|;)\s*connect-src 'self'(?:;|$)/.test(csp), 'STOP5_CSP_INVALID');
  const parsed = JSON.parse(runtimeText);
  requireCondition(
    Object.keys(parsed).length === Object.keys(perfEnv).length &&
      Object.entries(perfEnv).every(([key, value]) => parsed[key] === value),
    'STOP5_RUNTIME_INVALID',
  );
}

export function fcpFromLhr(lhr) {
  requireCondition(lhr && !lhr.runtimeError && lhr.requestedUrl === target &&
    [target, localhost + '/analysis/dashboard'].includes(lhr.finalDisplayedUrl ?? lhr.finalUrl),
  'STOP3_LHR_INVALID');
  const value = lhr.audits?.['first-contentful-paint']?.numericValue;
  requireCondition(Number.isFinite(value) && value > 0, 'STOP3_FCP_MISSING');
  return value;
}


export function lhciEvidence(result, reports, expectedReports) {
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  const outcome = result.error?.code === 'ETIMEDOUT' ? 'timeout'
    : result.error?.code === 'ENOBUFS' ? 'output-limit'
    : result.error ? 'spawn-error'
    : result.signal ? 'signal'
    : result.status === 0 ? 'exit-zero' : 'exit-nonzero';
  const phase = outcome === 'exit-zero' ? (reports === expectedReports ? 'report-read' : 'report-count')
    : /^assert command failed\./m.test(stderr) || /^assert command failed\./m.test(stdout) ? 'assert'
    : /^Done running Lighthouse!$/m.test(stdout) ? 'post-collect'
    : /^Run #\d+\.\.\./m.test(stdout) ? 'collect'
    : /^Healthcheck failed!$/m.test(stdout) ? 'healthcheck'
    : /^Healthcheck passed!$/m.test(stdout) ? 'before-collect' : 'unknown';
  const browser = /^❌\s+Chrome installation not found$/m.test(stdout) ? 'not-found'
    : /No usable sandbox|Failed to move to new namespace|Running as root without --no-sandbox/i.test(stderr) ? 'sandbox-error'
    : /\bNO_FCP\b|did not paint any content/i.test(stderr) ? 'no-fcp'
    : /ECONNREFUSED|failed to connect to Chrome|Chrome did not launch/i.test(stderr) && phase === 'collect' ? 'connection-error'
    : 'unknown';
  return { outcome, phase, browser, reports, expectedReports };
}

const quiet = { stdio: 'ignore' };
function command(file, args, options = {}) {
  const result = spawnSync(file, args, { ...quiet, ...options });
  return result.status === 0;
}

function output(file, args) {
  const result = spawnSync(file, args, { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] });
  requireCondition(result.status === 0, 'STOP1_NAMESPACE_INSPECTION');
  return result.stdout;
}

function sleep(ms) { return new Promise((done) => setTimeout(done, ms)); }

export function isolationProfile(name = 'perf') {
  requireCondition(['perf', 'canary', 'schedule', 'quality-smoke', 'quality-a11y'].includes(name), 'STOP_UNEXPECTED_PROFILE');
  return { name, runLighthouse: name === 'perf' || name === 'canary' };
}

async function measure(work, summary, profile) {
  requireCondition(process.getuid?.() > 0, 'STOP1_CHROME_USER');
  const interfaces = JSON.parse(output('ip', ['-j', 'link', 'show']));
  requireCondition(interfaces.length === 1 && interfaces[0].ifname === 'lo' &&
    interfaces[0].flags.includes('UP'), 'STOP1_NAMESPACE_NOT_LOOPBACK_ONLY');
  requireCondition(!output('ip', ['route', 'show', 'default']).trim() &&
    !output('ip', ['-6', 'route', 'show', 'default']).trim(), 'STOP1_DEFAULT_ROUTE');

  const hosts = productionHosts(JSON.parse(await readFile(join(root, 'public/env.runtime.json'), 'utf8')));
  const dist = join(work, 'dist');
  const child = spawn(process.execPath, [
    join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--config',
    join(root, 'scripts/ci/vite.perf-preview.config.mjs'), '--outDir', dist,
  ], { ...quiet, cwd: work });
  try {
    let served;
    for (let i = 0; i < 35 && !served; i++) {
      requireCondition(child.exitCode === null, 'STOP5_PREVIEW_EXIT');
      try {
        served = await fetch(localhost + '/env.runtime.json', { redirect: 'error', signal: AbortSignal.timeout(700) });
      } catch { await sleep(120); }
    }
    requireCondition(served?.ok, 'STOP5_RUNTIME_UNREACHABLE');
    verifyServed(await served.text(), Object.fromEntries(served.headers), hosts);
    const page = await fetch(target, { redirect: 'error', signal: AbortSignal.timeout(3000) });
    requireCondition(page.ok, 'STOP5_LOOPBACK_UNREACHABLE');
    verifyHostAbsent(JSON.stringify(Object.fromEntries(page.headers)), hosts);
    const proxy = await fetch(localhost + '/api/sp-proxy-readonly', { redirect: 'error', signal: AbortSignal.timeout(3000) });
    requireCondition(proxy.status === 403, 'STOP5_PROXY_NOT_DISABLED');
    summary.servedCheck = 'pass';

    const browserEnv = { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C.UTF-8', ...perfEnv, CI: '1', VITE_FEATURE_SCHEDULES: 'true',
      VITE_SCHEDULE_FIXTURES: '1', E2E_FEATURE_SCHEDULE_WEEK_MONTH_TAB: '1', PLAYWRIGHT_SKIP_BUILD: '1',
      PLAYWRIGHT_BASE_URL: localhost, PLAYWRIGHT_WEB_SERVER_URL: localhost,
      PLAYWRIGHT_WEB_SERVER_COMMAND: 'false', PW_REUSE_SERVER: '1', E2E_PORT: '4173',
    };
    const cases = [
      ['canary', ['test', 'tests/e2e/app-shell.smoke.spec.ts', '--config=playwright.config.ts', '--project=chromium', '--reporter=json', '--retries=0']],
      ['schedule', ['test', 'tests/e2e/schedule-week.aria.smoke.spec.ts', '--reporter=json', '--retries=0']],
      ['quality-smoke', ['test', 'tests/e2e/basic-smoke.spec.ts', '--config=playwright.smoke.config.ts', '--project=smoke', '--reporter=json']],
      ['quality-a11y', ['test', 'tests/e2e/a11y-complex-page.spec.ts', '--project=chromium', '--reporter=json']],
    ];
    const selected = cases.filter(([name]) => name === profile.name);
    requireCondition(profile.name === 'perf' || selected.length === 1, 'STOP3_BROWSER_PROFILE_MISSING');
    if (selected.length) summary.browserTests = {};
    for (const [name, args] of selected) {
      const result = await new Promise((done) => {
        const proc = spawn(join(root, 'node_modules/.bin/playwright'), args, {
          cwd: root, env: browserEnv, stdio: ['ignore', 'pipe', 'ignore'],
        });
        const chunks = [];
        let bytes = 0;
        const timer = setTimeout(() => proc.kill('SIGKILL'), 85000);
        proc.stdout.on('data', (c) => {
          bytes += c.length;
          if (bytes > 4000000) proc.kill('SIGKILL');
          else chunks.push(c);
        });
        proc.on('error', () => { clearTimeout(timer); done({ exitCode: null, passed: 0, failed: 0, skipped: 0, flaky: 0 }); });
        proc.on('close', (code) => {
          clearTimeout(timer);
          let stats = {};
          try { stats = JSON.parse(Buffer.concat(chunks).toString('utf8')).stats ?? {}; } catch {}
          const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : 0;
          done({ exitCode: code, passed: count(stats.expected), failed: count(stats.unexpected), skipped: count(stats.skipped), flaky: count(stats.flaky) });
        });
      });
      summary.browserTests[name] = result;
    }
    requireCondition(Object.values(summary.browserTests ?? {}).every(r => r.exitCode === 0 && r.passed > 0 && r.failed === 0 && r.skipped === 0 && r.flaky === 0), 'STOP3_BROWSER_VALIDATION_FAILED');


    if (!profile.runLighthouse) {
      summary.status = 'pass';
      delete summary.reason;
      return;
    }
    const settings = JSON.parse(await readFile(join(root, 'lighthouserc.json'), 'utf8'));
    settings.ci.collect = {
      numberOfRuns: settings.ci.collect.numberOfRuns,
      url: [target],
      settings: { chromeFlags: '--disable-background-networking --disable-sync --no-first-run' },
    };
    settings.ci.upload = { target: 'filesystem', outputDir: join(work, 'lhci-files') };
    const config = join(work, 'lighthouserc.perf.json');
    await writeFile(config, JSON.stringify(settings));
    const result = spawnSync(join(root, 'node_modules/.bin/lhci'), ['autorun', '--config=' + config], {
      cwd: work, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024, timeout: 240000, killSignal: 'SIGKILL',
    });
    const directory = join(work, '.lighthouseci');
    const reports = (await readdir(directory).catch(() => [])).filter((file) => /^lhr-\d+\.json$/.test(file));
    summary.lhci = lhciEvidence(result, reports.length, settings.ci.collect.numberOfRuns);
    if (summary.lhci.browser === 'no-fcp') {
      const probe = spawnSync(process.execPath, [join(root, 'scripts/ci/perf-bootstrap-probe.mjs')], {
        cwd: work, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8',
        maxBuffer: 64 * 1024, timeout: 38000, killSignal: 'SIGKILL',
      });
      try {
        const observed = projectReport(probe.status === 0 ? JSON.parse(probe.stdout) : { status: 'probe-failed' });
        summary.bootstrapProbe = await mapProbeFrames(observed, join(work, 'private-maps'), root);
      } catch { summary.bootstrapProbe = { status: 'probe-failed' }; }
    }
    requireCondition(result.status === 0 && reports.length === settings.ci.collect.numberOfRuns, 'STOP3_LHCI_FAILED');
    const lhr = JSON.parse(await readFile(join(directory, reports[0]), 'utf8'));
    summary.fcpMs = fcpFromLhr(lhr);
    summary.status = 'pass';
    delete summary.reason;
  } finally { child.kill(); }
}

const dnsPacket = Buffer.from('1299010000010000000000000569736f6c6407696e76616c69640000010001', 'hex');
const dnsAnswer = Buffer.concat([dnsPacket, Buffer.from('c00c000100010000000000047f000001', 'hex')]);
dnsAnswer.writeUInt16BE(0x8180, 2); // QR + RD + RA, success
dnsAnswer.writeUInt16BE(1, 6);

async function dnsProbe(host, port) {
  return new Promise((done) => {
    const socket = createSocket('udp4');
    const timer = setTimeout(() => finish(false), 750);
    let settled = false;
    function finish(result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.close();
      done(result);
    }
    socket.once('error', () => finish(false));
    socket.once('message', (payload, remote) =>
      finish(remote.address === host && remote.port === port && payload.equals(dnsAnswer)));
    socket.send(dnsPacket, port, host);
  });
}

function serveProbe(host) {
  const dns = createSocket('udp4');
  const tcp = createServer((client) => client.end());
  for (const item of [dns, tcp]) item.on('error', () => process.exit(12));
  dns.on('message', (data, remote) => {
    if (data.equals(dnsPacket)) dns.send(dnsAnswer, remote.port, remote.address);
  });
  tcp.listen(0, host, () => {
    dns.bind(tcp.address().port, host, () => console.log(tcp.address().port));
  });
}

async function probe(host, port, protocol) {
  if (protocol === 'dns') return dnsProbe(host, port);
  const { createConnection } = await import('node:net');
  return new Promise((done) => {
    const client = createConnection({ host, port });
    client.setTimeout(750);
    client.once('connect', () => { client.destroy(); done(true); });
    client.once('timeout', () => { client.destroy(); done(false); });
    client.once('error', () => done(false));
  });
}

async function main() {
  const [mode, work, out] = process.argv.slice(2);
  if (mode === 'serve-probe') { serveProbe(work); return; }
  if (mode === 'probe') {
    const [host, port, protocol] = process.argv.slice(3);
    // 0 = positive control; 10 = blocked. Failure to launch the probe is neither.
    process.exitCode = await probe(host, Number(port), protocol) ? 0 : 10;
    return;
  }
  const summary = mode === 'measure'
    ? JSON.parse(await readFile(out, 'utf8'))
    : { status: 'stop', runId: process.env.GITHUB_RUN_ID ?? null,
        attempt: process.env.GITHUB_RUN_ATTEMPT ?? null, job: process.env.GITHUB_JOB ?? null,
        workflowSha: process.env.GITHUB_WORKFLOW_SHA ?? null, candidateSha: process.env.PERF_CANDIDATE_SHA ?? null };
  try {
    if (mode === 'measure') {
      await measure(work, summary, isolationProfile(process.argv[5]));
    } else if (mode === 'build') {
      const dist = join(work, 'dist');
      const hosts = productionHosts(JSON.parse(await readFile(join(root, 'public/env.runtime.json'), 'utf8')));
      const env = Object.fromEntries(['HOME', 'PATH', 'CI', 'LANG', 'TMPDIR'].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
      const log = await open(join(work, 'build.private.log'), 'wx', 0o600);
      try {
        requireCondition(command(process.execPath, ['--max-old-space-size=5120', join(root, 'node_modules/vite/bin/vite.js'), 'build',
          '--outDir', dist, '--emptyOutDir', '--sourcemap', 'hidden'], { cwd: root, env: { ...env, ...perfEnv },
          stdio: ['ignore', log.fd, log.fd] }), 'STOP5_BUILD_FAILED');
      } finally { await log.close(); }
      await rm(join(dist, 'env.runtime.json.example'), { force: true });
      await writeFile(join(dist, 'env.runtime.json'), JSON.stringify(perfEnv));
      summary.privateMapCount = await isolateSourceMaps(dist, join(work, 'private-maps'));
      await scanDist(dist, hosts);
      summary.distCheck = 'pass';
      summary.reason = 'STOP1_NAMESPACE_OR_PROBE';
    } else {
      requireCondition(false, 'STOP_UNEXPECTED_MODE');
    }
  } catch (error) {
    summary.status = 'stop';
    summary.reason = /^STOP[0-9_][A-Z0-9_]*$/.test(error?.message) ? error.message : 'STOP_UNEXPECTED';
    process.exitCode = 1;
  } finally {
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, JSON.stringify(summary, null, 2) + '\n');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
