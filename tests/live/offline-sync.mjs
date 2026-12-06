// Wi-Fi off at the stand, against a LIVE site: details while online, then the browser goes offline; pick + Generate
// preview (quick) and Finish (QR) still work; back online, the lead (and the designs, where /api/designs exists) are
// POSTed within 70 s. The lead is real, with a test identity, recorded for cleanup (admin-live.mjs).
//   node tests/live/offline-sync.mjs <baseUrl> [size]
import { chromium } from '../../web/node_modules/playwright/index.mjs';
import { details } from '../flow-util.mjs';
import { OUT, SIZES, host, identity, record, checker, watch, leadId, report } from './util.mjs';
const BASE = (process.argv[2] ?? '').replace(/\/$/, '');
if (!/^https?:\/\//.test(BASE)) { console.log('Usage: node tests/live/offline-sync.mjs <baseUrl> [size]'); process.exit(2); }
const size = process.argv[3] ?? '1440x900', [w, h, touch] = SIZES[size];
const H = host(BASE), problems = [], notes = [], ck = checker(problems, `${H}-offline-${size}`);
const b = await chromium.launch();
// service workers on: the app's offline store is what makes the visit work without internet
const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch && w < 900 });
const p = await ctx.newPage(); p.on('dialog', (d) => d.accept());
const posts = []; let online = true;
watch(p, BASE, problems, 'offline', notes);
p.on('requestfailed', () => {});   // offline requests fail by design
ctx.on('response', async (r) => {
  const u = new URL(r.url()); if (r.request().method() !== 'POST' || !['/api/lead', '/api/designs'].includes(u.pathname)) return;
  posts.push({ path: u.pathname, status: r.status(), afterOnline: online, at: Date.now(), body: await r.json().catch(() => null) });
});
const ok = (sel, t = 15000) => p.waitForSelector(sel, { timeout: t }).then(() => true, () => false);
try {
  const who = identity('offline');
  await p.goto(BASE + '/');
  // wait for the offline store to fill (the app keeps its files after the first load)
  const st = await p.waitForFunction(() => localStorage.getItem('eye_offline'), null, { timeout: 180000 }).then(() => p.evaluate(() => JSON.parse(localStorage.getItem('eye_offline'))), () => null);
  notes.push(st ? `offline store: ${st.files} files, ${(st.bytes / 1048576).toFixed(1)} MB` : 'offline store not reported (eye_offline missing)');
  await details(p, who); await p.waitForTimeout(1500);
  const id = await leadId(p); await ck(p, !!id, 'no lead id after details');
  if (id) record(BASE, { id, ...who, size, script: 'offline-sync', stored: posts.find((x) => x.path === '/api/lead')?.body?.stored ?? null });
  // ---- Wi-Fi off
  online = false; await ctx.setOffline(true); posts.length = 0;
  await p.click('[data-testid=how-demo]'); await p.click('[data-testid=welcome-room-living-01]'); await p.click('[data-testid=open-room]');
  await ck(p, await ok('[data-testid=composite]', 30000), 'room did not open offline');
  await p.waitForTimeout(1200);
  await p.evaluate(() => window.__agneya.store.getState().select('wall-1')); await ck(p, await ok('.editor .grid .tile'), 'no editor offline');
  await p.locator('.editor .grid .tile:not(.on)').first().click(); await p.waitForTimeout(500);
  for (let i = 0; i < 6 && await p.locator('.editor[data-state=object]').count(); i++) { await p.locator('.editor .grid .tile').first().click(); await p.waitForTimeout(500); }
  if (await p.locator('.editor').count()) await p.click('[data-testid=panel-close]').catch(() => {});
  await ck(p, await ok('[data-testid=generate]'), 'no Generate preview offline');
  await p.click('[data-testid=generate]');
  await ck(p, await p.waitForSelector('[data-testid=generate]', { state: 'detached', timeout: 20000 }).then(() => true, () => false), 'Generate preview did not finish offline');
  const toast = (await p.locator('.toast').allTextContents().catch(() => [])).join(' | ');
  notes.push(`offline Generate preview: "${toast.trim()}"`);
  await p.click('[data-testid=top-share]');
  await ck(p, await ok('[data-testid=takehome] .qr svg'), 'Finish has no QR offline');
  await p.screenshot({ path: `${OUT}${H}-offline-${size}-finish.png` });
  await p.click('[data-testid=finish-close]').catch(() => {});
  const queued = await p.evaluate(() => JSON.parse(localStorage.getItem('eye_leads') ?? '[]').filter((l) => !l.sent).length);
  notes.push(`leads waiting on the device while offline: ${queued}`);
  await ck(p, posts.length === 0, `something was POSTed while offline: ${posts.map((x) => x.path)}`);
  // ---- back online
  online = true; const t0 = Date.now(); await ctx.setOffline(false); await p.evaluate(() => dispatchEvent(new Event('online')));
  const got = await p.waitForFunction(() => JSON.parse(localStorage.getItem('eye_leads') ?? '[]').every((l) => l.sent), null, { timeout: 70000, polling: 1000 }).then(() => true, () => false);
  await p.waitForTimeout(3000);
  const leadPost = posts.find((x) => x.path === '/api/lead');
  await ck(p, got && !!leadPost && leadPost.status < 400, `lead not POSTed within 70 s of going online (${posts.map((x) => `${x.path} ${x.status}`).join(', ') || 'no POSTs'})`);
  if (leadPost) notes.push(`lead POSTed ${((leadPost.at - t0) / 1000).toFixed(1)} s after going online (stored: ${leadPost.body?.stored})`);
  const d = posts.filter((x) => x.path === '/api/designs');
  if (!d.length) notes.push('no POST /api/designs seen (designs sync not in this build)');
  else if (d.every((x) => x.status === 404)) notes.push('designs sync not deployed (/api/designs 404)');
  else await ck(p, d.some((x) => x.status < 400), `/api/designs answered ${d.map((x) => x.status)}`);
} catch (e) { await ck(p, false, `stopped: ${e.message.split('\n')[0]}`); }
await b.close();
// a 404 from /api/designs is tolerated (noted above)
for (let i = problems.length - 1; i >= 0; i--) if (/HTTP 404 POST \/api\/designs/.test(problems[i])) problems.splice(i, 1);
report(`offline-sync ${H}`, problems, notes);
