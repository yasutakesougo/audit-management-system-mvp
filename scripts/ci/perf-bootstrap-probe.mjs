import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const phases = ['route:bootstrap', 'bootstrap:env', 'bootstrap:firebase-auth', 'bootstrap:imports',
  'bootstrap:app-module', 'bootstrap:metrics', 'bootstrap:render'];
const codes = ['config-msal', 'config-sharepoint', 'module-load', 'module-init-order', 'syntax',
  'network', 'undefined-property', 'not-a-function', 'reference', 'type', 'other'];

export function classifyError(value) {
  const x = String(value).slice(0, 4096);
  if (/\[config\].*MSAL startup configuration is invalid/i.test(x)) return 'config-msal';
  if (/\[config\].*VITE_SKIP_SHAREPOINT=1 is not allowed/i.test(x)) return 'config-sharepoint';
  if (/dynamically imported module|Importing a module script failed|ChunkLoadError|loading chunk/i.test(x)) return 'module-load';
  if (/Cannot access .{1,128} before initialization/i.test(x)) return 'module-init-order';
  if (/SyntaxError|Unexpected token/i.test(x)) return 'syntax';
  if (/Failed to fetch|net::ERR_|NetworkError/i.test(x)) return 'network';
  if (/Cannot read propert(?:y|ies) of (?:undefined|null)/i.test(x)) return 'undefined-property';
  if (/is not a function/i.test(x)) return 'not-a-function';
  if (/ReferenceError|is not defined/i.test(x)) return 'reference';
  if (/TypeError/i.test(x)) return 'type';
  return 'other';
}

function safeFrame(frame) {
  return typeof frame?.asset === 'string' && /^[a-zA-Z0-9_-]{1,180}\.js$/.test(frame.asset) &&
    Number.isSafeInteger(frame.line) && frame.line >= 1 && frame.line <= 1000000 &&
    Number.isSafeInteger(frame.column) && frame.column >= 1 && frame.column <= 10000000;
}

export function generatedFrames(raw) {
  const lines = typeof raw === 'string' ? raw.slice(0, 16000).split('\n').slice(1, 14) : [];
  const results = [];
  for (const line of lines) {
    const match = line.match(/^\s*at\s+.*?http:\/\/(?:127\.0\.0\.1|localhost):4173\/assets\/([a-zA-Z0-9_-]{1,180}\.js):(\d+):(\d+)\)?\s*$/);
    if (!match) continue;
    const frame = { asset: match[1], line: Number(match[2]), column: Number(match[3]) };
    if (safeFrame(frame)) results.push(frame);
  }
  return results.slice(0, 5);
}

export function projectReport(value) {
  const count = (x) => Number.isSafeInteger(x) && x >= 0 ? Math.min(x, 999) : 0;
  const oneOf = (x, options) => options.includes(x) ? x : 'unknown';
  const sample = (s) => Object.fromEntries(phases.map((p) =>
    [p, oneOf(s?.spans?.[p], ['not-seen', 'pending', 'complete', 'error'])]));
  const result = {};
  for (const side of ['ip', 'localhost']) {
    const x = value?.[side];
    if (!x) continue;
    result[side] = {
      navigation: oneOf(x.navigation, ['ok', 'http-error', 'timeout', 'failed']),
      finalHost: oneOf(x.finalHost, ['ip', 'localhost', 'other']),
      exactPath: x.exactPath === true,
      runtime: oneOf(x.runtime, ['not-seen', '2xx', 'http-error', 'failed']),
      msalSettled: x.msalSettled === true, renderCalled: x.renderCalled === true,
      rootPopulated: x.rootPopulated === true, browserFcp: x.browserFcp === true,
      firstError: oneOf(x.firstError, ['not-seen', ...codes]),
      firstErrorSource: oneOf(x.firstErrorSource, ['not-seen', 'pageerror', 'bootstrap-console']),
      scriptFailures: count(x.scriptFailures), nonLoopbackRequests: count(x.nonLoopbackRequests),
      spans: sample(x),
      frames: Array.isArray(x.frames) ? x.frames.filter(safeFrame).slice(0, 5).map(({asset,line,column}) => ({asset,line,column})) : [],
    };
  }
  const chrome = value?.chrome;
  return { status: oneOf(value?.status, ['observed', 'browser-not-found', 'launch-failed', 'probe-failed']),
    chrome: typeof chrome === 'string' && /^\d{2,3}\.\d{1,4}\.\d{1,6}\.\d{1,6}$/.test(chrome) ? chrome : null,
    ...result };
}

