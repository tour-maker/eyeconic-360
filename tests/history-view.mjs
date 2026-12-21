// History view (room screen, "History" in the versions row): every version with its picture and what changed against the
// version it was built on, newest first; tap one to view it, "Continue from this" puts it on show (new edits build on it).
// Works offline (thumbs + changes kept on the device). "Your earlier work" opens a room with its newest picture on show (no sheet asking which version).
// Phone 390x844 and desktop 1440x900.   node tests/history-view.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { mkdirSync } from 'node:fs';
import { stubLeads, details, openRoom, saved, generate } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP history-view: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4300';
const OUT = new URL('../test-output/history-view/', import.meta.url).pathname; mkdirSync(OUT, { recursive: true });
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
const stubAi = async (ctx, gens = []) => {
  await ctx.route('**/api/rooms/demo', (r) => r.fulfill({ json: { token: 't', room: { id: 'srv-room' } } }));
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.endsWith('/providers')) return r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: false } });
    return r.fulfill({ json: { generations: gens } });
  });
};
const rowsOf = (p) => p.$$eval('[data-testid=history-list] > [data-testid^=history-]', (els) => els.map((e) => ({ id: e.dataset.testid.replace('history-', ''), text: e.innerText, img: e.querySelector('img')?.getAttribute('src') ?? '', ok: !!e.querySelector('img')?.naturalWidth })));
// nothing in the sheet sticks out of the screen, and the rows do not overlap each other
const layout = (p) => p.evaluate(() => {
  const bad = [], W = innerWidth, H = innerHeight;
  const sh = document.querySelector('[data-testid=history]')?.getBoundingClientRect();
  if (!sh || sh.left < -1 || sh.right > W + 1 || sh.top < -1 || sh.bottom > H + 1) bad.push(`sheet ${JSON.stringify(sh)}`);
  const rows = [...document.querySelectorAll('[data-testid=history-list] > div')].map((e) => e.getBoundingClientRect());
  for (let i = 1; i < rows.length; i++) if (rows[i].top < rows[i - 1].bottom - 1) bad.push(`row ${i} overlaps`);
  for (const e of document.querySelectorAll('[data-testid=history] button, [data-testid=history] img')) { const r = e.getBoundingClientRect(); if (r.width && (r.right > W + 1 || r.left < -1)) bad.push(`${e.dataset.testid ?? e.tagName} off screen`); }
  return bad;
});

