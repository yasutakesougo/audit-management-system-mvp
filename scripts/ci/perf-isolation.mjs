import { spawn, spawnSync } from 'node:child_process';

import { createServer } from 'node:net';
import { createSocket } from 'node:dgram';
import { mkdir, open, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const target = 'http://127.0.0.1:4173/analysis/dashboard';
const localhost = 'http://localhost:4173';
export const perfEnv = Object.freeze({
  VITE_E2E: '1', VITE_SKIP_LOGIN: '1', VITE_E2E_MSAL_MOCK: '1',
  VITE_SKIP_SHAREPOINT: '1', VITE_DEMO_MODE: '1', VITE_FORCE_SHAREPOINT: '0',
  VITE_DATA_PROVIDER: 'memory',
  VITE_MSAL_CLIENT_ID: '00000000-0000-4000-8000-000000000001',
  VITE_MSAL_TENANT_ID: '00000000-0000-4000-8000-000000000002',
  VITE_SP_RESOURCE: 'https://perf.invalid',
  VITE_SP_SITE_URL: 'https://perf.invalid/sites/perf',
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
    const path = join(dist, entry.name);
    if (entry.isDirectory()) await scanDist(path, hosts);
    else {
      requireCondition(entry.isFile(), 'STOP5_UNEXPECTED_FILE_TYPE');
      verifyHostAbsent(await readFile(path), hosts);
    }
  }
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

async function measure(work, summary) {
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

    const settings = JSON.parse(await readFile(join(root, 'lighthouserc.json'), 'utf8'));
    settings.ci.collect = {
      numberOfRuns: settings.ci.collect.numberOfRuns,
      url: [target],
      settings: { chromeFlags: '--disable-background-networking --disable-sync --no-first-run' },
    };
    settings.ci.upload = { target: 'filesystem', outputDir: join(work, 'lhci-files') };
    const config = join(work, 'lighthouserc.perf.json');
    await writeFile(config, JSON.stringify(settings));
    const ok = command(join(root, 'node_modules/.bin/lhci'), ['autorun', '--config=' + config], { cwd: work });
    const directory = join(work, '.lighthouseci');
    const reports = (await readdir(directory).catch(() => [])).filter((file) => /^lhr-\d+\.json$/.test(file));
    requireCondition(ok && reports.length === settings.ci.collect.numberOfRuns, 'STOP3_LHCI_FAILED');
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
      await measure(work, summary);
    } else if (mode === 'build') {
      const dist = join(work, 'dist');
      const hosts = productionHosts(JSON.parse(await readFile(join(root, 'public/env.runtime.json'), 'utf8')));
      const env = Object.fromEntries(['HOME', 'PATH', 'CI', 'LANG', 'TMPDIR'].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
      const log = await open(join(work, 'build.private.log'), 'wx', 0o600);
      try {
        requireCondition(command(process.execPath, ['--max-old-space-size=5120', join(root, 'node_modules/vite/bin/vite.js'), 'build',
          '--outDir', dist, '--emptyOutDir'], { cwd: root, env: { ...env, ...perfEnv },
          stdio: ['ignore', log.fd, log.fd] }), 'STOP5_BUILD_FAILED');
      } finally { await log.close(); }
      await rm(join(dist, 'env.runtime.json.example'), { force: true });
      await writeFile(join(dist, 'env.runtime.json'), JSON.stringify(perfEnv));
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