async function observe(browser, host) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const info = { navigation: 'failed', runtime: 'not-seen', firstError: 'not-seen',
      firstErrorSource: 'not-seen', scriptFailures: 0, nonLoopbackRequests: 0 };
    let pendingStack;
    const firstError = (message, source, stack) => {
      if (info.firstError !== 'not-seen') return;
      info.firstError = classifyError(message);
      info.firstErrorSource = source;
      info.frames = generatedFrames(stack);
    };
    const isLoopback = (url) => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);
    const isRuntime = (url) => isLoopback(url) && new URL(url).pathname === '/env.runtime.json';
    page.on('pageerror', (error) => firstError(error.message, 'pageerror', error.stack));
    page.on('console', (m) => {
      if (m.type() !== 'error' || !/^\[bootstrap(?: error)?\]/.test(m.text())) return;
      if (info.firstError !== 'not-seen') return;
      firstError(m.text(), 'bootstrap-console');
      const handle = m.args()[1];
      if (handle) pendingStack = handle.evaluate((value) => {
        if (!value || typeof value !== 'object') return '';
        return typeof value.stack === 'string' ? value.stack.slice(0, 16000) : '';
      }).then((stack) => {
        info.frames = generatedFrames(stack);
        if (info.firstError === 'other') info.firstError = classifyError(stack);
      }).catch(() => {});

    });
    page.on('request', (r) => {
      if (/^https?:/.test(r.url()) && !isLoopback(r.url())) info.nonLoopbackRequests++;
    });
    page.on('requestfailed', (r) => {
      if (isRuntime(r.url())) info.runtime = 'failed';
      if (r.resourceType() === 'script') info.scriptFailures++;
    });
    page.on('response', (r) => {
      if (isRuntime(r.url())) info.runtime = r.ok() ? '2xx' : 'http-error';
      if (!r.ok() && r.status() >= 400 && r.request().resourceType() === 'script') info.scriptFailures++;
    });
    try {
      const response = await page.goto('http://' + host + ':4173/analysis/dashboard',
        { waitUntil: 'domcontentloaded', timeout: 4500 });
      info.navigation = response && response.ok() ? 'ok' : 'http-error';
    } catch (error) {
      info.navigation = error?.name === 'TimeoutError' ? 'timeout' : 'failed';
    }
    // Existing app marks only; do not change the app or pass/fail criteria.
    await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0,
      null, { timeout: 7500 }).catch(() => {});
    const state = await page.evaluate((ids) => {
      const marks = window.__HYDRATION_HUD__?.spans;
      const spans = Object.fromEntries(ids.map((id) => {
        const found = Array.isArray(marks) ? marks.find((m) => m?.id === id) : undefined;
        return [id, !found ? 'not-seen' : found.error ? 'error' : Number.isFinite(found.end) ? 'complete' : 'pending'];
      }));
      return {
        finalHost: location.hostname === 'localhost' ? 'localhost' : location.hostname === '127.0.0.1' ? 'ip' : 'other',
        exactPath: location.pathname === '/analysis/dashboard', spans,
        msalSettled: window.__MSAL_REDIRECT_DONE__ === true, renderCalled: window.__APP_RENDERED__ === true,
        rootPopulated: Boolean(document.getElementById('root')?.firstElementChild),
        browserFcp: performance.getEntriesByName('first-contentful-paint').length > 0,
      };
    }, phases).catch(() => ({}));
    await pendingStack;
    return { ...info, ...state };
  } finally { await context.close(); }
}

async function run() {
  const req = createRequire(import.meta.url);
  const lhci = createRequire(req.resolve('@lhci/cli/package.json'));
  const { determineChromePath } = lhci('./src/utils.js');
  const executablePath = determineChromePath({});
  if (!executablePath) return { status: 'browser-not-found' };
  const { chromium } = req('@playwright/test');
  let browser;
  try {
    browser = await chromium.launch({ executablePath, headless: true, chromiumSandbox: true, timeout: 6500,
      args: ['--disable-background-networking', '--disable-sync', '--no-first-run'] });
  } catch { return { status: 'launch-failed' }; }
  try {
    return { status: 'observed', chrome: browser.version(),
      ip: await observe(browser, '127.0.0.1'), localhost: await observe(browser, 'localhost') };
  } finally { await browser.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await run().catch(() => ({ status: 'probe-failed' }));
  process.stdout.write(JSON.stringify(projectReport(report)) + '\n');
}
