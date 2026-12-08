// Phase 1 at 390x844 and 1440x900: room size (Small / Medium / Large with feet and metres) on the setup screen, the room
// screen, "Your designs", the share text and the lead; the budget (Low / Mid / High) after the ready look and after
// naming uploaded photos, saved with the lead, High shows every variant, no tier tags; naming chips, select several,
// auto-numbering; the admin's Price field and the leads view (admin API mocked); the tier survives the DB mapping.
// Leads are answered in the test (stubLeads); the one real POST /api/lead check is removed from leads/leads.json after.
//   node tests/phase1-size-budget.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { stubLeads, details, saved } from './flow-util.mjs';
import { toRows, fromRows } from '../web/db/mapping.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP phase1-size-budget: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../test-output/', import.meta.url).pathname; mkdirSync(OUT, { recursive: true });
const PHOTOS = `${homedir()}/Downloads/test-photos/`;
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); };
const ds = await (await fetch(BASE + '/studio/catalogue/dataset.json')).json();

// ---- the tier survives a database save (dataset -> rows -> dataset) ----
{
  const d = structuredClone(ds);
  const t = d.categories.flatMap((c) => c.types ?? []).find((x) => x.id === 'wooden-flooring');
  t.variants[0].tier = 'luxury';
  const r = toRows(d);
  const back = fromRows({ ...r, settings: r.settings });
  const bt = back.categories.flatMap((c) => c.types ?? []).find((x) => x.id === 'wooden-flooring');
  check(bt?.variants[0].tier === 'luxury', `db mapping lost the tier: ${bt?.variants[0].tier}`);
}

