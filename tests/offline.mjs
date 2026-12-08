// Offline for real. The site is served through a switch this test controls:
//   on = normal, off = connection refused (no internet), hang = accepts but never answers (bad stand Wi-Fi).
//   node tests/offline.mjs               the built site in web/dist
//   node tests/offline.mjs https://...   the live site, through a proxy that is switched off
import http from 'node:http'; import net from 'node:net'; import { readFileSync, existsSync, cpSync, mkdtempSync, writeFileSync, rmSync, appendFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, extname } from 'node:path';
import { chromium, devices } from '../web/node_modules/playwright/index.mjs';
import { details, prep, choosePath, editorTo, saved, pickCatalogue } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP offline: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const LIVE = process.argv[2];
const ROOT = new URL('../', import.meta.url).pathname, OUT = ROOT + 'test-output/';
const PW = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))[1].trim().replace(/^["']|["']$/g, '');
const problems = [], notes = []; const check = (ok, m) => { if (!ok) problems.push(m); };
let mode = 'on', store = true; const leads = []; let dist = null, server, sockets = new Set();
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.jpg': 'image/jpeg' };
let BASE, launch = {};
if (!LIVE) {
  dist = mkdtempSync(join(tmpdir(), 'eye-dist-')); cpSync(ROOT + 'web/dist', dist, { recursive: true });
  server = http.createServer((q, r) => {
    const p = new URL(q.url, 'http://x').pathname;
    if (p === '/api/lead') { let b = ''; q.on('data', (c) => (b += c)); q.on('end', () => { if (store) leads.push(JSON.parse(b)); r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify({ ok: true, stored: store })); }); return; }
    if (p.startsWith('/api/admin/')) { r.setHeader('Content-Type', 'application/json'); return r.end(p.endsWith('dataset') ? readFileSync(join(dist, 'studio/catalogue/dataset.json')) : p.endsWith('session') ? '{"ok":true,"storage":"local"}' : '{"ok":true}'); }
    let f = join(dist, p === '/admin' ? 'admin.html' : p);
    if (p === '/' || !existsSync(f) || !extname(f)) f = join(dist, p === '/admin' ? 'admin.html' : 'index.html');
    r.setHeader('Content-Type', TYPES[extname(f)] ?? 'application/octet-stream'); r.setHeader('Cache-Control', 'no-cache'); r.end(readFileSync(f));
  });
} else {
  server = http.createServer(); // CONNECT proxy
  server.on('connect', (q, c, head) => { if (mode !== 'on') { if (mode === 'off') c.destroy(); return; } const [h, port] = q.url.split(':'); const s = net.connect(port, h, () => { c.write('HTTP/1.1 200 OK\r\n\r\n'); s.write(head); s.pipe(c); c.pipe(s); }); sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => c.destroy()); c.on('error', () => s.destroy()); });
}
// the switch sits in front of everything
const gate = net.createServer((c) => { sockets.add(c); c.on('close', () => sockets.delete(c)); c.on('error', () => {}); if (mode === 'off') return c.destroy(); if (mode === 'hang') return c.resume(); const s = net.connect(server.address().port, '127.0.0.1'); sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => c.destroy()); c.pipe(s); s.pipe(c); });
await new Promise((r) => server.listen(0, '127.0.0.1', r)); await new Promise((r) => gate.listen(0, '127.0.0.1', r));
const net_ = (m) => { mode = m; for (const s of sockets) s.destroy(); sockets.clear(); };
if (LIVE) { BASE = LIVE; launch = { proxy: { server: `http://127.0.0.1:${gate.address().port}` } }; } else BASE = `http://localhost:${gate.address().port}`;
const b = await chromium.launch(launch);
const s = (p, ms) => p.waitForTimeout(ms);
const stored = (p) => p.waitForFunction(() => localStorage.getItem('eye_offline'), null, { timeout: 120000 });

