// The last step of ANY object saves, shows the Undo toast and closes to the room screen: never back to a category's
// "Choose what to change" picker (that picker opens only from the category bar). Every picker category of every demo
// room (Furniture, Bedroom, Decor, ...) and an own photo (AI on, answered here: no paid calls). Also: on an upright phone
// the editor covers the whole screen (the photo is back when it closes); a changed object's picker tile shows its
// chosen swatch, not the photo crop.
//   node tests/editor-close.mjs [baseUrl]      sizes 390x844, 768x1024, 1440x900
import { chromium, devices } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP editor-close: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4302';
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const problems = [], notes = [];
const b = await chromium.launch();
const SIZES = [['phone-390', { ...devices['iPhone 13'], defaultBrowserType: undefined, viewport: { width: 390, height: 844 } }],
  ['tablet-768', { viewport: { width: 768, height: 1024 }, hasTouch: true }],
  ['desktop-1440', { viewport: { width: 1440, height: 900 } }]];
const ROOMS = (process.env.ROOMS ?? 'living-01,bedroom-01,kitchen-01,bathroom-01').split(',');

async function fakeAi(ctx) {
  const gen = { id: 'g1', roomId: 'test-room', version: 1, status: 'running', provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: null, pastedBack: false, error: null, progress: { done: 0, total: 1, current: '' }, notes: [] };
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.endsWith('/providers')) return r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } });
    if (r.request().method() === 'POST') return r.fulfill({ status: 202, json: { generation: gen } });
    if (u.pathname.endsWith('/g1')) return r.fulfill({ json: { generation: gen } });
    return r.fulfill({ json: { generations: [] } });
  });
}