const b = await chromium.launch();
for (const [w, h] of [[390, 844], [1440, 900]]) {
  const n = `${w}x${h}`;
  // ---------- demo room: size, budget after the ready look, tiers, Your designs, share ----------
  {
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, hasTouch: w < 760 });
    const leads = await stubLeads(ctx); const p = await ctx.newPage(); const s = (ms) => p.waitForTimeout(ms);
    p.on('pageerror', (e) => problems.push(`${n}: ${e.message}`));
    const st = (fn, a) => p.evaluate(fn, a);
    await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]');
    await p.click('[data-testid=welcome-room-living-01]'); await p.waitForSelector('[data-testid=open-room]'); await s(400);
    check((await p.textContent('[data-testid=size-medium]')).includes("12' x 16'"), `${n}: medium size label ${await p.textContent('[data-testid=size-medium]')}`);
    check(await p.getAttribute('[data-testid=size-medium]', 'aria-checked') === 'true', `${n}: Medium is not the default`);
    // budget is asked on this screen, after the theme (ready look)
    const order = await p.evaluate(() => { const t = document.querySelector('.themes'), bp = document.querySelector('[data-testid=budget-pick]'); return !!t && !!bp && !!(t.compareDocumentPosition(bp) & Node.DOCUMENT_POSITION_FOLLOWING); });
    check(order, `${n}: budget is not after the ready looks`);
    check((await p.textContent('[data-testid=budget-pick]')).replace(/\s+/g, ' ').match(/Low.*Mid.*High/), `${n}: budget labels`);
    await p.click('[data-testid=size-large]'); await p.click('[data-testid=budget-luxury]'); await s(200);
    check((await p.textContent('[data-testid=setup-summary]')).includes("Large · 14' x 20' (4.3 x 6.1 m)"), `${n}: setup summary ${await p.textContent('[data-testid=setup-summary]')}`);
    if (w === 390) await p.screenshot({ path: `${OUT}phase1-${n}-setup.png`, fullPage: true });
    await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]'); await s(1200);
    check((await p.textContent('[data-testid=room-size]')).includes("Large · 14' x 20'"), `${n}: room chip ${await p.textContent('[data-testid=room-size]')}`);
    check((await p.textContent('[data-testid=budget-chip]')).trim() === 'High', `${n}: budget chip ${await p.textContent('[data-testid=budget-chip]')}`);
    check(await st(() => window.__agneya.store.getState().lead?.budget) === 'luxury', `${n}: lead budget not saved`);
    await s(400);
    check(leads.some((l) => l.budget === 'luxury'), `${n}: no lead sent with the budget`);
    // change the size on the room screen
    await p.click('[data-testid=room-size]'); await p.waitForSelector('[data-testid=size-sheet]');
    await p.click('[data-testid=size-sheet] [data-testid=size-small]'); await s(500);
    check((await p.textContent('[data-testid=room-size]')).includes("Small · 10' x 12'"), `${n}: room chip after change ${await p.textContent('[data-testid=room-size]')}`);
    // budget chip: changeable later
    await p.click('[data-testid=budget-chip]'); await p.waitForSelector('[data-testid=budget-sheet]');
    await p.click('[data-testid=budget-sheet] [data-testid=budget-premium]'); await s(500);
    check((await p.textContent('[data-testid=budget-chip]')).trim() === 'Mid', `${n}: budget chip after change`);
    await p.click('[data-testid=budget-chip]'); await p.click('[data-testid=budget-sheet] [data-testid=budget-luxury]'); await s(500);
    if (w === 390) await p.screenshot({ path: `${OUT}phase1-${n}-room.png` });
    // tiers: the floor's wooden flooring variants, luxury ones first with a tag, then the rest
    const floor = await st(() => { const g = window.__agneya.store.getState(); const m = g.data.dataset.objectMap['living-01'] ?? {}; return Object.keys(m).find((k) => /floor/.test(k)) ?? Object.keys(m)[0]; });
    await st((id) => window.__agneya.store.getState().select(id), floor);
    await p.waitForSelector('.editor .grid .tile');
    await p.locator('[data-testid=step-type]').click(); await s(300);
    const wf = p.locator('[data-testid=type-wooden-flooring]');
    check(await wf.count() === 1, `${n}: no wooden flooring type for the floor`);
    if (!(await wf.getAttribute('aria-pressed') === 'true')) { await wf.click(); await s(500); }
    if ((await p.getAttribute('.editor .grid', 'data-step')) !== 'variant') { await p.locator('[data-testid=step-variant]').click(); await s(300); }
    await p.waitForSelector('.grid[data-step=variant]'); await s(300);
    const tiles = await p.$$eval('.grid[data-step=variant] .tile', (e) => e.map((t) => ({ id: t.dataset.testid, tier: t.querySelector('[data-testid=tier-tag]')?.dataset.tier, match: !!t.querySelector('.tier.match') })));
    // budget = number of options now (High shows all), no tier tags for visitors
    const all = await st(() => window.__agneya.store.getState().data.types.get('wooden-flooring').variants.length);
    check(tiles.length === all && tiles.every((t) => !t.tier), `${n}: High budget should show all ${all} variants with no tier tags ${JSON.stringify(tiles)}`);
    if (w === 390) await p.screenshot({ path: `${OUT}phase1-${n}-tiers.png` });
    await p.locator('.grid[data-step=variant] .tile').first().click(); await s(450);
    await saved(p);
    // Your designs: size line
    await p.click('[data-testid=design-all]'); await p.waitForSelector('[data-testid=design-sheet]');
    const dl = await p.textContent('[data-testid=designs-size]');
    check(dl.includes("Small · 10' x 12' (3.0 x 3.7 m)") && dl.includes('High budget'), `${n}: Your designs size ${dl}`);
    await p.click('[data-testid=design-close]'); await s(400);
    // share text
    await p.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; });
    await p.click('[data-testid=top-share]'); await p.waitForSelector('[data-testid=takehome]');
    await p.waitForFunction(() => document.querySelector('[data-testid=design-link]')?.textContent);
    await p.click('[data-testid=share]'); await s(200);
    const opened = decodeURIComponent(await p.evaluate(() => window.__opened[0] ?? ''));
    check(opened.includes("Small · 10' x 12' (3.0 x 3.7 m)"), `${n}: share text ${opened}`);
    // the lead carries the room size (after the 1.5 s debounce)
    await s(2200);
    const last = [...leads].reverse().find((l) => l.sizes);
    check(last?.sizes?.some((x) => x.includes("Small · 10' x 12'")), `${n}: lead sizes ${JSON.stringify(last?.sizes)}`);
    await ctx.close();
  }
  // ---------- upload: naming chips, select several, numbering, budget after naming ----------
  {
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, hasTouch: w < 760 });
    const leads = await stubLeads(ctx); const p = await ctx.newPage(); const s = (ms) => p.waitForTimeout(ms);
    p.on('pageerror', (e) => problems.push(`${n} upload: ${e.message}`));
    await p.goto(BASE + '/'); await details(p);
    await p.setInputFiles('[data-testid=file-photo]', ['bedroom.jpg', 'bedroom.jpg', 'kitchen.jpg', 'balcony.jpg'].map((f) => PHOTOS + f));
    await p.waitForSelector('[data-testid=name-rooms]');
    for (const q of ['living-room', 'bedroom', 'master-bedroom', 'kitchen', 'bathroom', 'office', 'balcony', 'other']) check(await p.locator(`[data-testid=name-0-${q}]`).count() === 1, `${n}: chip ${q} missing`);
    await p.click('[data-testid=names-select]');
    await p.check('[data-testid=name-pick-0]'); await p.check('[data-testid=name-pick-1]');
    check((await p.textContent('[data-testid=names-picked]')).includes('2'), `${n}: picked count`);
    await p.click('[data-testid=bulk-bedroom]'); await s(200);
    check(await p.inputValue('[data-testid=name-0]') === 'Bedroom' && await p.inputValue('[data-testid=name-1]') === 'Bedroom', `${n}: bulk name`);
    check((await p.textContent('[data-testid=name-final-0]')).includes('Bedroom 1') && (await p.textContent('[data-testid=name-final-1]')).includes('Bedroom 2'), `${n}: numbering hint`);
    await p.click('[data-testid=names-select]');   // done
    await p.click('[data-testid=name-2-kitchen]');
    await p.click('[data-testid=name-3-other]'); await s(100);
    check(await p.inputValue('[data-testid=name-3]') === '' && await p.evaluate(() => document.activeElement?.dataset.testid) === 'name-3', `${n}: Other does not ask for a name`);
    await p.keyboard.type('Sun deck');
    // budget asked after the names, before the rooms open
    const after = await p.evaluate(() => { const names = document.querySelector('.names'), bp = document.querySelector('[data-testid=name-rooms] [data-testid=budget-pick]'); return !!bp && !!(names.compareDocumentPosition(bp) & Node.DOCUMENT_POSITION_FOLLOWING); });
    check(after, `${n}: no budget after naming`);
    await p.click('[data-testid=name-rooms] [data-testid=budget-value]');
    if (w === 390) await p.screenshot({ path: `${OUT}phase1-${n}-names.png` });
    await p.click('[data-testid=names-continue]'); await p.waitForSelector('[data-testid=tool-draw]'); await s(800);
    const names = await p.evaluate(() => window.__agneya.store.getState().rooms.filter((r) => r.id.startsWith('custom')).map((r) => r.name));
    check(names.join('|') === 'Bedroom 1|Bedroom 2|Kitchen|Sun deck', `${n}: rooms ${names}`);
    check(await p.evaluate(() => window.__agneya.store.getState().lead?.budget) === 'value' && leads.some((l) => l.budget === 'value'), `${n}: upload budget not saved`);
    check((await p.textContent('[data-testid=room-size]')).includes("Medium · 12' x 14'"), `${n}: own photo size ${await p.textContent('[data-testid=room-size]')}`);
    check((await p.textContent('[data-testid=budget-chip]')).trim() === 'Low', `${n}: upload budget chip`);
    await ctx.close();
  }
}

