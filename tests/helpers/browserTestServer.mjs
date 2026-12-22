import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { createServer as createTcpServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

async function availableLoopbackPort() {
  const probe = createTcpServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const port = probe.address().port;
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  return port;
}

// scripts/runBrowserVerification.mjs starts one server per app for a whole run
// and names it here, so each spec file does not transform the app again.
export const SHARED_SERVERS = { internal: 'BABEL_BROWSER_INTERNAL_URL', public: 'BABEL_BROWSER_PUBLIC_URL' };

// Cases count the trees they shelve themselves. Only a case that clears this
// mark first (starter '0') meets the gallery a new reader finds.
const bareShelves = {
  name: 'babel-bare-shelves',
  transformIndexHtml: () => [{ tag: 'script', injectTo: 'head-prepend',
    children: "localStorage.getItem('babel.library.starter')??localStorage.setItem('babel.library.starter','1')" }]
};

// Keep the application's Vite config/plugins, but isolate concurrent checkouts
// from its fixed port and from each other's dependency optimizer output.
export async function startBrowserTestServer({ root, plugins = [] }) {
  const shared = process.env[SHARED_SERVERS[process.env.BABEL_APP === 'public' ? 'public' : 'internal']];
  if (shared && !plugins.length) return { url: shared, close: async () => {} };
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), 'babel-browser-vite-'));
  let server, cleanup;
  const close = () => cleanup ??= (async () => {
    try { await server?.close(); }
    finally { await rm(cacheDir, { recursive: true, force: true }); }
  })();
  try {
    const [sourceRoot, dependencies, port] = await Promise.all([
      realpath(root), realpath(path.join(root, 'node_modules')), availableLoopbackPort()
    ]);
    server = await createServer({ root, cacheDir, plugins: [...plugins, bareShelves], server: {
      host: '127.0.0.1', port, strictPort: false,
      fs: { allow: [root, sourceRoot, dependencies, cacheDir] }
    } });
    await server.listen();
    return { url: `http://127.0.0.1:${server.httpServer.address().port}/`, close };
  } catch (error) {
    await close();
    throw error;
  }
}
