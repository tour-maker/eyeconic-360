// Offline support for the visitor site. Built by vite.config.ts (VERSION and SHELL are filled in).
//  - the app itself (page, scripts, fonts, logo) is stored as one set when this worker installs, so it is never half old, half new
//  - pages open from the store first: instant, and safe on a bad connection; a new version is picked up in the background
//  - dataset and room lists: network first (2.5 s), then the stored copy; images: stored copy first
//  - /admin and /api are never touched: leads are sent by the page itself
const VERSION = '__VERSION__';
const SHELL = __SHELL__;
// DISABLED: sw-keep-older-app — const APP = 'eye-app-' + VERSION;
// cache scheme 2: every app cache of an earlier scheme or version is deleted when this worker takes over (below)
const APP = 'eye-app-2-' + VERSION;
const DATA = 'eye-data';

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(APP);
    await Promise.all(SHELL.map(async (u) => {
      const r = await fetch(u, { cache: 'reload' });
      if (!r.ok || (u !== '/' && (r.headers.get('content-type') || '').includes('text/html'))) throw new Error('Could not store ' + u);
      await c.put(u, r);
    }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // DISABLED: sw-keep-older-app — kept one older app for a page still open (it kept old builds on phones):
    // // keep one older app: a page still open may ask for its files
    // const apps = (await caches.keys()).filter((k) => k.startsWith('eye-app-') && k !== APP);
    // await Promise.all(apps.slice(0, -1).map((k) => caches.delete(k)));
    // every older app is deleted; an open page is told about the new version (offline.ts shows "Updated, tap to reload",
    // or reloads at once on the sign-in / staff home / Start screen)
    const apps = (await caches.keys()).filter((k) => k.startsWith('eye-app-') && k !== APP);
    await Promise.all(apps.map((k) => caches.delete(k)));
    await self.clients.claim();
    // first version with the staff sign-in gate: a device that had an older app open shows the cached old app first,
    // which skips sign-in. Reload its open pages once into this version (later updates do not force a reload).
    // DISABLED: sw-gate-only-reload — only the gate reloaded open pages:
    // if (!(await caches.has('eye-gate-v1'))) {
    //   await caches.open('eye-gate-v1');
    //   if (apps.length) for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {});
    // }
    const gate = !(await caches.has('eye-gate-v1'));
    if (gate) await caches.open('eye-gate-v1');
    // also once when this worker replaces an app of the earlier cache scheme ('eye-app-<version>'): that page runs old code
    // with no "Updated, tap to reload" bar and would stay on the old build until the next New visitor. The visitor's
    // versions and photos come back after the reload (session.ts). Later updates show the bar instead.
    const oldScheme = apps.some((k) => !k.startsWith('eye-app-2-'));
    if ((gate && apps.length) || oldScheme) for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {});
  })());
});

// the page asks which version this worker serves (offline.ts): a new version only when it differs from the one the page
// started with (registering the same worker again is no update)
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'eye-version' && e.ports && e.ports[0]) e.ports[0].postMessage({ version: VERSION });
});

// /privacy and /terms are plain pages from the server, never the app shell
const page = (p) => !/^\/(privacy|terms)\/?$/.test(p) && !p.startsWith('/admin') && !p.startsWith('/api/') && !p.startsWith('/studio/') && !/\.[a-z0-9]+$/i.test(p);
const good = (r) => r && r.ok && !(r.headers.get('content-type') || '').includes('text/html');

async function data(req, ev) {
  const c = await caches.open(DATA);
  const save = (r) => { if (good(r)) ev.waitUntil(c.put(req.url, r.clone()).catch(() => {})); return r; };
  if (/\.json$/.test(new URL(req.url).pathname)) {
    const old = await c.match(req.url, { ignoreVary: true });
    if (!old) return save(await fetch(req));
    const stop = new AbortController();
    const t = setTimeout(() => stop.abort(), 2500);
    try { const r = await fetch(req.url, { signal: stop.signal }); return good(r) ? save(r) : old; } catch { return old; } finally { clearTimeout(t); }
  }
  const hit = await c.match(req.url, { ignoreVary: true });
  // a versioned image (?v=) never changes; others are refreshed behind the scenes
  const fresh = () => fetch(req).then(save);
  if (hit) { if (!new URL(req.url).search) ev.waitUntil(fresh().catch(() => {})); return hit; }
  return fresh();
}

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;
  if (e.request.mode === 'navigate') {
    if (page(u.pathname)) e.respondWith(caches.open(APP).then((c) => c.match('/', { ignoreVary: true })).then((r) => r || fetch(e.request)));
    return;
  }
  if (u.pathname.startsWith('/studio/')) return e.respondWith(data(e.request, e));
  if (SHELL.includes(u.pathname) || u.pathname.startsWith('/assets/')) {
    e.respondWith(caches.open(APP).then((c) => c.match(u.pathname, { ignoreVary: true })).then((r) => r || caches.match(u.pathname, { ignoreVary: true })).then((r) => r || fetch(e.request)));
  }
});
