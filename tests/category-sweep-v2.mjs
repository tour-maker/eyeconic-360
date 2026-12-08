// Category sweep v2: every category of every demo area (dataset roomKinds + rooms/index.json). For each object of a
// multi-object category (anything but Floor / Wall / Ceiling): pick it -> go through every step (the first option that is
// not the current one) -> the editor closes -> the category badge counts the changed objects -> reopen -> it starts at
// Type with the current type ticked. Floor / Wall / Ceiling: pick -> steps -> close -> badge. Also the "Your designs"
// header fit (title on its own line, never one letter per line) at 5 sizes with a long name.
// 1440x900 for every area, 390x844 for living-01. Prints a table; exit 1 on any failure.
//   node tests/category-sweep-v2.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, openRoom } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP category-sweep-v2: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const args = process.argv.slice(2), ONLY = args.find((a) => a.startsWith('--only='))?.slice(7);
const BASE = args.find((a) => !a.startsWith('--')) ?? 'http://127.0.0.1:4351';
const ds = await (await fetch(BASE + '/studio/catalogue/dataset.json')).json();
const index = await (await fetch(BASE + '/studio/rooms/index.json')).json();
const SURF = new Set(['floor', 'wall', 'ceiling']);
const areas = index.map((r) => r.id).filter((id) => ds.roomKinds.some((k) => k.room === id));
const typeCat = new Map(ds.categories.flatMap((c) => [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)].map((t) => [t.id, c.id])));
const catOf = (room, oid) => { const s = oid.match(/^(floor|wall|ceiling)-/)?.[1]; return s && ds.objectMap[room]?.[oid] ? s : typeCat.get(ds.objectMap[room]?.[oid]); };
const rows = [], fails = [];
const b = await chromium.launch();

async function sweep(area, w, h) {
  const n = `${w}x${h}`;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, hasTouch: w < 760 });
  await stubLeads(ctx, [], { staff: false });
  const p = await ctx.newPage(); const s = (ms) => p.waitForTimeout(ms);
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]');
  await openRoom(p, area); await s(700);
  // start from the photo as it is (no theme), so the expected badge is simply the objects changed here
  await p.evaluate((id) => window.__agneya.store.setState((x) => ({ choices: { ...x.choices, [id]: {} } })), area); await s(300);
  const kind = ds.roomKinds.find((k) => k.room === area);
  const room = await (await fetch(`${BASE}/studio/rooms/${area}/room.json`)).json().catch(() => null);
  const objs = (room?.objects ?? []).map((o) => o.id).filter((oid) => kind.categories.includes(catOf(area, oid)));
  const bar = await p.$$eval('[data-testid=dock] [data-testid^=cat-]', (l) => l.map((e) => e.dataset.testid.slice(4)));
  const editorOpen = () => p.locator('[data-testid=panel][data-state=object]:not(.out)').count();
  const closeAll = async () => { for (let i = 0; i < 3 && await p.locator('[data-testid=panel]').count(); i++) { await p.locator('[data-testid=panel-close]').first().click().catch(() => {}); await s(400); } };
  const open = async (cat, oid) => {
    await p.click(`[data-testid=cat-${cat}]`); await s(350);
    if (await p.locator('[data-testid=panel][data-state=chooser]').count()) { await p.click(`[data-testid=choose-${oid}]`); await s(350); }
    await p.waitForSelector('[data-testid=panel][data-state=object] .grid.stepin', { timeout: 4000 });
    // the editor that opened must be this object's (single-object categories open it at once)
    return p.evaluate(() => window.__agneya.store.getState().selectedId);
  };
  for (const cat of kind.categories) {
    const mine = objs.filter((oid) => catOf(area, oid) === cat);
    if (!mine.length) continue;     // the bar shows only what this photo has
    const multi = !SURF.has(cat);
    if (!bar.includes(cat)) { rows.push([n, area, cat, '-', 'FAIL', 'not in the category bar']); fails.push(1); continue; }
    let changed = 0;
    for (const oid of mine) {
      const why = [];
      try {
        const sel = await open(cat, oid);
        if (sel !== oid) why.push(`opened ${sel}`);
        const steps = [];
        for (let i = 0; i < 8 && await editorOpen(); i++) {
          const st = await p.getAttribute('.editor:not(.out) .grid.stepin', 'data-step').catch(() => null);
          if (!st) break;
          steps.push(st);
          const other = p.locator('.editor:not(.out) .grid.stepin .tile:not(.on)');
          await ((await other.count()) ? other.first() : p.locator('.editor:not(.out) .grid.stepin .tile').first()).click();
          await s(650);
        }
        await s(400);
        if (await editorOpen()) why.push(`editor still open after ${steps.join('>')}`);
        const choice = await p.evaluate(([r, id]) => window.__agneya.store.getState().choices[r]?.[id], [area, oid]);
        if (!choice) why.push('no choice saved'); else changed++;
        const badge = ((await p.locator(`[data-testid=cat-${cat}] b`).textContent().catch(() => '')) ?? '').trim();
        if (badge !== String(changed)) why.push(`badge "${badge}" want ${changed}`);
        if (multi && !why.length) {
          await open(cat, oid); await s(300);
          const st = await p.getAttribute('.editor:not(.out) .grid.stepin', 'data-step');
          const on = await p.$$eval('.editor:not(.out) .grid.stepin .tile.on', (l) => l.map((e) => e.dataset.testid));
          const want = `type-${choice.type ?? ds.objectMap[area][oid]}`;
          if (st !== 'type') why.push(`reopened at ${st}`);
          else if (on.length !== 1 || on[0] !== want) why.push(`tick ${on.join(',') || 'none'} want ${want}`);
          await closeAll();
        }
        rows.push([n, area, cat, oid, why.length ? 'FAIL' : 'PASS', why.join('; ') || `${steps.join('>')}${multi ? ', reopen at Type' : ''}`]);
      } catch (e) { why.push(String(e.message).split('\n')[0]); rows.push([n, area, cat, oid, 'FAIL', why.join('; ')]); }
      if (why.length) fails.push(1);
      await closeAll();
    }
  }
  if (errs.length) { rows.push([n, area, '-', '-', 'FAIL', `page errors: ${errs[0]}`]); fails.push(1); }
  await ctx.close();
}

