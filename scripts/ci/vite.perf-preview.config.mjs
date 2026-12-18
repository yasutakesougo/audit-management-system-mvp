export default {
  preview: {
    host: '127.0.0.1', port: 4173, strictPort: true,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
      'Cross-Origin-Embedder-Policy': 'unsafe-none',
      'Content-Security-Policy-Report-Only': "default-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'",
    },
  },
  plugins: [{
    name: 'perf-preview-refuse-proxy',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        // No proxy is installed; reject these paths instead of serving the SPA fallback.
        if (/^\/api\/sp-proxy(?:[/?-]|$)/i.test(req.url ?? '')) {
          res.statusCode = 403;
          res.end();
          return;
        }
        next();
      });
    },
  }],
};
