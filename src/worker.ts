/**
 * Cloudflare Workers custom handler for Assets
 * SPA fallback + COOP header for MSAL popup authentication
 */

import { isReadonlyHttpMethod, DIAGNOSTIC_READONLY_PROXY_HEADER } from './lib/diagnosticReadonly';

interface Env {
  ASSETS: {
    fetch: (request: Request) => Promise<Response>;
  };
  VITE_SP_RESOURCE?: string;
  VITE_SP_SITE_RELATIVE?: string;
  VITE_SKIP_PROVISIONING?: string;
  VITE_SP_LIST_BILLING_ORDERS?: string;
  VITE_SP_LIST_BILLING_ORDERS_SITE_RELATIVE?: string;
  /** Client-side correlation flag. Safe non-secret runtime setting. */
  VITE_SP_PROXY_CORRELATION?: string;
  /** Server-only, opt-in proxy diagnostics. Never injected into client runtime. */
  SP_PROXY_DIAGNOSTICS?: string;
  ALLOWED_TENANT_ID?: string;
  ORG_ID_OVERRIDE?: string;
  GOOGLE_SERVICE_ACCOUNT_JSON?: string;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_SERVICE_ACCOUNT_EMAIL?: string;
  FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY?: string;
}

type GraphMeResponse = {
  id?: string;
  displayName?: string;
  userPrincipalName?: string;
};

type AccessTokenClaims = {
  tid?: string;
  oid?: string;
  name?: string;
  preferred_username?: string;
};

type ServiceAccountConfig = {
  projectId: string;
  clientEmail: string;
  privateKey: string;
};

const injectRuntimeEnvScript = (html: string, runtimeEnv: Record<string, string>): string => {
  const payload = JSON.stringify(runtimeEnv)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

  const script = `<script>window.__ENV__=Object.assign({},window.__ENV__||{},${payload});</script>`;
  if (html.includes('</head>')) {
    return html.replace('</head>', `${script}</head>`);
  }
  if (html.includes('</body>')) {
    return html.replace('</body>', `${script}</body>`);
  }
  return `${script}${html}`;
};

const RUNTIME_ENV_ALLOWLIST = new Set([
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
  'VITE_FIREBASE_AUTH_MODE',
  'VITE_FIREBASE_TOKEN_EXCHANGE_URL',
  'VITE_FIREBASE_AUTH_ALLOW_ANON_FALLBACK',
  'VITE_SCHEDULE_ADMINS_GROUP_ID',
  'VITE_AAD_RECEPTION_GROUP_ID',
  'VITE_RECEPTION_GROUP_ID',
  'VITE_AAD_ADMIN_GROUP_ID',
  'VITE_ADMIN_GROUP_ID',
  'VITE_FEATURE_TODAY_OPS',
  'VITE_FEATURE_TODAY_LITE_UI',
  'VITE_SP_RESOURCE',
  'VITE_SP_SITE_RELATIVE',
  'VITE_SKIP_PROVISIONING',
  'VITE_SP_USE_PROXY',
  'VITE_SP_PROXY_CORRELATION',
  'VITE_SP_LIST_BILLING_ORDERS',
  'VITE_SP_LIST_BILLING_ORDERS_SITE_RELATIVE',
]);

const pickRuntimeEnvFromBindings = (env: Env): Record<string, string> => {
  const runtimeEnv: Record<string, string> = {};
  const bindings = env as unknown as Record<string, unknown>;

  for (const [key, value] of Object.entries(bindings)) {
    if (!RUNTIME_ENV_ALLOWLIST.has(key)) continue;
    if (typeof value !== 'string') continue;
    runtimeEnv[key] = value;
  }

  return runtimeEnv;
};

const jsonResponse = (status: number, payload: unknown): Response => {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'Cache-Control': 'no-store',
    },
  });
};

const toBase64Url = (value: string | ArrayBuffer): string => {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value);
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });

  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
};

const decodeBase64UrlJson = <T>(segment: string): T => {
  const normalized = segment
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const padded = normalized + '==='.slice((normalized.length + 3) % 4);
  const decoded = atob(padded);
  return JSON.parse(decoded) as T;
};

const decodeJwtPayload = (token: string): AccessTokenClaims => {
  const parts = token.split('.');
  if (parts.length < 2) {
    throw new Error('invalid JWT format');
  }
  return decodeBase64UrlJson<AccessTokenClaims>(parts[1]);
};

