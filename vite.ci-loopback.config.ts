import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin, type Connect } from 'vite';
import original from './vite.config';

const fixture = 'tests/e2e/fixtures/prefetch-legacy-links.html';

const disableProxy: Plugin = {
  name: 'ci-loopback-refuse-proxy',
  enforce: 'pre',
  configureServer(server) { install(server.middlewares); },
  configurePreviewServer(server) {
    const { root, build, preview } = server.config;
    if (existsSync(resolve(root, build.outDir, fixture)) && preview.host !== '127.0.0.1') {
      throw new Error('Prefetch fixture requires loopback preview');
    }
    install(server.middlewares);
  },
};
const ciHeaders = { 'Content-Security-Policy-Report-Only': "default-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'" };
function install(stack: Connect.Server) {
  stack.use((req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (!/^\/api\/sp-proxy(?:[/?-]|$)/i.test(url.pathname)) { next(); return; }
    res.setHeader('x-ci-proxy', 'blocked');
    res.statusCode = 403;
    res.end();
  });
}
export default defineConfig(async (configEnv) => {
  const cfg = await (typeof original === 'function' ? original(configEnv) : original);
  // The legacy links are a separate HTML entry, never part of the application build.
  if (configEnv.command === 'build' && process.env.CI_PREFETCH_FIXTURE === '1') {
    if (process.env.CI !== 'true' || process.env.BROWSER_CI_PROFILE !== 'deep'
      || process.env.DEEP_DATA_PROVIDER !== 'memory' || process.env.DEEP_SKIP_SHAREPOINT !== '1') {
      throw new Error('Prefetch fixture requires the isolated Deep memory profile');
    }
    cfg.build = {
      ...cfg.build,
      rollupOptions: { ...cfg.build?.rollupOptions, input: ['index.html', fixture] },
    };
  }
  const plugins = cfg.plugins?.filter((p) => !p || !('name' in Object(p)) || (p as Plugin).name !== 'diagnostic-readonly-proxy');
  return {
    ...cfg,
    plugins: [disableProxy, ...(plugins ?? [])],
    server: { ...cfg.server, headers: ciHeaders, proxy: undefined },
    preview: { ...cfg.preview, headers: ciHeaders, proxy: undefined },
  };
});
