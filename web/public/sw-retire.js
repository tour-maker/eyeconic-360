// Old address (eyeconic360.vercel.app): remove the offline cache and this worker, then send the visitor to the new site.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) await caches.delete(k);
  await self.registration.unregister();
  for (const c of await self.clients.matchAll({ type: 'window' })) {
    const u = new URL(c.url);
    c.navigate('https://studio.360eye.tech' + u.pathname + u.search).catch(() => {});
  }
})()));