// "Your designs" header with a long name: the title on its own line(s), never one letter per line; nothing overflows
async function header(w, h, name) {
  const n = `${w}x${h}`;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, hasTouch: w < 760 });
  await stubLeads(ctx, [], { staff: false });
  const p = await ctx.newPage();
  await p.goto(BASE + '/'); await details(p, { name }); await p.click('[data-testid=how-demo]');
  await openRoom(p, 'living-01'); await p.waitForTimeout(700);
  const r = await p.evaluate(() => {
    const eh = document.querySelector('.edits .eh'), t = eh.querySelector(':scope > b'), col = document.querySelector('.edits').getBoundingClientRect();
    const tr = t.getBoundingClientRect(), lh = parseFloat(getComputedStyle(t).lineHeight) || 20;
    const bad = [];
    for (const e of eh.querySelectorAll('button, b')) {
      const er = e.getBoundingClientRect(); if (!er.width) continue;
      // its text fits on one line inside it (the title may wrap at word boundaries: checked by its line count)
      const rg = document.createRange(); rg.selectNodeContents(e);
      const cs = getComputedStyle(e), inner = er.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
      // line count: rects starting at least 8 px below the previous line (an icon and its text are one line)
      const tops = [...rg.getClientRects()].filter((x) => x.width > 1).map((x) => x.top).sort((a, b) => a - b);
      const lines = tops.reduce((n, t, i) => n + (i && t - tops[i - 1] > 8 ? 1 : 0), tops.length ? 1 : 0);
      if (e.tagName === 'BUTTON' && (rg.getBoundingClientRect().width > inner + 1 || lines > 1)) bad.push(`${e.dataset.testid ?? e.tagName} narrower than its content`);
      if (e.tagName === 'B') { const words = (e.firstChild?.textContent ?? '').split(/\s+/); const lw = er.width; if (lines > words.length + 1 || lw < 60) bad.push('title squeezed'); }
      if (er.left < col.left - 1 || er.right > col.right + 1) bad.push(`${e.dataset.testid ?? e.tagName} outside the column`);
    }
    const name = t.firstChild?.textContent ?? '';
    return { lines: Math.round(tr.height / lh), width: tr.width, name, bad };
  });
  const why = [...r.bad];
  if (r.lines > 2) why.push(`title ${r.lines} lines`);
  if (r.width < 120) why.push(`title ${Math.round(r.width)} px wide`);
  rows.push([n, 'living-01', 'header', r.name, why.length ? 'FAIL' : 'PASS', why.join('; ') || `${r.lines} line(s)`]);
  if (why.length) fails.push(1);
  await ctx.close();
}

if (ONLY !== 'header') { for (const a of areas) await sweep(a, 1440, 900); await sweep('living-01', 390, 844); }
// the title shows the first name: a usual long one, and a very long single word
if (ONLY !== 'sweep') for (const name of ['Harshvardhan Barot', 'Venkatanarasimharajuvaripeta Rao']) for (const [w, h] of [[390, 844], [768, 1024], [1024, 768], [1440, 900], [1920, 1080]]) await header(w, h, name);
await b.close();

const widths = [9, 11, 9, 12, 4];
console.log(['size', 'area', 'category', 'object', 'res', 'detail'].map((x, i) => x.padEnd(widths[i] ?? 0)).join(' '));
for (const r of rows) console.log(r.map((x, i) => String(x).padEnd(widths[i] ?? 0)).join(' '));
console.log(fails.length ? `\n${fails.length} FAIL` : `\nall ${rows.length} PASS`);
process.exit(fails.length ? 1 : 0);
