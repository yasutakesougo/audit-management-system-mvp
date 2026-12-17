/**
 * SharePoint Fetch — HTTP fetch + retry + mock logic
 *
 * Extracted from spClient.ts createSpClient() for single-responsibility.
 * This module exports a factory `createSpFetch` that returns an `spFetch` function.
 */

import { isDebugFlag } from '@/lib/debugFlag';
import { getDiagnosticReadonlyBoundary, getDiagnosticReadonlyBoundaryEpoch, isReadonlyHttpMethod, DIAGNOSTIC_READONLY_PROXY_HEADER, DiagnosticReadonlyTransportUnsupportedError } from '@/lib/diagnosticReadonly';
import { auditLog } from '@/lib/debugLogger';
import type { EnvRecord } from '@/lib/env';
import { isE2eMsalMockEnabled, readBool, shouldSkipLogin, skipSharePoint } from '@/lib/env';
import { AuthRequiredError } from '@/lib/errors';
import { startFetchSpan } from '@/telemetry/fetchSpan';
import { raiseHttpError } from './helpers';
import type { SpClientOptions } from './types';
import { spTelemetryStore, type SpFetchTelemetryEvent, type SpMetric } from '@/lib/telemetry/spTelemetryStore';
import {
  createSpProxyDiagnosticId,
  isSpProxyCorrelationEnabled,
  recordSpProxyCorrelation,
  type SpProxyFailureClass,
  type SpProxyRetryClass,
} from '@/lib/telemetry/spProxyCorrelation';

export type SpLane = 'read' | 'write' | 'provisioning';

export function resolveLane(path: string, method: string): SpLane {
  const upperMethod = method.toUpperCase();
  const normalized = path.toLowerCase();

  const isProvisioning =
    normalized.includes('/fields/createfieldasxml') ||
    (normalized.endsWith('/lists') && upperMethod === 'POST') ||
    normalized.includes('/fields/addfield') ||
    normalized.includes('/contenttypes');

  if (isProvisioning) return 'provisioning';

  const isWrite =
    ['POST', 'PUT', 'PATCH', 'MERGE', 'DELETE'].includes(upperMethod) ||
    normalized.includes('/$batch');

  return isWrite ? 'write' : 'read';
}

// ─── Dependencies injected from createSpClient ──────────────────────────────

export type SpFetchDeps = {
  acquireToken: () => Promise<string | null>;
  baseUrl: string;
  config: EnvRecord;
  retrySettings: { maxAttempts: number; baseDelay: number; capDelay: number };
  debugEnabled: boolean;
  spSiteLegacy: string;
  onRetry?: SpClientOptions['onRetry'];
  /**
   * true (default): !response.ok 時に raiseHttpError で例外を投げる
   * false: Response をそのまま返す（互換レイヤー用）
   */
  throwOnError?: boolean;
};

// ─── normalizePath (extracted as standalone) ────────────────────────────────

export function createNormalizePath(
  config: EnvRecord,
  spSiteLegacy: string,
  baseUrl: string,
) {
  const baseUrlInfo = baseUrl ? new URL(baseUrl) : null;

  return function normalizePath(value: string): string {
    if (!value) return value;
    const siteUrl = String(config.VITE_SP_SITE_URL ?? '');
    const siteRelative = String(config.VITE_SP_SITE_RELATIVE ?? '');
    const resource = String(config.VITE_SP_RESOURCE ?? '');
    const interpolated = value
      .replace('{SP_SITE_URL}', siteUrl)
      .replace('{SP_SITE}', spSiteLegacy || siteRelative)
      .replace('{SP_RESOURCE}', resource);

    if (!baseUrlInfo) return interpolated;
    if (/^https?:\/\//i.test(interpolated)) {
      try {
        const target = new URL(interpolated);
        if (target.origin === baseUrlInfo.origin) {
          const basePath = baseUrlInfo.pathname.replace(/\/+$|$/u, '');
          const fullPath = `${target.pathname}${target.search}`;
          if (fullPath.startsWith(basePath)) {
            const slice = fullPath.slice(basePath.length);
            return slice.startsWith('/') ? slice : `/${slice}`;
          }
          return `${target.pathname}${target.search}`;
        }
        return interpolated;
      } catch {
        return interpolated;
      }
    }
    return interpolated.startsWith('/') ? interpolated : `/${interpolated}`;
  };
}