const fetchGraphMe = async (accessToken: string): Promise<GraphMeResponse> => {
  const response = await fetch('https://graph.microsoft.com/v1.0/me?$select=id,displayName,userPrincipalName', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    throw new Error(`graph /me failed: ${response.status}`);
  }

  return (await response.json()) as GraphMeResponse;
};

const normalizePrivateKey = (value: string): string => {
  return value.replace(/\\n/g, '\n');
};

const resolveServiceAccountConfig = (env: Env): ServiceAccountConfig => {
  if (env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    const parsed = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON) as {
      project_id?: string;
      client_email?: string;
      private_key?: string;
    };

    const projectId = parsed.project_id ?? env.FIREBASE_PROJECT_ID;
    const clientEmail = parsed.client_email;
    const privateKey = parsed.private_key;

    if (!projectId || !clientEmail || !privateKey) {
      throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is missing required fields');
    }

    return {
      projectId,
      clientEmail,
      privateKey: normalizePrivateKey(privateKey),
    };
  }

  if (!env.FIREBASE_PROJECT_ID || !env.FIREBASE_SERVICE_ACCOUNT_EMAIL || !env.FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY) {
    throw new Error('Firebase service account secrets are not configured');
  }

  return {
    projectId: env.FIREBASE_PROJECT_ID,
    clientEmail: env.FIREBASE_SERVICE_ACCOUNT_EMAIL,
    privateKey: normalizePrivateKey(env.FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY),
  };
};

const createFirebaseCustomToken = async (params: {
  uid: string;
  orgId: string;
  actorName: string;
  actorId: string;
  serviceAccount: ServiceAccountConfig;
}): Promise<string> => {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + 3600;
  const aud = 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';

  const header = {
    alg: 'RS256',
    typ: 'JWT',
  };

  const payload = {
    iss: params.serviceAccount.clientEmail,
    sub: params.serviceAccount.clientEmail,
    aud,
    iat: now,
    exp,
    uid: params.uid,
    claims: {
      orgId: params.orgId,
      actorId: params.actorId,
      actorName: params.actorName,
    },
  };

  const encodedHeader = toBase64Url(JSON.stringify(header));
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const unsigned = `${encodedHeader}.${encodedPayload}`;

  const keyData = normalizePrivateKey(params.serviceAccount.privateKey)
    .replace('-----BEGIN PRIVATE KEY-----', '')
    .replace('-----END PRIVATE KEY-----', '')
    .replace(/\s+/g, '');
  const keyBytes = Uint8Array.from(atob(keyData), (char) => char.charCodeAt(0));

  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    keyBytes,
    {
      name: 'RSASSA-PKCS1-v1_5',
      hash: 'SHA-256',
    },
    false,
    ['sign'],
  );

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(unsigned),
  );

  return `${unsigned}.${toBase64Url(signature)}`;
};

const parseAllowedTenantIds = (raw: string | undefined): Set<string> => {
  if (!raw) {
    return new Set();
  }

  return new Set(
    raw
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  );
};

const handleFirebaseExchange = async (request: Request, env: Env): Promise<Response> => {
  if (request.method !== 'POST') {
    return jsonResponse(405, { error: 'method_not_allowed' });
  }

  const authHeader = request.headers.get('Authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
  if (!token) {
    return jsonResponse(401, { error: 'missing_bearer_token' });
  }

  let claims: AccessTokenClaims;
  try {
    claims = decodeJwtPayload(token);
  } catch {
    return jsonResponse(401, { error: 'invalid_token_format' });
  }

  const allowedTenantIds = parseAllowedTenantIds(env.ALLOWED_TENANT_ID);
  const tenantId = claims.tid;
  if (!tenantId) {
    return jsonResponse(403, { error: 'tenant_not_found' });
  }

  if (allowedTenantIds.size > 0 && !allowedTenantIds.has(tenantId)) {
    return jsonResponse(403, { error: 'tenant_not_allowed' });
  }

  let graphMe: GraphMeResponse;
  try {
    graphMe = await fetchGraphMe(token);
  } catch (error) {
    console.error('[exchange] graph verification failed', error);
    return jsonResponse(401, { error: 'token_verification_failed' });
  }

  const actorOid = claims.oid ?? graphMe.id;
  if (!actorOid) {
    return jsonResponse(403, { error: 'actor_not_resolved' });
  }

  const orgId = env.ORG_ID_OVERRIDE?.trim() || tenantId;
  const actorName = claims.name ?? claims.preferred_username ?? graphMe.displayName ?? graphMe.userPrincipalName ?? '';
  const actorId = `aad:${actorOid}`;

  let serviceAccount: ServiceAccountConfig;
  try {
    serviceAccount = resolveServiceAccountConfig(env);
  } catch (error) {
    console.error('[exchange] service account config error', error);
    return jsonResponse(500, { error: 'service_account_not_configured' });
  }

  try {
    const firebaseCustomToken = await createFirebaseCustomToken({
      uid: actorId,
      orgId,
      actorName,
      actorId,
      serviceAccount,
    });

    return jsonResponse(200, {
      firebaseCustomToken,
      orgId,
      actor: {
        id: actorId,
        name: actorName,
      },
      expiresInSec: 3600,
    });
  } catch (error) {
    console.error('[exchange] custom token creation failed', error);
    return jsonResponse(500, { error: 'custom_token_creation_failed' });
  }
};

const normalizeSiteRelative = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed) return '';
  const prefixed = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return prefixed.replace(/\/+$/, '');
};