// ---------- admin (API mocked): Price field on a variant, budget + sizes in the leads view ----------
{
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  const lead = { id: 's_20261207_tst01', name: 'Phase Test', phone: '9876543210', email: 'phase@example.com', consent: true, createdAt: '2026-12-07T10:00:00.000Z', updatedAt: '2026-12-07T10:05:00.000Z', room: 'Living room', choices: ['Living room › Floor: Wooden flooring'], budget: 'luxury', sizes: ["Living room: Small · 10' x 12' (3.0 x 3.7 m)"] };
  let put = null;
  await ctx.route('**/api/admin/**', (r) => {
    const a = new URL(r.request().url()).pathname.split('/').pop();
    if (a === 'session') return r.fulfill({ json: { ok: true, storage: 'local' } });
    if (a === 'dataset' && r.request().method() === 'PUT') { put = r.request().postDataJSON(); return r.fulfill({ json: { ok: true, storage: 'local', rev: 2 } }); }
    if (a === 'dataset') return r.fulfill({ json: ds, headers: { 'X-Rev': '1' } });
    if (a === 'leads') return r.fulfill({ json: { store: 'file', leads: [lead], deleted: [], restoreDays: 30 } });
    if (a === 'client-history') return r.fulfill({ json: { rooms: [] } });
    return r.fulfill({ json: {} });
  });
  const p = await ctx.newPage(); const s = (ms) => p.waitForTimeout(ms);
  p.on('pageerror', (e) => problems.push(`admin: ${e.message}`));
  await p.goto(BASE + '/admin?open=all'); await p.waitForSelector('[data-testid=node-variant]', { timeout: 15000 }).catch(() => {});
  if (await p.locator('[data-testid=node-variant]').count()) {
    await p.locator('[data-testid=node-variant]').first().click(); await p.waitForSelector('[data-testid=field-tier]');
    check((await p.textContent('[data-testid=field-tier] option[value=""]')).startsWith('Automatic ('), 'admin: no automatic tier');
    await p.selectOption('[data-testid=field-tier]', 'luxury'); await s(300);
    check(await p.inputValue('[data-testid=field-tier]') === 'luxury', 'admin: tier not set');
    await p.screenshot({ path: `${OUT}phase1-admin-price.png` });
  } else problems.push('admin: no variant node (mocked admin did not open)');
  await p.click('[data-testid=tab-leads]'); await p.waitForSelector('[data-testid=lead-row]');
  check((await p.textContent('[data-testid=lead-budget]')).includes('High'), 'admin: no budget in leads');
  check((await p.textContent('[data-testid=lead-sizes]')).includes("Small · 10' x 12'"), 'admin: no sizes in leads');
  await p.click('[data-testid=lead-row]'); await p.waitForSelector('[data-testid=visit-budget]');
  check((await p.textContent('[data-testid=visit-sizes]')).includes('Living room'), 'admin: no sizes in the client panel');
  await p.screenshot({ path: `${OUT}phase1-admin-leads.png` });
  void put;
  await ctx.close();
}

// ---------- POST /api/lead keeps budget + sizes (local file mode), then the test lead is removed ----------
{
  const file = new URL('../leads/leads.json', import.meta.url).pathname;
  const before = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const id = `s_20261207_p1${Math.random().toString(36).slice(2, 6)}`;
  const res = await fetch(BASE + '/api/lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, name: 'Phase Test', phone: '9876543210', email: 'phase@example.com', consent: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), room: 'Living room', choices: [], budget: 'premium', sizes: ["Living room: Medium · 12' x 16' (3.7 x 4.9 m)"] }) });
  const out = await res.json();
  if (out.stored && existsSync(file)) {
    const row = JSON.parse(readFileSync(file, 'utf8')).find((l) => l.id === id);
    check(row?.budget === 'premium' && row?.sizes?.[0]?.includes("12' x 16'"), `api/lead dropped budget/sizes: ${JSON.stringify(row)}`);
    const list = JSON.parse(readFileSync(file, 'utf8')).filter((l) => l.id !== id);
    if (before === null && !list.length) rmSync(file); else writeFileSync(file, JSON.stringify(list, null, 1));
  } else console.log('note: /api/lead not stored here (no local store), skipped the server check');
}
await b.close();
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('phase1 ok');
