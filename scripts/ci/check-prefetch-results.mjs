import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

const expected = new Map([['prefetch.navshell.spec.ts', 2], ['prefetch.viewport.spec.ts', 1]]);

const identities = [
  ['shell', 'prefetch.navshell.spec.ts', 'real navigation and the retired bindings exercise hover bundles and keyboard intent'],
  ['offline', 'prefetch.navshell.spec.ts', 'offline signal records no successful prefetch for the same configured link'],
  ['viewport', 'prefetch.viewport.spec.ts', 'viewport fires once for real schedules navigation and for the retired template binding'],
];
const states = new Set(['passed', 'failed', 'timedOut', 'skipped', 'interrupted']);

const allowedPhases = {
  shell: ['shell-open', 'shell-schedules-hover', 'schedules-href', 'schedules-pointer',
    'schedules-route-completion', 'schedules-forms-completion', 'schedules-overlay-completion',
    'schedules-route-hud', 'schedules-forms-hud', 'schedules-overlay-hud', 'schedules-hud-intent', 'shell-schedules-keyboard', 'shell-real-navigation', 'fixture-open',
    'fixture-dashboard-hover', 'fixture-dashboard-bundles', 'fixture-templates-hover', 'fixture-audit-keyboard'],
  offline: ['fixture-open', 'offline-negative', 'offline-online-positive'],
  viewport: [],
};
const allowedSignals = new Set(['module-http-504', 'module-http-error', 'span-absent', 'span-pending', 'span-complete', 'span-other']);

function collectCases(report) {
  const matches = new Map(identities.map(([id]) => [id, []]));
  function walk(node) {
    for (const spec of node?.specs ?? []) {
      const path = typeof spec?.file === 'string' ? basename(spec.file) : null;
      const key = identities.find(([, file, title]) => file === path && title === spec?.title)?.[0];
      if (key) matches.get(key).push(...(spec.tests ?? []));
    }
    for (const suite of node?.suites ?? []) walk(suite);
  }
  walk(report);
  return matches;
}

export function summarizePrefetchCases(report) {
  return Object.fromEntries([...collectCases(report)].map(([id, tests]) => {
    const status = tests[0]?.results?.at(-1)?.status;
    return [id, tests.length === 1 && states.has(status) ? status : 'unknown'];
  }));
}

const scheduleStatuses = new Set(['pending', 'completed', 'reused', 'error', 'aborted', 'skipped', 'other']);
const moduleResponses = new Set(['module-http-504', 'module-http-error']);
const fixedList = (items, allowed) => Array.isArray(items) ? [...new Set(items.filter(value => allowed.has(value)))] : [];

function scheduleEvidence(annotations) {
  const raw = annotations.find((item) => item.type === 'schedules-evidence')?.description;
  if (typeof raw !== 'string' || raw.length > 2_048) return null;
  try {
    const data = JSON.parse(raw);
    if (typeof data?.entered !== 'boolean') return null;
    return {
      entered: data.entered,
      route: fixedList(data.route, scheduleStatuses),
      forms: fixedList(data.forms, scheduleStatuses),
      overlay: fixedList(data.overlay, scheduleStatuses),
      moduleResponses: fixedList(data.moduleResponses, moduleResponses),
    };
  } catch {
    return null;
  }
}

export function summarizePrefetchPhases(report) {
  return Object.fromEntries([...collectCases(report)].map(([id, tests]) => {
    if (tests.length !== 1 || tests[0]?.results?.length !== 1) return [id, null];
    const result = tests[0].results[0];
    if (!['failed', 'timedOut', 'interrupted'].includes(result.status)) return [id, null];
    const annotations = result.annotations ?? tests[0].annotations ?? [];
    const phase = annotations.filter((a) => a.type === 'fast-prefetch-phase').at(-1)?.description;
    const signals = annotations.filter((a) => a.type === 'fast-prefetch-signal' && allowedSignals.has(a.description))
      .map((a) => a.description);
    const safePhase = allowedPhases[id].includes(phase) ? phase : 'unknown';
    const schedules = id === 'shell' && safePhase.startsWith('schedules-') ? scheduleEvidence(annotations) : null;
    return [id, { phase: safePhase, signals: [...new Set(signals)], ...(schedules ? { schedules } : {}) }];
  }));
}

export function validatePrefetchResults(value, exit) {
  const files = new Map();
  function visit(suite) {
    for (const spec of suite.specs ?? []) {
      const file = basename(spec.file);
      files.set(file, [...(files.get(file) ?? []), ...(spec.tests ?? [])]);
    }
    for (const child of suite.suites ?? []) visit(child);
  }
  for (const suite of value?.suites ?? []) visit(suite);
  const counts = Object.fromEntries(['expected', 'unexpected', 'skipped', 'flaky'].map((key) => {
    const count = value?.stats?.[key];
    return [key, Number.isSafeInteger(count) && count >= 0 ? count : null];
  }));
  const pass = exit === 0 && value?.errors?.length === 0 &&
    counts.expected === 3 && counts.unexpected === 0 && counts.skipped === 0 && counts.flaky === 0 &&
    files.size === expected.size && [...expected].every(([file, n]) =>
      files.get(file)?.length === n && files.get(file).every((test) => test.expectedStatus === 'passed' &&
        test.status === 'expected' && test.results?.length === 1 && test.results[0].status === 'passed'));
  return { pass, ...counts };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let result;
  let cases;
  let phases;
  try {
    const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    result = validatePrefetchResults(report, Number(process.argv[3]));
    cases = summarizePrefetchCases(report);
    phases = summarizePrefetchPhases(report);
  } catch {
    console.log('FAST_PREFETCH_REPORT_INVALID');
    process.exit(1);
  }
  console.log('FAST_PREFETCH ' + JSON.stringify(result));
  console.log('FAST_PREFETCH_CASES ' + JSON.stringify(cases));
  console.log('FAST_PREFETCH_PHASES ' + JSON.stringify(phases));
  if (phases.shell) {
    console.log('FAST_PREFETCH_SHELL_PHASE ' + phases.shell.phase);
    for (const signal of phases.shell.signals) console.log('FAST_PREFETCH_SHELL_SIGNAL ' + signal);
    const schedules = phases.shell.schedules;
    if (schedules) {
      console.log('FAST_PREFETCH_SHELL_POINTER ' + schedules.entered);
      for (const key of ['route', 'forms', 'overlay']) {
        for (const status of schedules[key]) console.log('FAST_PREFETCH_SHELL_SPAN ' + key + ' ' + status);
      }
      for (const response of schedules.moduleResponses) console.log('FAST_PREFETCH_SHELL_MODULE ' + response);
    }
  }
  if (phases.offline) {
    console.log('FAST_PREFETCH_OFFLINE_PHASE ' + phases.offline.phase);
    for (const signal of phases.offline.signals) console.log('FAST_PREFETCH_OFFLINE_SIGNAL ' + signal);
  }
  if (!result.pass) process.exit(1);
}