const pickSharePointRequestHeaders = (request: Request): Headers => {
  const headers = new Headers();
  const allowed = [
    'accept',
    'authorization',
    'content-type',
    'if-match',
    'odata-version',
    'prefer',
    'x-http-method',
  ];

  for (const key of allowed) {
    const value = request.headers.get(key);
    if (value) headers.set(key, value);
  }

  return headers;
};

const pickSharePointResponseHeaders = (response: Response): Headers => {
  const headers = new Headers();
  const allowed = [
    'content-type',
    'etag',
    'last-modified',
    'odata-version',
    'preference-applied',
    'request-id',
    'sprequestguid',
  ];

  for (const key of allowed) {
    const value = response.headers.get(key);
    if (value) headers.set(key, value);
  }

  headers.set('Cache-Control', 'no-store');
  return headers;
};

type ProxyRetryClass = 'none' | 'timeout' | 'throttle' | 'server';

type ProxyDiagnostic = {
  event: 'sp-proxy';
  diagnosticId: string;
  outcome: 'proxy_rejection' | 'upstream_response' | 'upstream_fetch_error';
  method: string;
  targetOrigin?: string;
  targetPath?: string;
  targetList?: string;
  queryKeys?: string[];
  status?: number;
  statusText?: string;
  contentType?: string;
  contentLength?: number;
  requestId?: string;
  cfRay?: string;
  sprequestguid?: string;
  durationMs?: number;
  safeErrorCode: string;
  retryClass: ProxyRetryClass;
};

const proxyDiagnosticsEnabled = (env: Env): boolean => env.SP_PROXY_DIAGNOSTICS === '1';

