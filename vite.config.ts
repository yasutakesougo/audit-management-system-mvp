import legacy from '@vitejs/plugin-legacy'
import react from '@vitejs/plugin-react'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path, { resolve } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { defineConfig, loadEnv, type Plugin, type Connect } from 'vite'
import worker from './src/worker'

import { buildCspConfig } from './scripts/csp-headers.mjs'

export function diagnosticReadonlyProxyPlugin(env: Record<string, string>): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/api/sp-proxy-readonly') { next(); return; }
    const headers = new Headers();
    Object.entries(req.headers).forEach(([key, value]) => {
      if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(',') : value);
    });
    // Reuse Worker auth, target validation and read-only enforcement. Never
    // proxy diagnostics through the existing business transport or a fallback.
    void worker.fetch(new Request(url, { method: req.method, headers }), {
      ASSETS: { fetch: async () => new Response(null, { status: 404 }) },
      VITE_SP_RESOURCE: env.VITE_SP_RESOURCE,
      VITE_SP_SITE_RELATIVE: env.VITE_SP_SITE_RELATIVE,
      VITE_SP_LIST_BILLING_ORDERS_SITE_RELATIVE: env.VITE_SP_LIST_BILLING_ORDERS_SITE_RELATIVE,
    }).then(async (response) => {
      res.statusCode = response.status;
      response.headers.forEach((value, key) => res.setHeader(key, value));
      res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
    }).catch(() => {
      if (res.headersSent) { res.destroy(); return; }
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'diagnostic_readonly_proxy_failed' }));
    });
  };
  const install = (middlewares: Connect.Server) => {
    // Vite's CORS middleware consumes OPTIONS before plugin middleware. A
    // narrowly scoped override guard must run first; all other traffic retains
    // Vite's existing CORS and host-validation behavior.
    middlewares.stack.unshift({ route: '', handle: (req, res, next) => {
      if (new URL(req.url ?? '/', 'http://localhost').pathname === '/api/sp-proxy-readonly'
        && req.headers['x-http-method'] !== undefined) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('X-Diagnostic-Readonly-Proxy', '1');
        res.end(JSON.stringify({ error: 'diagnostic_method_override_rejected' }));
        return;
      }
      next();
    } });
    middlewares.use(middleware);
  };
  return {
    name: 'diagnostic-readonly-proxy',
    configureServer(server) { install(server.middlewares); },
    configurePreviewServer(server) { install(server.middlewares); },
  };
}

// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-expect-error -- import.meta is supported in the Vite Node runtime
const srcDir = fileURLToPath(new URL('./src', import.meta.url))
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-expect-error -- import.meta is supported in the Vite Node runtime
const fluentStub = fileURLToPath(new URL('./src/stubs/fluentui-react.tsx', import.meta.url))
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-expect-error -- import.meta is supported in the Vite Node runtime
const emptyShim = fileURLToPath(new URL('./src/shims/empty.ts', import.meta.url))

const resolveCommitSha = (): string => {
  const environmentSha = process.env.GITHUB_SHA ?? process.env.CF_PAGES_COMMIT_SHA ?? process.env.VITE_COMMIT_SHA;
  if (environmentSha?.trim()) return environmentSha.trim();

  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    }).trim();
  } catch {
    return 'unknown';
  }
};