for (const [W, H] of [[390, 844], [1440, 900]]) {
  const tag = `${W}x${H}`;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H } });
  await stubLeads(ctx); await stubAi(ctx);
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]'); await openRoom(p); await p.waitForTimeout(1000);
  const st = (f, a) => p.evaluate(f, a);
  const cur = () => st(() => { const s = window.__agneya.store.getState(); return s.verCur[s.roomId]; });
  const pick = async (oid) => {
    await st((id) => window.__agneya.store.getState().select(id), oid); await p.waitForSelector('[data-state=object] .grid .tile');
    await p.locator('[data-state=object] .grid .tile:not(.on)').first().click(); await saved(p); await p.waitForTimeout(300);
  };
  await pick('floor-1'); await generate(p);   // V2
  await pick('wall-1'); await generate(p);    // V3
  // the History button sits in the versions row, clear of the V buttons
  const hb = await p.evaluate(() => { const h = document.querySelector('[data-testid=history-open]')?.getBoundingClientRect(), v = document.querySelector('[data-testid=ver-3]')?.getBoundingClientRect();
    return h && v ? { vis: h.width > 0 && h.right <= innerWidth + 1, clear: h.left >= v.right - 1 || h.right <= v.left + 1 } : null; });
  check(hb?.vis && hb?.clear, `${tag}: History button ${JSON.stringify(hb)}`);
  await p.click('[data-testid=history-open]'); await p.waitForSelector('[data-testid=history]'); await p.waitForTimeout(900);
  let rows = await rowsOf(p);
  check(rows.map((r) => r.id).join(',') === 'v2,v1,v0', `${tag}: order ${rows.map((r) => r.id)}`);
  check(/Floor → /.test(rows[1]?.text) && !/Wall → /.test(rows[1]?.text), `${tag}: V2 changes: ${rows[1]?.text}`);
  check(/Wall → /.test(rows[0]?.text) && !/Floor → /.test(rows[0]?.text), `${tag}: V3 changes (vs V2): ${rows[0]?.text}`);
  check(rows.every((r) => r.img.startsWith('data:image') && r.ok), `${tag}: thumbs ${rows.map((r) => r.img.slice(0, 14) + (r.ok ? '' : ' (not loaded)'))}`);
  check(!(await layout(p)).length, `${tag}: layout ${await layout(p)}`);
  await p.screenshot({ path: `${OUT}${tag}.png` });
  // view one: the big picture changes, the version on show does not
  await p.click('[data-testid=history-v0]'); await p.waitForTimeout(250);
  check(await p.getAttribute('[data-testid=history-view]', 'data-k') === 'v0', `${tag}: tapping V1 did not show it`);
  check(await cur() === 2, `${tag}: viewing changed the version on show`);
  // continue from V2: History closes, V2 is on show, the next change builds on it
  await p.click('[data-testid=history-v1]'); await p.waitForTimeout(250);
  await p.click('[data-testid=history-continue]'); await p.waitForSelector('[data-testid=history]', { state: 'detached' }); await p.waitForTimeout(400);
  check(await cur() === 1, `${tag}: continue from V2 -> verCur ${await cur()}`);
  await pick('ceiling-1'); await generate(p);  // V4 on V2
  await p.click('[data-testid=history-open]'); await p.waitForSelector('[data-testid=history]'); await p.waitForTimeout(900);
  rows = await rowsOf(p);
  check(rows.map((r) => r.id).join(',') === 'v3,v2,v1,v0', `${tag}: order after V4 ${rows.map((r) => r.id)}`);
  check(/Built on V2/.test(rows[0]?.text) && /Ceiling → /.test(rows[0]?.text) && !/Wall → |Floor → /.test(rows[0]?.text), `${tag}: V4 row ${rows[0]?.text}`);
  // offline: close, go offline, reopen: same rows, pictures from the device
  await p.click('[data-testid=history-close]'); await p.waitForSelector('[data-testid=history]', { state: 'detached' });
  await ctx.setOffline(true); await p.evaluate(() => dispatchEvent(new Event('offline')));
  const net = []; p.on('request', (r) => { if (!r.url().startsWith('data:') && !r.url().startsWith('blob:')) net.push(r.url()); });
  await p.click('[data-testid=history-open]'); await p.waitForSelector('[data-testid=history]'); await p.waitForTimeout(700);
  const off = await rowsOf(p);
  check(off.length === 4 && off.every((r) => r.img.startsWith('data:image') && r.ok), `${tag}: offline thumbs ${off.map((r) => r.ok)}`);
  check(/Ceiling → /.test(off[0]?.text), `${tag}: offline changes missing`);
  check(!net.length, `${tag}: History asked the network offline: ${net.slice(0, 3)}`);
  await p.click('[data-testid=history-continue-v2]'); await p.waitForTimeout(500);
  check(await cur() === 2, `${tag}: offline continue from V3 -> ${await cur()}`);
  await ctx.setOffline(false);
  notes.push(`${tag}: ${rows.map((r) => `${r.id}[${r.text.split('\n').slice(1).join(' | ')}]`).join(' ')}`);
  await ctx.close();
}

// returning visitor: "Your earlier work" -> a sample room opens straight into History with its AI picture and changes
for (const [W, H] of [[390, 844], [1440, 900]]) {
  const tag = `earlier ${W}x${H}`;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H } });
  const gen = { id: 'g1', roomId: 'srv-room', version: 1, status: 'done', provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: `${BASE}/studio/rooms/living-01/thumb.webp`, pastedBack: true, error: null, changes: [{ label: 'Floor', line: 'Wooden flooring · Natural oak', hex: null }] };
  await stubLeads(ctx); await stubAi(ctx, [gen]);
  await ctx.route('**/api/history', (r) => r.fulfill({ json: { rooms: [{ id: '22222222-2222-4222-8222-222222222222', source: 'demo', demoRoom: 'living-01', roomType: 'living', createdAt: new Date().toISOString(), workUrl: gen.resultUrl, token: 't', generations: [gen] }] } }));
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  await p.click('[data-testid=how-earlier]'); await p.click('[data-testid=earlier-22222222-2222-4222-8222-222222222222]');
  // opens with its newest picture on show: no History sheet asking which version
  await p.waitForFunction(() => window.__agneya?.store.getState().viewAi?.version === 1, null, { timeout: 8000 }).catch(() => {});
  check(await p.evaluate(() => window.__agneya.store.getState().viewAi?.version) === 1, `${tag}: the AI picture is not on show`);
  check(!(await p.locator('[data-testid=history]').count()), `${tag}: the room still opens a History sheet`);
  await p.click('[data-testid=history-open]'); await p.waitForSelector('[data-testid=history]'); await p.waitForTimeout(800);
  const rows = await rowsOf(p);
  const ai = rows.find((r) => r.id === 'ai1' || r.id === 'v1');
  check(ai && /Floor → Wooden flooring · Natural oak/.test(ai.text), `${tag}: AI row ${JSON.stringify(rows)}`);
  check(!(await layout(p)).length, `${tag}: layout ${await layout(p)}`);
  await p.screenshot({ path: `${OUT}${tag.replace(' ', '-')}.png` });
  await ctx.close();
}
await b.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('history view ok');
