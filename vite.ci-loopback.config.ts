import { defineConfig, type Plugin, type Connect } from 'vite';
import original from './vite.config';

const disableProxy: Plugin = {
  name: 'ci-loopback-refuse-proxy',
  enforce: 'pre',
  configureServer(server) { install(server.middlewares); },
  configurePreviewServer(server) { install(server.middlewares); },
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
  const plugins = cfg.plugins?.filter((p) => !p || !('name' in Object(p)) || (p as Plugin).name !== 'diagnostic-readonly-proxy');
  return {
    ...cfg,
    plugins: [disableProxy, ...(plugins ?? [])],
    server: { ...cfg.server, headers: ciHeaders, proxy: undefined },
    preview: { ...cfg.preview, headers: ciHeaders, proxy: undefined },
  };
});
