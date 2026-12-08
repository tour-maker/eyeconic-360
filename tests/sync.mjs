// Designs and versions offline, then synced (BUG-REPORT.md #16): a visitor with no connection gives their details, picks
// in two rooms and makes a Generate preview version; nothing is lost (it waits on the device). Back online: exactly one
// POST /api/designs per room with the newest copy; more syncs send nothing again; a later change sends that room only;
// a new visitor does not lose the previous visitor's unsent copy. /api/lead and /api/designs are stubbed and recorded.
//   node tests/sync.mjs http://localhost:4310
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, prep, saved, generate, pickCatalogue } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP sync: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] || 'http://localhost:4310';
const problems = []; const check = (ok, m) => { if (!ok) problems.push(m); else console.log('ok -', m); };
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
let offline = false; const calls = [], leads = [], order = [];
await stubLeads(ctx, leads);
await ctx.route('**/api/lead', (r) => { if (offline) return r.abort('internetdisconnected'); leads.push(r.request().postDataJSON()); order.push('lead'); return r.fulfill({ status: 200, json: { ok: true, stored: true } }); });
await ctx.route('**/api/designs', (r) => { if (offline) return r.abort('internetdisconnected'); calls.push(r.request().postDataJSON()); order.push('design'); return r.fulfill({ status: 200, json: { ok: true, stored: true } }); });
await ctx.route('**/api/generate/providers', (r) => (offline ? r.abort('internetdisconnected') : r.fulfill({ status: 200, json: { providers: [] } })));
const setOffline = async (on) => { offline = on; await ctx.setOffline(on); if (!on) await p.evaluate(() => dispatchEvent(new Event('online'))); };
const p = await ctx.newPage(); p.on('dialog', (d) => d.accept()); p.on('pageerror', (e) => problems.push('page error: ' + e.message));
const s = (ms) => p.waitForTimeout(ms);
const queue = () => p.evaluate(() => Object.values(JSON.parse(localStorage.getItem('eye_designs') ?? '{}')));
const pick = async (obj) => {
  await pickCatalogue(p, obj);
};
const openRoom = async (id) => {
  const name = await p.evaluate((r) => { const st = window.__agneya.store.getState(); st.start(r); return st.rooms.find((x) => x.id === r)?.name; }, id);
  await p.waitForSelector(`[data-testid=composite][aria-label="${name} photo"]`, { timeout: 20000 }); await s(900);
};

try {
  await p.goto(BASE + '/'); await p.waitForFunction(() => localStorage.getItem('eye_offline'), null, { timeout: 120000 }); // the app is stored for offline use
  // 1. no connection for the whole visit
  await setOffline(true);
  await details(p); await p.click('[data-testid=how-demo]'); await p.waitForSelector('[data-testid=welcome-room-living-01]');
  await openRoom('living-01'); await pick('sofa-1'); await generate(p); await pick('wall-1');
  await openRoom('kitchen-01'); await pick('cabinets-1');
  // a copy is made ~2 s after the last change
  await p.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('eye_designs') ?? '{}')).length === 2 && Object.values(JSON.parse(localStorage.getItem('eye_designs'))).every((e) => Object.keys(e.data.choices).length), null, { timeout: 10000 }).catch(() => {});
  const leadId = await p.evaluate(() => window.__agneya.store.getState().lead.id);
  let q = await queue();
  check(q.length === 2 && q.every((e) => !e.sent && e.leadId === leadId), `offline: both rooms wait on the device (${q.map((e) => `${e.roomKey}:${e.sent}`)})`);
  const living = q.find((e) => e.roomKey === 'living-01');
  check(living?.data.versions.length >= 2 && Object.keys(living.data.choices).length >= 2, 'offline: living room keeps its Generate preview version and the newer pick');
  check(living?.roomName && living.roomName !== 'living-01', `room name kept (${living?.roomName})`);
  check(!JSON.stringify(q).includes('data:'), 'no pictures (data URLs) in the queue');
  check(calls.length === 0, 'nothing sent while offline');

  // 2. back online: one POST per room, the newest copy, after the lead
  await setOffline(false);
  await p.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('eye_designs') ?? '{}')).every((e) => e.sent), null, { timeout: 30000 }).catch(() => {});
  q = await queue();
  check(q.every((e) => e.sent), 'online: all marked sent');
  check(calls.length === 2 && new Set(calls.map((c) => c.roomKey)).size === 2, `online: exactly one POST per room (${calls.map((c) => c.roomKey)})`);
  check(calls.every((c) => JSON.stringify(c.data) === JSON.stringify(q.find((e) => e.roomKey === c.roomKey).data) && c.leadId === leadId), 'online: each POST holds the latest data');
  check(order.indexOf('lead') > -1 && order.indexOf('lead') < order.indexOf('design'), 'the lead goes before its designs');

  // 3. more syncs (reconnect, back to the tab) send nothing again
  await p.evaluate(() => { dispatchEvent(new Event('online')); document.dispatchEvent(new Event('visibilitychange')); }); await s(3000);
  check(calls.length === 2, `repeated syncs make no duplicates (${calls.length})`);
  // a later change sends that room only
  await pick('cabinets-1'); await s(1000); await p.locator('[data-testid^=generate]').count() && await generate(p); await s(3500);
  check(calls.length === 3 && calls[2].roomKey === 'kitchen-01', `a later change sends only that room (${calls.slice(2).map((c) => c.roomKey)})`);

  // 4. the next visitor does not lose the previous visitor's unsent copy
  await setOffline(true);
  await pick('wall-1'); await s(400);
  await p.evaluate(() => window.__agneya.store.getState().newVisitor()); // straight away, inside the 2 s wait
  q = await queue();
  check(q.some((e) => e.leadId === leadId && e.roomKey === 'kitchen-01' && !e.sent), 'new visitor: the previous visitor\'s last change is kept, unsent');
  await p.goto(BASE + '/'); await details(p, { name: 'Second Visitor', phone: '9123456780', email: 'two@example.com' });
  const before = calls.length;
  await setOffline(false);
  await p.waitForFunction((id) => Object.values(JSON.parse(localStorage.getItem('eye_designs') ?? '{}')).filter((e) => e.leadId === id).every((e) => e.sent), leadId, { timeout: 30000 }).catch(() => {});
  check(calls.length === before + 1 && calls.at(-1).leadId === leadId && calls.at(-1).roomKey === 'kitchen-01', 'back online: sent under the first visitor\'s id');
} catch (e) { problems.push('crashed: ' + e.message); }
await b.close();
if (problems.length) { console.log('\nProblems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('\nAll sync checks passed');