for (const [vp, opts] of SIZES) {
  let ctx, p, where = vp;
  const fresh = async (ai = false) => {
    if (ctx) await ctx.close();
    ctx = await b.newContext({ serviceWorkers: 'block', ...opts });
    await stubLeads(ctx); await fakeAi(ctx);
    p = await ctx.newPage();
    p.on('pageerror', (e) => problems.push(`${where}: page error ${e.message}`));
    await p.goto(BASE + '/'); await details(p);
    if (ai) await p.evaluate(() => localStorage.setItem('eye_ai_on', '1'));
  };
  const check = (ok, m) => { if (!ok) problems.push(`${where}: ${m}`); return ok; };
  const s = (ms) => p.waitForTimeout(ms);
  const st = () => p.evaluate(() => { const x = window.__agneya.store.getState(); return { sel: x.selectedId, chooser: x.chooser, choices: x.choices[x.roomId] ?? {}, toast: x.toast, toastUndo: x.toastUndo }; });
  const state = () => p.getAttribute('.editor:not(.out)', 'data-state', { timeout: 500 }).catch(() => null);
  // take a tile not chosen yet on every step (never a ready-made option) until the object editor is gone
  const complete = async () => {
    for (let i = 0; i < 6 && await p.locator('.editor[data-state=object]:not(.out)').count(); i++) {
      const nw = p.locator('.editor[data-state=object]:not(.out) .grid .tile:not(.on):not([data-testid^=option-])');
      await ((await nw.count()) ? nw : p.locator('.editor[data-state=object]:not(.out) .grid .tile')).first().click({ timeout: 3000 }).catch(() => {}); await s(600);
    }
    await s(700);
  };
  // back on the room screen: no picker, no editor, the change saved, the toast with Undo, the photo full again
  const atRoom = async (oid, m) => {
    const x = await st();
    check(!(await p.locator('.editor').count()) && !x.sel && !x.chooser, `${m}: not back on the room screen (state=${await state()}, sel=${x.sel}, chooser=${x.chooser})`);
    if (oid) check(!!x.choices[oid], `${m}: ${oid} not saved`);
    check(await p.locator('[data-testid=undo-toast-btn]').count() === 1, `${m}: no toast with Undo`);
    const ph = await p.$eval('.frame', (f) => f.getBoundingClientRect().height).catch(() => 0);
    check(ph > 150, `${m}: the photo is not back (${Math.round(ph)} px high)`);
  };
  // the editor / picker: full screen on an upright phone, the full right column (top to bottom) otherwise
  const fullCheck = async (m) => {
    await s(450);
    const r = await p.$eval('.editor:not(.out)', (e) => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right }; }).catch(() => null);
    if (!check(!!r, `${m}: no editor`)) return;
    const W = opts.viewport.width, H = opts.viewport.height;
    check(Math.abs(r.top) <= 1 && Math.abs(r.bottom - H) <= 1, `${m}: editor ${Math.round(r.top)}..${Math.round(r.bottom)}, not the full height ${H}`);
    if (W < 760) check(Math.abs(r.left) <= 1 && Math.abs(r.right - W) <= 1, `${m}: editor ${Math.round(r.left)}..${Math.round(r.right)}, not the full width ${W}`);
    check(await p.locator('.editor:not(.out) [data-testid=panel-close]').isVisible(), `${m}: no X at the top`);
  };
  const cats = () => p.$$eval('.catbar [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));

  for (const roomId of ROOMS) {
    where = `${vp} ${roomId}`;
    await fresh();
    await p.click('[data-testid=how-demo]'); await p.waitForSelector('.rooms .rc img');
    await p.click(`[data-testid=welcome-room-${roomId}]`); await p.waitForSelector('[data-testid=open-room]'); await p.click('[data-testid=open-room]');
    await p.waitForSelector('[data-testid=composite]'); await s(1200);
    let pickers = 0;
    for (const cat of await cats()) {
      if (await p.locator('.editor').count()) { await p.evaluate(() => window.__agneya.store.getState().select(null)); await s(600); }   // left open: already reported
      await p.click(`[data-testid=cat-${cat}]`); await s(600);
      if (await p.locator('.editor').count() && (await state()) !== 'chooser') { await p.evaluate(() => window.__agneya.store.getState().select(null)); await s(600); await p.click(`[data-testid=cat-${cat}]`); await s(600); }
      if ((await state()) !== 'chooser') { if (await p.locator('.editor').count()) { await p.click('.editor:not(.out) [data-testid=panel-close]'); await s(500); } continue; }
      pickers++;
      const name = await p.locator('.editor:not(.out) .top .title span').last().textContent();
      await fullCheck(`${name} picker`);
      const ids = await p.$$eval('.editor [data-testid^=choose-]', (e) => e.map((x) => x.dataset.testid.slice(7)));
      const take = roomId === 'living-01' && cat === 'furniture' ? ids : ids.slice(0, 2);
      for (const [i, oid] of take.entries()) {
        if (i > 0) {
          if (await p.locator('.editor').count()) { await p.evaluate(() => window.__agneya.store.getState().select(null)); await s(600); }   // already reported by atRoom
          await p.click(`[data-testid=cat-${cat}]`); await s(600);
        }
        check((await state()) === 'chooser', `${name}: the bar did not open the picker before ${oid}`);
        // a changed object shows its chosen swatch (not the crop of the photo)
        for (const done of take.slice(0, i)) {
          const src = await p.getAttribute(`[data-testid=choose-${done}] img`, 'src').catch(() => null);
          const hex = await p.locator(`[data-testid=choose-${done}] .hexpic`).count();
          check(hex > 0 || (!!src && !src.startsWith('data:image/jpeg')), `${name}: changed ${done} shows the photo crop, not its swatch`);
        }
        await p.click(`[data-testid=choose-${oid}]`); await s(600);
        check((await state()) === 'object', `${name} › ${oid}: no editor`);
        await fullCheck(`${name} › ${oid} editor`);
        await complete();
        await atRoom(oid, `${name} › ${oid} finished`);
      }
    }
    if (!pickers) notes.push(`${where}: no picker category`);
  }

  // ---- an own photo (AI on, so a category opens its editor at once) ----
  where = `${vp} own photo`;
  await fresh(true); await p.waitForSelector('[data-testid=custom-card]');
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await s(900);
  const own = (await cats()).filter((c) => ['floor', 'furniture', 'bedroom', 'artifacts'].includes(c));
  for (const cat of own) {
    await p.click(`[data-testid=cat-${cat}]`); await s(600);
    if ((await state()) === 'chooser') { const first = await p.$eval('.editor [data-testid^=choose-]', (x) => x.dataset.testid); await p.click(`[data-testid=${first}]`); await s(600); }
    if (!check((await state()) === 'object', `${cat}: no editor (${await state()})`)) { await p.keyboard.press('Escape'); await s(400); continue; }
    const oid = (await st()).sel;
    await fullCheck(`${cat} editor`);
    await complete();
    await atRoom(oid, `${cat} finished`);
  }
  await ctx.close(); ctx = null;
}
await b.close();
for (const m of notes) console.log('·', m);
if (problems.length) { console.log(`\n${problems.length} problems:`); for (const m of problems) console.log('✗', m); process.exitCode = 1; } else console.log('\neditor-close: all passed');
