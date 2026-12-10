// Production server for the VPS (replaces Vercel): the built site + the same API code.
//   node server.mjs            (bundled by `npm run build:server`; cwd = the web/ folder)
// Serves:
//   /api/lead, /api/admin/<action>  -> api/lead.ts, api/admin/[action].ts (unchanged Vercel-style handlers)
//   /studio/...                     -> web/public/studio (live data: admin saves are visible at once)
//   everything else                 -> web/dist, with the rewrites and headers of vercel.json
// Listens on 127.0.0.1:PORT (default 4010); nginx in front does HTTPS.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import * as lead from '../api/lead';
import * as admin from '../api/admin/[action]';
import * as rooms from '../api/rooms';
import * as designs from '../api/designs';
import * as generate from '../api/generate';
import * as history from '../api/history';
import * as showroom from '../api/showroom';
import * as kit from '../api/kit';
import * as staff from '../api/staff';
import * as compare from '../api/compare';
import * as auth from '../api/auth';
import { recoverStuck } from '../db/generate.mjs';
import { connect } from '../db/client.mjs';
import { startPublisher } from '../db/publish.mjs';

// This process is the VPS studio: the admin saves plain files here (api/admin mode() -> 'local'), never via GitHub.
process.env.EYECONIC_SERVER = '1';

const PORT = Number(process.env.PORT || 4010);
const HOST = process.env.HOST || '127.0.0.1';
const DIST = resolve(process.cwd(), 'dist');
const LIVE = resolve(process.cwd(), 'public');           // holds studio/ (catalogue, rooms) written by the admin
const MAX_BODY = 60 * 1024 * 1024;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.xml': 'application/xml', '.pdf': 'application/pdf', '.mjs.map': 'application/json',
};

// vercel.json: rewrites
const SPA_EXCLUDE = /^\/(?!assets\/|studio\/|brand\/|api\/|admin|og\.jpg|favicon\.svg|robots\.txt|sw\.js|manifest\.webmanifest|icon-).*/;