const createProxyDiagnosticId = (): string => {
  try {
    return crypto.randomUUID();
  } catch {
    return `sp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
};

const incomingProxyDiagnosticId = (request: Request): string | undefined => {
  const value = request.headers.get('x-sp-diagnostic-id')?.trim();
  return value && /^[A-Za-z0-9_-]{8,128}$/.test(value) ? value : undefined;
};

const retryClassForStatus = (status?: number): ProxyRetryClass => {
  if (status === 408) return 'timeout';
  if (status === 429) return 'throttle';
  if (status !== undefined && [500, 502, 503, 504].includes(status)) return 'server';
  return 'none';
};

const sanitizeTargetPath = (pathname: string): string =>
  pathname
    .replace(/\/items\([^/)]*\)/gi, '/items(?)')
    .replace(/\/attachments\([^/)]*\)/gi, '/attachments(?)');

const safeTargetDetails = (target: URL): Pick<ProxyDiagnostic, 'targetOrigin' | 'targetPath' | 'targetList' | 'queryKeys'> => {
  const targetPath = sanitizeTargetPath(target.pathname);
  const titleMatch = target.pathname.match(/\/lists\/getbytitle\('([^']+)'\)/i);
  const guidMatch = target.pathname.match(/\/lists\(guid'([^']+)'\)/i);
  let targetList = guidMatch?.[1];
  if (titleMatch?.[1]) {
    try {
      targetList = decodeURIComponent(titleMatch[1]);
    } catch {
      targetList = titleMatch[1];
    }
  }
  return {
    targetOrigin: target.origin,
    targetPath,
    targetList,
    queryKeys: [...new Set([...target.searchParams.keys()])].sort(),
  };
};

const logProxyDiagnostic = (env: Env, diagnostic: ProxyDiagnostic, startedAt: number | undefined): void => {
  if (!proxyDiagnosticsEnabled(env)) return;
  // JSON is intentionally limited to non-secret routing and response metadata.
  // Do not add request headers, query values, response bodies, or exception text.
  const timedDiagnostic = startedAt === undefined
    ? diagnostic
    : { ...diagnostic, durationMs: Math.max(0, Date.now() - startedAt) };
  console.log(JSON.stringify(timedDiagnostic));
};

const requestProxyContext = (request: Request): Pick<ProxyDiagnostic, 'method' | 'cfRay'> => ({
  method: request.method,
  cfRay: request.headers.get('cf-ray') ?? undefined,
});

const proxyRejectionDiagnostic = (
  request: Request,
  diagnosticId: string,
  safeErrorCode: string,
  extra: Pick<ProxyDiagnostic, 'targetOrigin' | 'targetPath' | 'targetList' | 'queryKeys' | 'status' | 'statusText'> = {},
): ProxyDiagnostic => ({
  event: 'sp-proxy',
  diagnosticId,
  outcome: 'proxy_rejection',
  ...requestProxyContext(request),
  ...extra,
  safeErrorCode,
  retryClass: retryClassForStatus(extra.status),
});

const handleSharePointProxy = async (request: Request, env: Env, readOnly = false): Promise<Response> => {
  if (readOnly) {
    if (request.headers.has('x-http-method')) {
      return jsonResponse(400, { error: 'diagnostic_method_override_rejected' });
    }
    if (!isReadonlyHttpMethod(request.method)) {
      const response = jsonResponse(405, { error: 'diagnostic_read_only' });
      response.headers.set('Allow', 'GET, HEAD, OPTIONS');
      return response;
    }
  }
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  const diagnosticsStartedAt = proxyDiagnosticsEnabled(env) ? Date.now() : undefined;
  const diagnosticId = diagnosticsStartedAt === undefined
    ? ''
    : incomingProxyDiagnosticId(request) ?? createProxyDiagnosticId();

  const authHeader = request.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    logProxyDiagnostic(env, proxyRejectionDiagnostic(request, diagnosticId, 'missing_bearer_token', { status: 401, statusText: 'Unauthorized' }), diagnosticsStartedAt);
    return jsonResponse(401, { error: 'missing_bearer_token' });
  }

  const configuredResource = env.VITE_SP_RESOURCE?.trim().replace(/\/+$/, '');
  const configuredSiteRelative = normalizeSiteRelative(env.VITE_SP_SITE_RELATIVE ?? '');
  if (!configuredResource || !configuredSiteRelative) {
    logProxyDiagnostic(env, proxyRejectionDiagnostic(request, diagnosticId, 'sp_proxy_not_configured', { status: 500, statusText: 'Internal Server Error' }), diagnosticsStartedAt);
    return jsonResponse(500, { error: 'sp_proxy_not_configured' });
  }

  let target: URL;
  try {
    const sourceUrl = new URL(request.url);
    target = new URL(sourceUrl.searchParams.get('url') ?? '');
  } catch {
    logProxyDiagnostic(env, proxyRejectionDiagnostic(request, diagnosticId, 'invalid_target_url', { status: 400, statusText: 'Bad Request' }), diagnosticsStartedAt);
    return jsonResponse(400, { error: 'invalid_target_url' });
  }

  const allowedOrigin = new URL(configuredResource).origin;
  const allowedApiPath = `${configuredSiteRelative}/_api/web`;
  const billingSiteRelative = env.VITE_SP_LIST_BILLING_ORDERS_SITE_RELATIVE
    ? normalizeSiteRelative(env.VITE_SP_LIST_BILLING_ORDERS_SITE_RELATIVE)
    : '';
  const billingApiPath = billingSiteRelative ? `${billingSiteRelative}/_api/web` : '';
  
  const allowedOriginLower = allowedOrigin.toLowerCase();
  const allowedApiPathLower = allowedApiPath.toLowerCase();
  const billingApiPathLower = billingApiPath.toLowerCase();
  const targetOriginLower = target.origin.toLowerCase();
  const targetPathLower = target.pathname.toLowerCase();

  const pathAllowed = targetPathLower.startsWith(allowedApiPathLower) ||
    (billingApiPathLower !== '' && targetPathLower.startsWith(billingApiPathLower));

  if (targetOriginLower !== allowedOriginLower || !pathAllowed) {
    logProxyDiagnostic(env, proxyRejectionDiagnostic(
      request,
      diagnosticId,
      'target_not_allowed',
      { status: 403, statusText: 'Forbidden', ...safeTargetDetails(target) },
    ), diagnosticsStartedAt);
    return jsonResponse(403, { 
      error: 'target_not_allowed',
      details: {
        targetOrigin: targetOriginLower,
        allowedOrigin: allowedOriginLower,
        targetPath: targetPathLower,
        allowedApiPath: allowedApiPathLower
      }
    });
  }

  try {
    const response = await fetch(new Request(target.toString(), {
      method: request.method,
      headers: pickSharePointRequestHeaders(request),
      body: request.method === 'GET' || request.method === 'HEAD' ? null : request.body,
      redirect: 'manual',
    }));

    const responseHeaders = pickSharePointResponseHeaders(response);
    logProxyDiagnostic(env, {
      event: 'sp-proxy',
      diagnosticId,
      outcome: 'upstream_response',
      ...requestProxyContext(request),
      ...safeTargetDetails(target),
      status: response.status,
      statusText: response.statusText,
      contentType: response.headers.get('content-type') ?? undefined,
      contentLength: Number(response.headers.get('content-length') ?? '') || undefined,
      requestId: response.headers.get('request-id') ?? undefined,
      sprequestguid: response.headers.get('sprequestguid') ?? undefined,
      safeErrorCode: response.ok ? 'ok' : `http_${response.status}`,
      retryClass: retryClassForStatus(response.status),
    }, diagnosticsStartedAt);

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    logProxyDiagnostic(env, {
      event: 'sp-proxy',
      diagnosticId,
      outcome: 'upstream_fetch_error',
      ...requestProxyContext(request),
      ...safeTargetDetails(target),
      safeErrorCode: 'sharepoint_fetch_failed',
      retryClass: 'server',
    }, diagnosticsStartedAt);
    console.error('[sp-proxy] fetch failed', error);
    return jsonResponse(502, { error: 'sharepoint_fetch_failed' });
  }
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    const serveIndex = async (options?: { allowSameOriginFrame?: boolean }): Promise<Response> => {
      const indexUrl = new URL(request.url);
      indexUrl.pathname = '/index.html';
      indexUrl.search = '';
      const indexRequest = new Request(indexUrl.toString(), {
        method: 'GET',
        headers: request.headers,
      });
      const indexResponse = await env.ASSETS.fetch(indexRequest);
      const runtimeEnv = pickRuntimeEnvFromBindings(env);
      const indexHtml = injectRuntimeEnvScript(await indexResponse.text(), runtimeEnv);

      const headers = new Headers(indexResponse.headers);
      headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
      headers.set('Cache-Control', 'no-store, must-revalidate');
      headers.set('Content-Type', 'text/html; charset=UTF-8');
      if (options?.allowSameOriginFrame) {
        // MSAL hidden iframe for silent token refresh must load the callback page.
        headers.set('X-Frame-Options', 'SAMEORIGIN');
      }

      return new Response(indexHtml, {
        status: 200,
        headers,
      });
    };

    if (url.pathname === '/api/firebase/exchange') {
      return handleFirebaseExchange(request, env);
    }

    if (url.pathname === '/api/sp-proxy-readonly') {
      const response = await handleSharePointProxy(request, env, true);
      response.headers.set(DIAGNOSTIC_READONLY_PROXY_HEADER, '1');
      return response;
    }

    if (url.pathname === '/api/sp-proxy') {
      return handleSharePointProxy(request, env);
    }

    // API routes - pass through
    if (url.pathname.startsWith('/api')) {
      return env.ASSETS.fetch(request);
    }

    if (url.pathname === '/auth/callback' || url.pathname === '/callback') {
      return serveIndex({ allowSameOriginFrame: true });
    }

    // Static files (has file extension) - serve as-is (no rewrites)
    if (url.pathname.includes('.')) {
      const assetResponse = await env.ASSETS.fetch(request);
      const headers = new Headers(assetResponse.headers);
      const isHashedAsset = url.pathname.startsWith('/assets/');
      const isNoStoreAsset = url.pathname === '/env.runtime.json';

      if (!assetResponse.ok || isNoStoreAsset) {
        // Prevent stale cache when an asset returns 404/500 or runtime config is fetched.
        headers.set('Cache-Control', 'no-store');
      } else if (isHashedAsset) {
        headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
      }

      if (url.pathname.endsWith('.webmanifest')) {
        headers.set('Content-Type', 'application/manifest+json; charset=UTF-8');
      }

      return new Response(assetResponse.body, {
        status: assetResponse.status,
        headers,
      });
    }

    // SPA routes (no extension) - always return index.html
    return serveIndex();
  },
};