async function visit(p, name, shots) { // the whole visit, with no internet
  const fails = []; p.on('requestfailed', (r) => { if (/ABORTED/.test(r.failure()?.errorText ?? '')) return; /* a picture whose screen closed while it loaded */ const u = new URL(r.url()); if (!['/api/lead', '/api/history', '/api/generate/providers', '/sw.js'].includes(u.pathname)) fails.push(u.pathname); /* lead, history and the one "is the AI here?" check: tried, silent when offline */ });
  p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  const t0 = Date.now(); await p.goto(BASE + '/'); await details(p); notes.push(`${name}: first screen ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const tap = async (id) => { await prep(p, id); await p.locator(`[data-testid=${id}]`).first().evaluate((e) => e.click()); await s(p, 450); };
  await tap('how-demo'); await p.waitForSelector('[data-testid=welcome-room-living-01]'); await s(p, 900);
  // Back with pending changes asks first: Generate preview keeps them as a version
  const backTo = async (id) => { for (let k = 0; k < 6 && !(await p.locator(`[data-testid=${id}]`).isVisible().catch(() => false)); k++) { await tap('back'); if (await p.locator('[data-testid=leave-generate]').isVisible().catch(() => false)) await tap('leave-generate'); } };
  for (const [room, obj] of [['kitchen-01', 'cabinets-1'], ['bedroom-01', 'bed-1'], ['living-01', 'sofa-1']]) {
    await tap(`welcome-room-${room}`); await tap('open-room'); await p.waitForSelector('[data-testid=composite]', { timeout: 20000 }); await p.waitForFunction(() => window.__agneya?.audit); await s(p, 900);
    // the room opens on a ready look: its pre-made AI picture, stored for offline use
    check(await p.$eval('[data-testid=look-shot]', (i) => i.complete && i.naturalWidth > 0).catch(() => false), `${name} ${room}: ready look picture not shown offline`);
    await pickCatalogue(p, obj); await s(p, 400);
    // a custom choice offline: the original photo and a short note (no on-device patches)
    check(await p.locator('[data-testid=offline-note]').count() === 1, `${name} ${room}: no "Preview needs internet" note`);
    const a = await p.evaluate(() => window.__agneya.audit()); check(a.outsideChanged === 0 && a.insideChanged === 0, `${name} ${room}: patches drawn offline ${JSON.stringify(a)}`);
    if (room !== 'living-01') await backTo('welcome-room-living-01');
  }
  await choosePath(p, 'wall-1', ['type-wallpaper', 'variant-botanical'], { save: false }); await editorTo(p, 'wall-1', 'colour');
  const imgs = await p.evaluate(async () => { const out = []; for (const i of document.querySelectorAll('.editor img')) { if (!i.complete) await new Promise((r) => { i.onload = i.onerror = r; }); if (!i.naturalWidth) out.push(i.src); } for (const c of document.querySelectorAll('.grid .flat')) { const m = /url\("([^"]+)"\)/.exec(c.style.background || c.style.backgroundImage); if (m) { const r = await fetch(m[1]).catch(() => null); if (!r?.ok) out.push(m[1]); } } return out; });
  check(!imgs.length, `${name}: pictures missing offline: ${imgs.slice(0, 3)}`);
  if (shots) await p.screenshot({ path: OUT + `offline-${name}-room.png` });
  if (await p.locator('[data-testid=colour-wallpaper_green]').count()) await tap('colour-wallpaper_green'); await saved(p); await tap('top-share'); await p.waitForSelector('.qr svg'); check(await p.locator('.qr svg').count() === 1, `${name}: QR offline`);
  if (shots) await p.screenshot({ path: OUT + `offline-${name}-takehome.png` });
  // PDF viewer (its own file) and a refresh in the middle of a visit
  await tap('finish-close'); await s(p, 400); await p.reload(); await p.waitForSelector('[data-testid=composite]', { timeout: 20000 }); await s(p, 500);
  check(await p.evaluate(() => Object.keys(window.__agneya.store.getState().choices['living-01'] ?? {}).length) >= 2, `${name}: refresh lost the design`);
  await backTo('how-demo'); await p.setInputFiles('[data-testid=file-pdf]', ROOT + 'tests/fixtures/brochure.pdf'); await p.waitForFunction(() => document.querySelectorAll('.page-thumb img').length === 5, null, { timeout: 30000 });
  check(!fails.length, `${name}: failed requests ${[...new Set(fails)].slice(0, 5)}`);
}

for (const [name, opts] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['phone-390', { ...devices['iPhone 13'], defaultBrowserType: undefined }]]) {
  mode = 'on'; const ctx = await b.newContext(opts); await ctx.addInitScript(() => localStorage.setItem('eye_staff', JSON.stringify({ until: Date.now() + 3600e3 }))); /* staff mode: Finish visit is a staff button */
  // 1. after the first normal load everything is stored by itself
  let p = await ctx.newPage(); await p.goto(BASE + '/'); await stored(p); const st = JSON.parse(await p.evaluate(() => localStorage.getItem('eye_offline')));
  notes.push(`${name}: stored after first load: ${st.files} files, ${(st.bytes / 1048576).toFixed(1)} MB`); await p.close();
  // 2. off: browser tab opened fresh
  net_('off'); await s(p = await ctx.newPage(), 300); await p.close(); leads.length = 0;
  check(await fetch(BASE, LIVE ? { signal: AbortSignal.abort() } : {}).then(() => false, () => true), 'the switch is not off');
  p = await ctx.newPage(); await visit(p, name, true);
  const wait = await p.evaluate(() => JSON.parse(localStorage.getItem('eye_leads')).map((l) => l.sent)); check(wait.length === 1 && wait[0] === false, `${name}: queued ${wait}`);
  // a second visitor, still offline
  await p.goto(BASE + '/'); p.on('dialog', (d) => d.accept()); await p.evaluate(() => window.__agneya.store.getState().newVisitor()); await details(p, { name: 'Second Visitor', phone: '9123456780', email: 'two@example.com' });
  check(await p.evaluate(() => JSON.parse(localStorage.getItem('eye_leads')).length) === 2, `${name}: second lead not queued`); check(leads.length === 0, 'a lead arrived while off');
  await p.goto(BASE + '/living?sofa=emerald-velvet'); await p.waitForSelector('[data-testid=composite]', { timeout: 20000 });
  // 3. back on: both go out by themselves
  net_('on');
  if (!LIVE) { await p.evaluate(() => dispatchEvent(new Event('online'))); await p.waitForFunction(() => JSON.parse(localStorage.getItem('eye_leads')).every((l) => l.sent), null, { timeout: 80000 }); check(new Set(leads.map((l) => l.phone)).size === 2 && leads.some((l) => l.choices?.length), `${name}: leads after reconnect ${leads.length}`); notes.push(`${name}: ${new Set(leads.map((l) => l.id)).size} queued leads sent on reconnect`); leads.length = 0; }
  // 4. hanging Wi-Fi: still opens
  net_('hang'); const h = await ctx.newPage(); const t = Date.now(); await h.goto(BASE + '/living', { timeout: 20000 }); await h.waitForSelector('[data-testid=composite]', { timeout: 20000 }); notes.push(`${name}: room with hanging Wi-Fi ${((Date.now() - t) / 1000).toFixed(1)} s`);
  net_('on'); await ctx.close();
}
// 5. leads never lost when no store is set up yet (like the live site now)
if (!LIVE) {
  store = false; const ctx = await b.newContext(); const p = await ctx.newPage(); await p.goto(BASE + '/'); await details(p); await s(p, 700); check(await p.evaluate(() => JSON.parse(localStorage.getItem('eye_leads'))[0].sent) === false, 'unstored lead marked sent');
  store = true; await p.waitForFunction(() => JSON.parse(localStorage.getItem('eye_leads'))[0].sent, null, { timeout: 75000 }); notes.push('unsent lead retried on its own within a minute'); await ctx.close();
}
// 6. admin button on a fresh browser
{
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); await p.goto(BASE + '/admin?view=canvas');
  if (LIVE) { await (await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), p).fill('[data-testid=password]', PW); await p.click('[data-testid=login]'); }
  await p.click('[data-testid=admin-more]'); await p.click('[data-testid=prepare-offline]');
  await p.waitForSelector('[data-testid=prepare-offline][data-state=ready]', { timeout: 180000 }); notes.push('admin: ' + await p.textContent('.admin-toast.ok')); await p.screenshot({ path: OUT + 'offline-admin-ready.png' });
  net_('off'); const v = await ctx.newPage(); await visit(v, 'after-admin', false); await v.close(); net_('on');
  const a = await ctx.newPage(); await a.goto(BASE + '/admin?view=canvas'); check(await a.locator('input[type=password], [data-testid=prepare-offline]').first().waitFor({ state: 'attached' }).then(() => true), 'admin must not be replaced by the visitor app');
  // a broken download says so and is not "ready"
  const c2 = await b.newContext({ viewport: { width: 1440, height: 900 } }); const q = await c2.newPage(); await q.goto(BASE + '/admin?view=canvas'); if (LIVE) { await (await q.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), q).fill('[data-testid=password]', PW); await q.click('[data-testid=login]'); } await q.click('[data-testid=admin-more]');
  net_('off'); await q.click('[data-testid=prepare-offline]'); await q.waitForSelector('.admin-toast:not(.ok)', { timeout: 60000 }); check(await q.getAttribute('[data-testid=prepare-offline]', 'data-state') === 'idle', 'failed download shown as ready'); notes.push('failed download: ' + await q.textContent('.admin-toast')); net_('on'); await c2.close(); await ctx.close();
}
// 7. a new version is picked up, and the next visitor gets it
if (!LIVE) {
  const ctx = await b.newContext(); let p = await ctx.newPage(); await p.goto(BASE + '/'); await stored(p); await p.close();
  const idx = join(dist, 'index.html'); writeFileSync(idx, readFileSync(idx, 'utf8').replace('<title>', '<title>NEW ')); const sw = join(dist, 'sw.js'); writeFileSync(sw, readFileSync(sw, 'utf8').replace(/const VERSION = '\w+'/, "const VERSION = 'newversion'"));
  p = await ctx.newPage(); await p.goto(BASE + '/'); check(!(await p.title()).startsWith('NEW'), 'old version should open first'); await p.waitForFunction(() => window.__eyeUpdate, null, { timeout: 30000 });
  await details(p); p.on('dialog', (d) => d.accept()); await p.click('[data-testid=how-demo]'); await p.click('[data-testid=welcome-room-living-01]'); await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]'); await s(p, 800); await p.click('[data-testid=top-share]'); await p.click('[data-testid=tool-new]'); await p.waitForFunction(() => document.title.startsWith('NEW'), null, { timeout: 15000 });
  // a changed dataset arrives on the next load
  const f = join(dist, 'studio/catalogue/dataset.json'); writeFileSync(f, readFileSync(f, 'utf8').replace('"name": "Living room"', '"name": "Drawing room"')); await details(p); await p.reload(); await p.click('[data-testid=how-demo]'); await p.waitForFunction(() => document.body.textContent.includes('Drawing room'), null, { timeout: 15000 }); notes.push('new app version and new dataset picked up'); await ctx.close();
}
await b.close(); gate.close(); server.close(); if (dist) rmSync(dist, { recursive: true });
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('\nProblems:\n- ' + [...new Set(problems)].join('\n- ')); process.exitCode = 1; } else console.log('\nAll offline checks passed');
process.exit();