// vercel.json: headers
function headersFor(path: string): Record<string, string> {
  if (path.startsWith('/assets/')) return { 'Cache-Control': 'public, max-age=31536000, immutable' };
  if (path.startsWith('/studio/')) return { 'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400' };
  if (path.startsWith('/admin')) return { 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' };
  if (path === '/sw.js') return { 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' };
  if (path.endsWith('.html') || path === '/') return { 'Cache-Control': 'no-cache' };
  return { 'Cache-Control': 'public, max-age=3600' };
}

/** A file inside root, or null (never outside it). */
function inside(root: string, urlPath: string): string | null {
  const p = normalize(join(root, decodeURIComponent(urlPath)));
  return p === root || p.startsWith(root + sep) ? p : null;
}

async function sendFile(res: ServerResponse, req: IncomingMessage, file: string, headers: Record<string, string>): Promise<boolean> {
  let s;
  try { s = await stat(file); } catch { return false; }
  if (!s.isFile()) return false;
  const etag = `W/"${s.size.toString(16)}-${Math.floor(s.mtimeMs).toString(16)}"`;
  res.setHeader('Content-Type', TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream');
  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', s.mtime.toUTCString());
  res.setHeader('X-Content-Type-Options', 'nosniff');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  if (req.headers['if-none-match'] === etag) { res.statusCode = 304; res.end(); return true; }
  res.setHeader('Content-Length', s.size);
  if (req.method === 'HEAD') { res.end(); return true; }
  await new Promise<void>((ok, fail) => createReadStream(file).on('error', fail).on('end', ok).pipe(res));
  return true;
}

let pool: any;
type Handler = (r: Request) => Promise<Response>;

async function api(req: IncomingMessage, res: ServerResponse, mod: Record<string, unknown>) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) { res.statusCode = 413; res.end('Too large'); return; }
    chunks.push(c as Buffer);
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  const proto = (req.headers['x-forwarded-proto'] as string) || 'http';
  const request = new Request(`${proto}://${req.headers.host}${req.url}`, {
    method: req.method,
    headers,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
  });
  const handler = mod[req.method ?? 'GET'] as Handler | undefined;
  const response = handler ? await handler(request) : new Response('Method not allowed', { status: 405 });
  res.statusCode = response.status;
  response.headers.forEach((v, k) => { if (k !== 'set-cookie') res.setHeader(k, v); });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  if (!res.hasHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-store');
  res.end(Buffer.from(await response.arrayBuffer()));
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const path = (req.url ?? '/').split('?')[0];

  if (path === '/api/lead') return api(req, res, lead);
  if (path.startsWith('/api/admin/')) return api(req, res, admin);
  if (path === '/api/history') return api(req, res, history);
  if (path === '/api/staff' || path === '/api/staff/hashes') return api(req, res, staff);
  if (path === '/api/generate' || path.startsWith('/api/generate/')) return api(req, res, generate);
  if (path === '/api/rooms' || path.startsWith('/api/rooms/')) return api(req, res, rooms);
  if (path === '/api/designs') return api(req, res, designs);
  if (path === '/api/compare' || path === '/api/compare/keep') return api(req, res, compare);
  if (path === '/api/auth' || path.startsWith('/api/auth/')) return api(req, res, auth);   // Google sign-in for staff
  if (path.startsWith('/api/showroom/')) return api(req, res, showroom); // 404 unless FEATURE_SHOWROOMS=1
  if (path === '/api/kit') return api(req, res, kit);
  // Keep-awake for Supabase's free plan (it pauses after ~7 days without activity): a daily cron on the VPS calls
  // this and it writes one tiny row. Refused when the request came through nginx (those carry X-Forwarded-For).
  if (path === '/healthz/db') {
    if (req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || !process.env.DATABASE_URL) { res.statusCode = 404; return res.end('Not found'); }
    pool ??= connect();
    await pool`insert into settings (key, value) values ('_ping', to_jsonb(now()::text)) on conflict (key) do update set value = excluded.value, updated_at = now()`;
    res.setHeader('Content-Type', 'text/plain');
    return res.end('db ok');
  }
  if (path === '/healthz') { res.setHeader('Content-Type', 'text/plain'); return res.end('ok'); }
  if (path.startsWith('/api/')) { res.statusCode = 404; return res.end('Not found'); }

  if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; return res.end('Method not allowed'); }

  // live studio data first, then the built copy
  if (path.startsWith('/studio/')) {
    for (const root of [LIVE, DIST]) {
      const f = inside(root, path);
      if (f && (await sendFile(res, req, f, headersFor(path)))) return;
    }
    res.statusCode = 404;
    return res.end('Not found');
  }

  if (path === '/admin' || path === '/admin/') return void (await sendFile(res, req, join(DIST, 'admin.html'), headersFor('/admin')));
  // public legal pages (Google sign-in consent screen links here): plain HTML, no sign-in
  if (/^\/(privacy|terms)\/?$/.test(path)) return void (await sendFile(res, req, join(DIST, path.replace(/\/$/, '').slice(1) + '.html'), headersFor('/x.html')));

  const f = path !== '/' && inside(DIST, path);
  if (f && (await sendFile(res, req, f, headersFor(path)))) return;

  if (SPA_EXCLUDE.test(path)) return void (await sendFile(res, req, join(DIST, 'index.html'), headersFor('/')));

  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/plain');
  res.end('Not found');
}

// jobs run inside this process: after a restart, anything still queued or running can never finish
if (process.env.DATABASE_URL) recoverStuck((pool ??= connect())).catch((e: Error) => console.error('recoverStuck:', e.message));
// the visitor files follow the database (admin saves, db/import.mjs --apply): checked at start and every 30 s
// PUBLISH_CATALOGUE=0: don't write the database catalogue to the dataset.json files (local test databases, e.g. the showroom demo)
if (process.env.DATABASE_URL && process.env.PUBLISH_CATALOGUE !== '0') startPublisher((pool ??= connect()));

createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error(new Date().toISOString(), req.method, req.url, e);
    if (!res.headersSent) { res.statusCode = 500; res.setHeader('Content-Type', 'text/plain'); }
    res.end('Server error');
  });
}).listen(PORT, HOST, () => console.log(`360Eye studio on http://${HOST}:${PORT} (dist ${DIST}, live data ${LIVE})`));