// ─── Concurrency Limiter (Semaphore) ────────────────────────────────────────
class Semaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async acquire(): Promise<() => void> {
    if (this.active < this.limit) {
      this.active += 1;
      return () => this.release();
    }

    return new Promise<() => void>((resolve) => {
      this.queue.push(() => {
        this.active += 1;
        resolve(() => this.release());
      });
    });
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.queue.shift();
    if (next) next();
  }
}

// ─── Internal helpers ───────────────────────────────────────────────────────

function isAbortError(e: unknown): boolean {
  if (e instanceof DOMException && e.name === 'AbortError') return true;
  return typeof e === 'object' && e !== null && 'name' in e && (e as { name: string }).name === 'AbortError';
}

function toHeaders(input?: HeadersInit): Headers {
  const h = new Headers();
  if (!input) return h;

  const isInvalidValue = (v: unknown): boolean => {
    if (v === undefined || v === null) return true;
    const str = `${v}`.trim();
    if (str === '') return true;
    if (str.toLowerCase() === 'undefined' || str.toLowerCase() === 'null') return true;
    return false;
  };

  if (input instanceof Headers) {
    input.forEach((v, k) => { if (!isInvalidValue(v)) h.set(k, `${v}`); });
    return h;
  }
  if (Array.isArray(input)) {
    for (const [k, v] of input) { if (!isInvalidValue(v)) h.set(k, `${v}`); }
    return h;
  }
  for (const [k, v] of Object.entries(input)) { if (!isInvalidValue(v)) h.set(k, `${v}`); }
  return h;
}

function parseRetryAfterMs(response: Response): number | undefined {
  const raw = response.headers.get('Retry-After');
  if (!raw) return undefined;

  const seconds = Number(raw);
  if (!Number.isNaN(seconds)) {
    return Math.max(0, seconds * 1000);
  }

  const date = Date.parse(raw);
  if (!Number.isNaN(date)) {
    return Math.max(0, date - Date.now());
  }

  return undefined;
}

function jitter(ms: number): number {
  const ratio = 0.2; // ±20%
  const delta = ms * ratio;
  return Math.max(0, Math.round(ms - delta + Math.random() * delta * 2));
}

function computeBackoffMs(
  attempt: number,
  baseRetryDelayMs: number,
  maxRetryDelayMs: number,
  retryAfterMs?: number,
): number {
  if (retryAfterMs && retryAfterMs > 0) {
    // Respect server's Retry-After explicitly, don't cap it with maxRetryDelayMs
    // unless it's extremely large (e.g. > 1 hour)
    return Math.min(retryAfterMs, 3600 * 1000);
  }

  const exp = baseRetryDelayMs * 2 ** Math.max(0, attempt - 1);
  return Math.min(jitter(exp), maxRetryDelayMs);
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

function isThrottleRedirect(url: unknown): boolean {
  return typeof url === 'string' && url.includes('/_layouts/15/Throttle.htm');
}

function isLikelyCorsOrRedirectFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const message = error.message.toLowerCase();
  return (
    message.includes('failed to fetch') ||
    message.includes('networkerror') ||
    message.includes('cors')
  );
}

function correlationRetryClassForStatus(status?: number): SpProxyRetryClass {
  if (status === 408) return 'timeout';
  if (status === 429) return 'throttle';
  if (status !== undefined && [500, 502, 503, 504].includes(status)) return 'server';
  return 'none';
}

function correlationFailureClass(error: unknown): SpProxyFailureClass {
  if (error instanceof SpThrottleRedirectError) return 'throttle_redirect';
  if (isAbortError(error)) return 'abort';
  if (isLikelyCorsOrRedirectFailure(error)) return 'cors_redirect';
  if (error instanceof Error || error instanceof TypeError) return 'network';
  return 'unknown';
}

export class SpThrottleRedirectError extends Error {
  constructor(public readonly responseUrl: string) {
    super('[SharePoint] Throttled: redirected to Throttle.htm. Retry stopped to avoid request storm.');
    this.name = 'SpThrottleRedirectError';
  }
}

export function isSharePointThrottleError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof SpThrottleRedirectError) return true;
  if (!(error instanceof Error)) return false;
  const message = `${error.name} ${error.message}`.toLowerCase();
  return (
    message.includes('spthrottleredirecterror') ||
    message.includes('throttle.htm') ||
    message.includes('throttled') ||
    message.includes('failed to fetch') ||
    message.includes('networkerror') ||
    message.includes('cors')
  );
}

