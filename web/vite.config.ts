import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Two pages: the visitor studio (index.html) and the admin panel (admin.html, served at /admin).
// They are built separately, so no admin code or library ships to visitors.
// In development the admin API (api/admin/[action].ts, a Vercel function live) runs inside Vite.
function devApi(env: Record<string, string>): Plugin {
  return {
    name: 'dev-admin-api',
    configureServer(server: ViteDevServer) {
      Object.assign(process.env, env);
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? '/';
        if (url === '/admin' || url.startsWith('/admin?') || url === '/admin/') {
          req.url = '/admin.html';
          return next();
        }
        // previews saved by the admin while the server runs (Vite only knows public files present at start)
        const pv = /^\/studio\/catalogue\/(previews\/[a-z0-9_/-]+\.webp)(\?.*)?$/.exec(url);
        if (pv) {
          try {
            const body = await readFile(join(process.cwd(), 'public/studio/catalogue', pv[1]));
            res.setHeader('Content-Type', 'image/webp');
            res.setHeader('Cache-Control', 'no-store');
            return res.end(body);
          } catch {
            return next();
          }
        }
        const isLead = url.split('?')[0] === '/api/lead';
        if (!url.startsWith('/api/admin/') && !isLead) return next();
        try {
          const mod = await server.ssrLoadModule(isLead ? '/api/lead.ts' : '/api/admin/[action].ts');
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
          const request = new Request(`http://${req.headers.host}${url}`, {
            method: req.method,
            headers,
            body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
          });
          const handler = mod[req.method ?? 'GET'] as ((r: Request) => Promise<Response>) | undefined;
          const response = handler ? await handler(request) : new Response('Method not allowed', { status: 405 });
          res.statusCode = response.status;
          response.headers.forEach((v, k) => k !== 'set-cookie' && res.setHeader(k, v));
          const cookies = response.headers.getSetCookie();
          if (cookies.length) res.setHeader('Set-Cookie', cookies);
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (e) {
          next(e);
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), devApi(loadEnv(mode, process.cwd(), ''))],
  base: '/',
  server: { port: 5173 },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1000,
    rollupOptions: { input: { main: 'index.html', admin: 'admin.html' } },
  },
}));
