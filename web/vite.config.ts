import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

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
        const isStaff = ['/api/staff', '/api/staff/hashes'].includes(url.split('?')[0]);
        // Google sign-in for staff (api/auth.ts): runs here too, so it works without the 4010 server
        const isAuth = url.split('?')[0] === '/api/auth' || url.startsWith('/api/auth/');
        // was: if (!url.startsWith('/api/admin/') && !isLead && !isStaff) return next();
        if (!url.startsWith('/api/admin/') && !isLead && !isStaff && !isAuth) return next();
        try {
          // was: const mod = await server.ssrLoadModule(isLead ? '/api/lead.ts' : isStaff ? '/api/staff.ts' : '/api/admin/[action].ts');
          const mod = await server.ssrLoadModule(isLead ? '/api/lead.ts' : isStaff ? '/api/staff.ts' : isAuth ? '/api/auth.ts' : '/api/admin/[action].ts');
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

// After a build: list the visitor app's own files (not the admin's) and write dist/sw.js.
function offlineWorker(): Plugin {
  return {
    name: 'offline-worker',
    apply: 'build',
    writeBundle(opts, bundle) {
      const dir = opts.dir!;
      const files = new Set<string>(['/', '/favicon.svg', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/brand/360eye-logo.svg']);
      const seen = new Set<string>();
      const walk = (name: string) => {
        if (seen.has(name)) return;
        seen.add(name);
        const c = bundle[name];
        files.add('/' + name);
        if (c?.type !== 'chunk') return;
        const meta = (c as unknown as { viteMetadata?: { importedCss: Set<string>; importedAssets: Set<string> } }).viteMetadata;
        for (const a of [...(meta?.importedCss ?? []), ...(meta?.importedAssets ?? [])]) files.add('/' + a);
        [...c.imports, ...c.dynamicImports].forEach(walk);
      };
      const entry = Object.values(bundle).find((c) => c.type === 'chunk' && c.isEntry && c.name === 'main');
      if (!entry) throw new Error('visitor entry not found');
      walk(entry.fileName);
      // fonts and anything else the stylesheets or scripts name
      for (const f of [...files]) if (/\.(css|js)$/.test(f)) for (const m of readFileSync(dir + f, 'utf8').matchAll(/assets\/[\w.-]+\.(?:woff2|mjs|js|css|svg|png|webp)/g)) if (bundle[m[0]] && !/admin/.test(m[0])) files.add('/' + m[0]);
      const list = [...files].sort();
      const hash = createHash('sha256');
      for (const f of list) hash.update(f).update(readFileSync(dir + (f === '/' ? '/index.html' : f)));
      const tpl = readFileSync('sw.template.js', 'utf8');
      const version = hash.update(tpl).digest('hex').slice(0, 12);
      writeFileSync(join(dir, 'sw.js'), tpl.replace('__VERSION__', version).replace('__SHELL__', JSON.stringify(list)));
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), devApi(loadEnv(mode, process.cwd(), '')), offlineWorker()],
  base: '/',
  // the AI endpoints run in the production server (node dist-server/server.mjs, port 4010); dev passes them through
  server: { port: 5173, proxy: Object.fromEntries(['/api/rooms', '/api/generate', '/api/history', '/api/compare'].map((p) => [p, { target: 'http://127.0.0.1:4010', changeOrigin: false }])) },   // keep Host: the API refuses a request whose Origin does not match it
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1000,
    rollupOptions: { input: { main: 'index.html', admin: 'admin.html' } },
  },
}));