export default defineConfig(({ mode }) => {
  // Load environment variables (.env.test.local will override .env.local in test mode)
  const env = loadEnv(mode, process.cwd(), '');

  // HTTPS setup (mkcert certificates) - Issue #344
  const certsDir = path.resolve(process.cwd(), '.certs');
  const certPath = path.join(certsDir, 'localhost.pem');
  const keyPath = path.join(certsDir, 'localhost-key.pem');

  const httpsConfig =
    fs.existsSync(certPath) && fs.existsSync(keyPath)
      ? {
          key: fs.readFileSync(keyPath),
          cert: fs.readFileSync(certPath),
        }
      : undefined;

  const normalizeBase = (value: string | undefined) => (value ? value.replace(/\/?$/, '') : undefined);
  const siteUrl =
    normalizeBase(env.VITE_SP_SITE_URL) ??
    normalizeBase(env.VITE_SP_BASE_URL) ??
    (env.VITE_SP_RESOURCE && env.VITE_SP_SITE_RELATIVE
      ? `${env.VITE_SP_RESOURCE.replace(/\/?$/, '')}${env.VITE_SP_SITE_RELATIVE}`.replace(/\/?$/, '')
      : undefined) ??
    'https://isogokatudouhome.sharepoint.com/sites/welfare';

  const { headerName: cspHeaderName, headerValue: cspHeaderValue, reportToValue } = buildCspConfig({
    siteUrl,
    spResource: env.VITE_SP_RESOURCE,
    spBaseUrl: env.VITE_SP_BASE_URL,
    collectorOrigin: process.env.CSP_COLLECTOR_ORIGIN,
    collectorPrefix: process.env.CSP_PREFIX,
    collectorPort: process.env.CSP_PORT,
    enforce: process.env.CSP_ENFORCE === '1',
    disabled: process.env.CSP_DISABLE === '1',
  });

  const legacyEnabled =
    env.VITE_ENABLE_LEGACY_BUILD === '1' || process.env.VITE_ENABLE_LEGACY_BUILD === '1';

  return {
    define: {
      'process.env.NODE_ENV': JSON.stringify(mode),
      __APP_COMMIT_SHA__: JSON.stringify(resolveCommitSha()),
    },
    plugins: [
      diagnosticReadonlyProxyPlugin(env),
      react(),
      {
        name: 'boot-beacon',
        transformIndexHtml(html) {
          const beacon = `
<script>
  (function () {
    // Only show beacon if ?b=1 parameter is present
    var params = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
    var shouldShow = params.get('b') === '1';
    if (!shouldShow) return;

    var el = document.createElement('div');
    el.id = '__boot_beacon__';
    // pointer-events: none prevents click interception
    // z-index: 1100 is above app content but below MUI modals (1200+)
    el.style.cssText = 'position:fixed;z-index:1100;right:10px;bottom:10px;padding:8px 12px;background:rgba(0,0,0,0.85);color:#0f0;font:12px/1.35 monospace;border-radius:6px;pointer-events:none;max-width:320px';
    el.textContent = 'boot:html-ok';

    // Close button
    var closeBtn = document.createElement('button');
    closeBtn.textContent = '×';
    closeBtn.style.cssText = 'position:absolute;top:2px;right:6px;background:transparent;border:none;color:#0f0;font-size:16px;cursor:pointer;padding:0 4px;pointer-events:auto';
    closeBtn.addEventListener('click', function () { el.remove(); });

    document.addEventListener('DOMContentLoaded', function () {
      el.textContent = 'boot:dom-ok';
    });
    window.addEventListener('error', function (e) {
      var msg = (e && e.error) ? (e.error.stack || e.error.message) : (e && e.message ? e.message : 'unknown');
      el.textContent = 'boot:error ' + String(msg).substring(0, 120);
    });
    window.addEventListener('unhandledrejection', function (evt) {
      var reason = (evt && evt.reason) ? String(evt.reason) : 'unknown';
      el.textContent = 'boot:rejection ' + reason.substring(0, 120);
    });

    el.appendChild(closeBtn);
    document.documentElement.appendChild(el);
  })();
</script>`;
          return html.replace('</head>', beacon + '\n</head>');
        },
      },
      ...(legacyEnabled
        ? [
            legacy({
              targets: ['safari >= 12', 'ios >= 12'],
              additionalLegacyPolyfills: ['regenerator-runtime/runtime'],
              polyfills: true,
              modernPolyfills: true,
            }),
          ]
        : []),
    ],
    server: {
      https: httpsConfig, // undefined if certs don't exist (fallback to HTTP)
      host: 'localhost',
      port: 5173,
      strictPort: true,
      hmr: {
        host: '127.0.0.1',
      },
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
        'Cross-Origin-Embedder-Policy': 'unsafe-none',
      },
      middlewareMode: false,
      proxy: {
        '/sharepoint-api': {
          target: siteUrl,
          changeOrigin: true,
          secure: true,
          rewrite: (path) => path.replace(/^\/sharepoint-api/, ''),
        },
      },
      watch:
        env.VITE_USE_POLLING === '1'
          ? {
              usePolling: true,
              interval: 1000,
            }
          : undefined,
    },
    resolve: {
      dedupe: ['react', 'react-dom', 'react-router', 'react-router-dom', 'react-is'],
      alias: {
        '@': srcDir,
        '@/adapters': resolve(srcDir, 'adapters'),
        '@/sharepoint': resolve(srcDir, 'sharepoint'),
        '@fluentui/react': fluentStub,
        'node:fs': emptyShim,
        crypto: emptyShim,
        '@blocknote/core/locales': resolve(srcDir, 'shims/blocknote-locales-shim.ts'),
        '@blocknote/core/dist/locales.js': resolve(srcDir, 'shims/blocknote-locales-shim.ts'),
      },
    },
    build: {
      target: ['es2019', 'safari13'],
      modulePreload: {
        polyfill: true,
      },
      chunkSizeWarningLimit: 900,
      rollupOptions: {
        output: {
          manualChunks(id) {
            const normalized = id.replace(/\\/g, '/');
            if (
              normalized.includes('/src/features/support-plan-guide/hooks/useSupportPlanForm') ||
              normalized.includes('/src/features/support-plan-guide/hooks/useSuggestionDecisionPersistence') ||
              normalized.includes('/src/features/support-plan-guide/hooks/usePlanRole') ||
              normalized.includes('/src/features/support-plan-guide/hooks/useIspRepositories') ||
              normalized.includes('/src/features/support-plan-guide/hooks/useRegulatorySummary') ||
              normalized.includes('/src/features/support-plan-guide/hooks/useSupportPlanBundle') ||
              normalized.includes('/src/features/support-plan-guide/domain/sectionMeta') ||
              normalized.includes('/src/features/support-plan-guide/domain/progress') ||
              normalized.includes('/src/features/ibd/analysis/pdca/queries/useIcebergPdcaList') ||
              normalized.includes('/src/features/ibd/analysis/pdca/queries/useIcebergEvidence')
            ) {
              return 'support-plan-guide-core';
            }
            if (!id.includes('node_modules')) {
              return undefined;
            }
            if (
              normalized.includes('/@babel/runtime/')
            ) {
              return 'babel-helpers'
            }
            if (
              normalized.includes('/@mui/') ||
              normalized.includes('/@emotion/')
            ) {
              return 'mui';
            }
            if (normalized.includes('/@azure/')) {
              return 'azure';
            }
            if (normalized.includes('/firebase/')) {
              return 'firebase';
            }
            if (normalized.includes('/@fullcalendar/')) {
              return 'fullcalendar';
            }
            if (normalized.includes('date-fns')) {
              return 'date-fns';
            }
            if (
              normalized.includes('/node_modules/react/') ||
              normalized.includes('/node_modules/react-dom/') ||
              normalized.includes('/node_modules/scheduler/') ||
              normalized.includes('/react-router') ||
              normalized.includes('/react-hot-toast/') ||
              normalized.includes('/react-is/')
            ) {
              return 'react';
            }
            if (
              normalized.includes('/react-markdown/') ||
              normalized.includes('/remark-') ||
              normalized.includes('/rehype-') ||
              normalized.includes('/micromark') ||
              normalized.includes('/mdast-util-') ||
              normalized.includes('/hast-util-') ||
              normalized.includes('/unist-util-') ||
              normalized.includes('/vfile')
            ) {
              return 'vendor-markdown';
            }
            // recharts in its own chunk to break circular mui→react→mui
            if (normalized.includes('recharts')) {
              return 'recharts';
            }
            // ── Heavy report libs: lazy-loaded on export ──
            if (normalized.includes('/xlsx/')) {
              return 'vendor-xlsx';
            }
            if (
              normalized.includes('/@react-pdf/pdfkit/') ||
              normalized.includes('/@react-pdf/') ||
              normalized.includes('/react-pdf/')
            ) {
              return 'vendor-pdf';
            }
            // ── Data / validation libs ──
            if (normalized.includes('/zod/')) {
              return 'zod';
            }
            if (normalized.includes('/@tanstack/')) {
              return 'tanstack';
            }
            // Rich editor dependencies follow the lazy meeting-minutes editor
            // boundary. Forcing them into one chunk creates a React ↔ BlockNote
            // circular chunk and makes the editor payload monolithic.
            // ── Catch-all: let Rollup tree-shake into importing chunks ──
            return undefined;
          },
        },
      },
    },
    preview: {
      host: 'localhost',
      port: 4173,
      strictPort: true,
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
        'Cross-Origin-Embedder-Policy': 'unsafe-none',
        ...(cspHeaderName && cspHeaderValue
          ? {
              [cspHeaderName]: cspHeaderValue,
              'Report-To': reportToValue,
            }
          : {}),
      },
    },
  };
});