const THROTTLE_CIRCUIT_BREAKER_MS = 30_000;

let throttleCircuitOpenUntil = 0;
let throttleCircuitOpenedAt = 0;

export function isThrottleCircuitOpen(now = Date.now()): boolean {
  return throttleCircuitOpenUntil > now;
}

export function openThrottleCircuit(now = Date.now()): void {
  if (throttleCircuitOpenUntil <= now) {
    throttleCircuitOpenedAt = now;
  }
  throttleCircuitOpenUntil = Math.max(
    throttleCircuitOpenUntil,
    now + THROTTLE_CIRCUIT_BREAKER_MS,
  );
}

export function getSharePointThrottleCircuitBreakerState(now = Date.now()): {
  isOpen: boolean;
  openUntil: number;
  openedAt: number;
  remainingMs: number;
} {
  const isOpen = throttleCircuitOpenUntil > now;
  const remainingMs = isOpen ? Math.max(0, throttleCircuitOpenUntil - now) : 0;
  return {
    isOpen,
    openUntil: throttleCircuitOpenUntil,
    openedAt: throttleCircuitOpenedAt,
    remainingMs,
  };
}

export function __clearSharePointThrottleCircuitBreakerForTests(): void {
  throttleCircuitOpenUntil = 0;
  throttleCircuitOpenedAt = 0;
}

export function __getSharePointThrottleCircuitBreakerStateForTests(): { openUntil: number; isOpen: boolean } {
  return {
    openUntil: throttleCircuitOpenUntil,
    isOpen: isThrottleCircuitOpen(),
  };
}

let hasWarnedThrottleRedirect = false;
let hasWarnedCorsOrRedirectFailure = false;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();

  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    };

    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}


// ─── Factory ────────────────────────────────────────────────────────────────

export function createSpFetch(deps: SpFetchDeps) {
  const { acquireToken, baseUrl, config, retrySettings, debugEnabled, onRetry, throwOnError = true } = deps;
  const _e2eMsalMockFlag = config.VITE_E2E_MSAL_MOCK;
  const tokenMetricsCarrier = globalThis as { __TOKEN_METRICS__?: Record<string, unknown> };

  const dbg = (event: string, data?: Record<string, unknown>) => { auditLog.debug('sp', event, data); };

  const recordTelemetry = (event: SpFetchTelemetryEvent, payload: Omit<SpMetric, 'timestamp' | 'event'>) => {
    auditLog.debug(event, payload);
    spTelemetryStore.record(event, payload);
  };

  const readLane = new Semaphore(5);
  const writeLane = new Semaphore(2);
  const provisionLane = new Semaphore(1);
  const inflightGets = new Map<string, Promise<Response>>();

  const resolveDirectUrl = (targetPath: string) => {
    if (/^https?:\/\//i.test(targetPath)) return targetPath;
    const base = baseUrl.replace(/\/+$/, '');
    const path = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
    return `${base}${path}`;
  };

  const resolveUrl = (targetPath: string, diagnosticReadonly: boolean) => {
    const directUrl = resolveDirectUrl(targetPath);
    if (diagnosticReadonly) {
      return `/api/sp-proxy-readonly?url=${encodeURIComponent(directUrl)}`;
    }
    if (!readBool('VITE_SP_USE_PROXY', false, config)) {
      return directUrl;
    }
    return `/api/sp-proxy?url=${encodeURIComponent(directUrl)}`;
  };

  return async function spFetch(path: string, init: import('./types').SpRequestInit = {}): Promise<Response> {
    // Pin the boundary before auth/retries, including requests spanning navigation.
    let diagnosticReadonly = false;
    const initialBoundaryEpoch = getDiagnosticReadonlyBoundaryEpoch();
    const enforceReadonlyBoundary = () => {
      diagnosticReadonly ||= getDiagnosticReadonlyBoundary() || getDiagnosticReadonlyBoundaryEpoch() !== initialBoundaryEpoch;
      if (diagnosticReadonly && (!isReadonlyHttpMethod(init.method ?? 'GET') || new Headers(init.headers).has('x-http-method'))) {
        throw new Error('DIAGNOSTIC_READ_ONLY');
      }
    };
    enforceReadonlyBoundary();
    if (isThrottleCircuitOpen()) {
      throw new SpThrottleRedirectError(
        '[SharePoint] Throttled: circuit breaker is open. Request suppressed to avoid request storm.'
      );
    }
    const spOptions = init.spOptions || {};
    const resolvedPath = path; // normalizePath is applied BEFORE calling spFetch by createSpClient
    const method = (init.method ?? 'GET').toUpperCase();

    // Mock decision
    const isE2EWithMsalMock = isE2eMsalMockEnabled(config);
    // VITE_SKIP_SHAREPOINT=1 (skipSharePoint) should always trigger mock, even in E2E
    const shouldMock = skipSharePoint(config) || (!isE2EWithMsalMock && (!baseUrl || baseUrl === '' || shouldSkipLogin(config)));
    const AUDIT_DEBUG = isDebugFlag(config.VITE_AUDIT_DEBUG);

    if (AUDIT_DEBUG || isE2EWithMsalMock) {
      auditLog.debug('sp:fetch', 'request', {
        path: resolvedPath.substring(0, 80),
        method: method,
        isE2EWithMsalMock,
        shouldMock,
        baseUrl: baseUrl ? `${baseUrl.substring(0, 40)}...` : '(empty)',
      });
    }

    // Dev / demo / skip-login mock responses (スパン不要)
    if (shouldMock) {
      if (AUDIT_DEBUG) {
        auditLog.debug('sp:mock', 'mock_response', { method: method, path: resolvedPath });
      }
      const mockResponse = (data: unknown, status = 200) => {
        const response = new Response(JSON.stringify(data), {
          status,
          statusText: status === 200 ? 'OK' : 'Error',
          headers: { 'Content-Type': 'application/json', 'ETag': 'W/"1"' },
        });
        return Promise.resolve(response);
      };

      if (resolvedPath.includes('/currentuser')) {
        return mockResponse({ Id: 1, Title: 'Development User', LoginName: 'dev@example.com' });
      }
      if (resolvedPath.includes('/lists/getbytitle') && resolvedPath.includes('/items')) {
        return mockResponse({ value: [] });
      }
      if (resolvedPath.includes('/lists/getbytitle')) {
        return mockResponse({ Id: 'mock-list-id', Title: 'Mock List' });
      }
      if (resolvedPath.includes('/lists')) {
        return mockResponse({ value: [] });
      }
      return mockResponse({ value: [] });
    }

    // ── Real fetch ──
    const requestHeaders = toHeaders(init.headers);
    const rawAccept = requestHeaders.get('Accept')?.trim();
    const normalizedAccept =
      !rawAccept || rawAccept === '*/*' || rawAccept.toLowerCase() === 'undefined'
        ? 'application/json;odata=nometadata'
        : rawAccept.toLowerCase();
    const canCoalesce =
      method === 'GET' &&
      !init.signal &&
      !spOptions.skipRetry &&
      spOptions.retries === undefined;

    const executeRealFetch = async (): Promise<Response> => {
      const skipAuthCheck = shouldSkipLogin(config) || isE2eMsalMockEnabled(config);
      let initialToken: string | null = null;
      let refreshed = false; // Track to prevent infinite refresh loops or multiple calls per request

      if (!skipAuthCheck) {
        initialToken = await acquireToken();
        if (!initialToken) throw new AuthRequiredError();
      }
    
      if (debugEnabled && tokenMetricsCarrier.__TOKEN_METRICS__) {
        dbg('token metrics snapshot', tokenMetricsCarrier.__TOKEN_METRICS__);
      }

      let url = resolveUrl(resolvedPath, diagnosticReadonly);
      const isProxyRequest = url.startsWith('/api/sp-proxy');
      const correlationEnabled = isProxyRequest && isSpProxyCorrelationEnabled(config);
      const diagnosticId = correlationEnabled ? createSpProxyDiagnosticId() : undefined;
      const queuedAt = Date.now();

      // Observability span
      const span = startFetchSpan({ layer: 'sp', method, path: resolvedPath });

      const isUpdate = ['POST', 'PUT', 'PATCH', 'MERGE', 'DELETE'].includes(method);
      const skipRetry = spOptions.skipRetry ?? false;
    
      const lane = resolveLane(url, method);
      const effectiveRetries =
        lane === 'provisioning'
          ? 0
          : (spOptions.retries ?? retrySettings.maxAttempts - 1);
    
      const maxRetries = effectiveRetries;
      const baseDelay = retrySettings.baseDelay;
      const capDelay = retrySettings.capDelay;
    
      // Default 30s timeout only if no signal is provided by the caller
      // Reverting to more stable version: only use signal if provided.
      // If we want a default timeout, it should be handled by the caller or a higher layer.
      const mergedSignal = init.signal ?? undefined;

      const release =
        lane === 'provisioning'
          ? await provisionLane.acquire()
          : lane === 'write'
          ? await writeLane.acquire()
          : await readLane.acquire();

      try {
      const startedAt = Date.now();
      const queuedMs = startedAt - queuedAt;

      recordTelemetry('sp:request_start', { url: url.split('?')[0], method, lane, queuedMs });
      recordSpProxyCorrelation({
        diagnosticId,
        event: 'request_start',
        occurredAt: new Date().toISOString(),
        method,
        targetPath: resolvedPath,
      }, config);

      for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
        const attemptStartedAt = Date.now();
        
        let token = initialToken;
        if (!token && !skipAuthCheck) {
          token = await acquireToken();
          if (!token) throw new AuthRequiredError();
        }

        const headers = toHeaders(init.headers);
        if (token) headers.set('Authorization', `Bearer ${token}`);
        if (diagnosticId) headers.set('X-SP-Diagnostic-ID', diagnosticId);

        if (isUpdate) {
          const accept = headers.get('Accept');
          if (!accept || !accept.trim() || accept.trim().toLowerCase() === 'undefined') {
            headers.set('Accept', 'application/json;odata=nometadata');
          }
          const contentType = headers.get('Content-Type');
          if (!contentType || !contentType.trim() || contentType.trim().toLowerCase() === 'undefined') {
            headers.set('Content-Type', 'application/json;odata=nometadata');
          }
          // Force OData 3.0 to avoid issues per user's strict instruction
          if (!headers.has('OData-Version')) {
            headers.set('OData-Version', '3.0');
          }
        } else {
          const currentAccept = headers.get('Accept');
          if (!currentAccept || currentAccept.trim() === '' || currentAccept.trim() === '*/*') {
            headers.set('Accept', 'application/json;odata=nometadata');
          }
        }

        // Auth, queueing or retry delays may span a route transition. Reject
        // writes outside the retry catch, so a boundary rejection never retries.
        enforceReadonlyBoundary();
        url = resolveUrl(resolvedPath, diagnosticReadonly);

        try {
          // eslint-disable-next-line no-restricted-globals
          const response = await fetch(url, { ...init, headers, signal: mergedSignal });
          if (diagnosticReadonly && response.headers.get(DIAGNOSTIC_READONLY_PROXY_HEADER) !== '1') {
            throw new DiagnosticReadonlyTransportUnsupportedError();
          }

          // After the browser follows redirects naturally, check the final URL
          // for SharePoint throttle indicators. This is safe in both dev (Vite proxy)
          // and production (direct CORS) modes because the browser transparently
          // follows the 302 and we inspect the landing page URL.
          if (isThrottleRedirect(response.url)) {
            const responseUrl = (typeof response.url === 'string' && response.url) ? response.url : url;
            if (!hasWarnedThrottleRedirect) {
              hasWarnedThrottleRedirect = true;
              auditLog.warn('sp:fetch', 'throttle_redirect_detected_retry_stopped', {
                url: responseUrl.split('?')[0],
                method,
                lane,
              });
            }
            openThrottleCircuit();
            throw new SpThrottleRedirectError(responseUrl);
          }

          const retryAfterMs = parseRetryAfterMs(response);

          recordSpProxyCorrelation({
            diagnosticId,
            event: 'http_response',
            occurredAt: new Date().toISOString(),
            method,
            targetPath: resolvedPath,
            status: response.status,
            safeErrorCode: response.ok ? 'ok' : `http_${response.status}`,
            failureClass: 'http',
            retryClass: correlationRetryClassForStatus(response.status),
            retryable: !skipRetry && isRetryableStatus(response.status),
            durationMs: Date.now() - attemptStartedAt,
          }, config);

          if (response.ok) {
            recordTelemetry('sp:request_end', {
              url: url.split('?')[0],
              method,
              lane,
              status: response.status,
              attempt,
              queuedMs,
              durationMs: Date.now() - attemptStartedAt,
            });
            span.succeed(response.status, attempt - 1);
            return response;
          }

          let retryable = !skipRetry && isRetryableStatus(response.status);
          
          if (isUpdate && retryable && response.status !== 429 && response.status !== 503) {
             // For update methods, be conservative: only retry 429 and 503 by default unless explicitly skipping
             retryable = false;
          }

          if (retryable && attempt <= maxRetries) {
            let delayMs = computeBackoffMs(attempt, baseDelay, capDelay, retryAfterMs);

            if (response.status === 429) {
              // Forced backoff for 429 incidents as requested (1s per retry count)
              const forcedDelay = 1000 * attempt;
              delayMs = Math.max(delayMs, forcedDelay);

              recordTelemetry('sp:throttled', {
                url: url.split('?')[0],
                method,
                lane,
                status: response.status,
                attempt,
                retryAfterMs: delayMs,
                durationMs: Date.now() - attemptStartedAt,
              });
            }

            recordTelemetry('sp:retry', {
              url: url.split('?')[0],
              method,
              lane,
              status: response.status,
              attempt,
              retryAfterMs: delayMs,
              durationMs: Date.now() - attemptStartedAt,
            });

            recordSpProxyCorrelation({
              diagnosticId,
              event: 'retry',
              occurredAt: new Date().toISOString(),
              method,
              targetPath: resolvedPath,
              status: response.status,
              safeErrorCode: `http_${response.status}`,
              failureClass: 'http',
              retryClass: correlationRetryClassForStatus(response.status),
              retryable: true,
              durationMs: Date.now() - attemptStartedAt,
            }, config);

            if (onRetry) {
              const reason = response.status === 429 ? 'throttle' : 'server';
              try { onRetry(response, { attempt, status: response.status, reason, delayMs }); }
              catch (e) { auditLog.debug('sp:retry', 'callback_failed', { error: String(e) }); }
            }

            await sleep(delayMs, mergedSignal);
            continue;
          }

          // 401/403 Token Refresh logic from original code
          if (!response.ok && (response.status === 401 || response.status === 403) && !refreshed) {
            if (!skipAuthCheck) {
              const token2 = await acquireToken();
              refreshed = true;
              if (token2 && token2 !== initialToken) {
                initialToken = token2; // Set for next loop, immediately retry
                continue;
              }
            }
          }

          // Fall through: max retries reached or non-retryable response
          recordTelemetry('sp:request_failed', {
            url: url.split('?')[0],
            method,
            lane,
            status: response.status,
            attempt,
            durationMs: Date.now() - attemptStartedAt,
          });
          span.fail(response.status, 'SpHttpError', attempt - 1);

          if (throwOnError) {
             await raiseHttpError(response, { url, method, diagnosticId, spOptions });
          }
          return response;

        } catch (error) {
          // If the error already has a status, it was thrown by raiseHttpError
          // and should NOT be retried here (as it would be treated as a network error).
          if (error instanceof DiagnosticReadonlyTransportUnsupportedError) {
            span.error('DiagnosticReadonlyTransportUnsupported', attempt - 1);
            throw error;
          }
          if (error && typeof error === 'object' && 'status' in error) {
            throw error;
          }

          if (error instanceof SpThrottleRedirectError) {
            recordTelemetry('sp:request_failed', {
              url: url.split('?')[0],
              method,
              lane,
              attempt,
              durationMs: Date.now() - attemptStartedAt,
              message: error.message,
            });
            recordSpProxyCorrelation({
              diagnosticId,
              event: 'non_http_failure',
              occurredAt: new Date().toISOString(),
              method,
              targetPath: resolvedPath,
              safeErrorCode: 'throttle_redirect',
              failureClass: correlationFailureClass(error),
              retryClass: 'throttle',
              retryable: false,
              durationMs: Date.now() - attemptStartedAt,
            }, config);
            span.error('SpThrottleRedirectError', attempt - 1);
            throw error;
          }

          if (isAbortError(error)) {
            recordTelemetry('sp:request_failed', {
              url: url.split('?')[0],
              method,
              lane,
              attempt,
              durationMs: Date.now() - attemptStartedAt,
              message: 'aborted',
            });
            recordSpProxyCorrelation({
              diagnosticId,
              event: 'non_http_failure',
              occurredAt: new Date().toISOString(),
              method,
              targetPath: resolvedPath,
              safeErrorCode: 'aborted',
              failureClass: correlationFailureClass(error),
              retryClass: 'timeout',
              retryable: false,
              durationMs: Date.now() - attemptStartedAt,
            }, config);
            span.error('AbortError', attempt - 1);
            throw error;
          }

          const retryableNetwork = !isLikelyCorsOrRedirectFailure(error);
          if (!retryableNetwork) {
            // CORS / redirect failure is the primary signal for SharePoint
            // throttle redirects (302 → Throttle.htm without CORS headers).
            // Wrap as SpThrottleRedirectError to stop retries and surface
            // the issue clearly to the UI layer.
            if (!hasWarnedCorsOrRedirectFailure) {
              hasWarnedCorsOrRedirectFailure = true;
              auditLog.warn('sp:fetch', 'cors_or_redirect_failure_retry_stopped', {
                method,
                lane,
                message: error instanceof Error ? error.message : 'NetworkError',
              });
            }
            recordTelemetry('sp:request_failed', {
              url: url.split('?')[0],
              method,
              lane,
              attempt,
              durationMs: Date.now() - attemptStartedAt,
              message: error instanceof Error ? error.message : 'NetworkError',
            });
            recordSpProxyCorrelation({
              diagnosticId,
              event: 'non_http_failure',
              occurredAt: new Date().toISOString(),
              method,
              targetPath: resolvedPath,
              safeErrorCode: 'cors_or_redirect_failure',
              failureClass: correlationFailureClass(error),
              retryClass: 'throttle',
              retryable: false,
              durationMs: Date.now() - attemptStartedAt,
            }, config);
            span.error('SpThrottleRedirectError', attempt - 1);
            openThrottleCircuit();
            throw new SpThrottleRedirectError(url);
          }

          const retryable = !skipRetry && attempt <= maxRetries;
          if (retryable) {
            const delayMs = computeBackoffMs(attempt, baseDelay, capDelay);
            recordTelemetry('sp:retry', {
              url: url.split('?')[0],
              method,
              lane,
              attempt,
              retryAfterMs: delayMs,
              durationMs: Date.now() - attemptStartedAt,
              message: error instanceof Error ? error.message : 'NetworkError',
            });
            recordSpProxyCorrelation({
              diagnosticId,
              event: 'retry',
              occurredAt: new Date().toISOString(),
              method,
              targetPath: resolvedPath,
              safeErrorCode: 'network_error',
              failureClass: correlationFailureClass(error),
              retryClass: 'network',
              retryable: true,
              durationMs: Date.now() - attemptStartedAt,
            }, config);
            await sleep(delayMs, mergedSignal);
            continue;
          }

          recordTelemetry('sp:request_failed', {
            url: url.split('?')[0],
            method,
            lane,
            attempt,
            durationMs: Date.now() - attemptStartedAt,
            message: error instanceof Error ? error.message : 'NetworkError',
          });
          recordSpProxyCorrelation({
            diagnosticId,
            event: 'non_http_failure',
            occurredAt: new Date().toISOString(),
            method,
            targetPath: resolvedPath,
            safeErrorCode: 'network_error',
            failureClass: correlationFailureClass(error),
            retryClass: 'network',
            retryable: false,
            durationMs: Date.now() - attemptStartedAt,
          }, config);
          span.error('NetworkError', attempt - 1);
          throw error;
        }
      }

        throw new Error(`Unreachable retry loop exit: ${url}`);
      } finally {
        release();
      }
    };

    if (!canCoalesce) {
      return executeRealFetch();
    }

    const cloneIfPossible = (res: Response): Response =>
      typeof res.clone === 'function' ? res.clone() : res;

    const coalesceKey = `${diagnosticReadonly ? 'ro' : 'rw'}:${resolveUrl(resolvedPath, diagnosticReadonly)}:${normalizedAccept}`;
    const existing = inflightGets.get(coalesceKey);
    if (existing) {
      const sharedResponse = await existing;
      enforceReadonlyBoundary();
      return cloneIfPossible(sharedResponse);
    }

    const requestPromise = executeRealFetch().finally(() => {
      inflightGets.delete(coalesceKey);
    });
    inflightGets.set(coalesceKey, requestPromise);
    const sharedResponse = await requestPromise;
    return cloneIfPossible(sharedResponse);
  };
}
