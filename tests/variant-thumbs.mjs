// Furniture / bedroom / decor: a chosen item shows ITS VARIANT's picture (Chesterfield shows the Chesterfield, not another
// sofa) in "Your designs" and in the "Choose what to change" picker; colour names don't name a fabric ("Grey", not "Grey linen").
//   node tests/variant-thumbs.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4300';
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const d = await (await fetch(`${BASE}/studio/catalogue/dataset.json`)).json();
const CATS = ['furniture', 'bedroom', 'artifacts'];
const types = new Map(); for (const c of d.categories) if (CATS.includes(c.id)) for (const t of c.types) types.set(t.id, t);
const FABRIC = /\b(linen|velvet|boucl[eé]|leather|cotton|wool|silk|suede|chenille)\b/i;
for (const t of types.values()) for (const v of t.variants) {
  for (const k of v.palette) check(!FABRIC.test(k.name), `${t.id}/${v.id}: colour "${k.name}" names a fabric`);
  check(v.palette.length > 0, `${t.id}/${v.id}: no colours of its own (would borrow another variant's pictures)`);
}
const b = await chromium.launch();
const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
await stubLeads(ctx);
const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(e.message));
await p.goto(BASE + '/'); await details(p);
let n = 0;
for (const room of ['living-01', 'bedroom-01']) {
  await p.evaluate((r) => { const s = window.__agneya.store.getState(); window.__agneya.store.setState({ roomId: r }); s.start(r); }, room);
  await p.waitForSelector('[data-testid=composite]', { timeout: 20000 }); await p.waitForTimeout(800);
  for (const [oid, tid] of Object.entries(d.objectMap[room])) {
    const t = types.get(tid); if (!t) continue;
    for (const v of t.variants) {
      const col = v.palette[0] ?? t.variants.flatMap((x) => x.palette)[0];   // what the visitor can pick (a variant without its own colours offers the type's)
      const c = { variant: v.id, ...(col ? { colour: col.id } : {}) };
      await p.evaluate(([o, ch]) => { const s = window.__agneya.store.getState(); window.__agneya.store.setState({ choices: { ...s.choices, [s.roomId]: { [o]: ch } } }); }, [oid, c]);
      await p.waitForTimeout(120);
      const src = await p.$eval('[data-testid=design-list] .lr img', (i) => i.getAttribute('src')).catch(() => '');
      check(src.includes(`/${tid}/${v.id}`), `${room} ${oid} ${tid}/${v.id}: Your designs shows ${src || 'no picture'}`);
      n++;
    }
  }
  // the picker: every changed object shows its variant's picture
  const pick = {}; for (const [oid, tid] of Object.entries(d.objectMap[room])) { const t = types.get(tid); if (t) { const v = t.variants.at(-1); pick[oid] = { variant: v.id, colour: (v.palette[0] ?? t.variants.flatMap((x) => x.palette)[0])?.id }; } }
  await p.evaluate((ch) => { const s = window.__agneya.store.getState(); window.__agneya.store.setState({ choices: { ...s.choices, [s.roomId]: ch } }); }, pick);
  for (const cat of ['furniture', 'bedroom', 'artifacts']) {
    if (!(await p.$(`[data-testid=cat-${cat}]`))) continue;
    await p.click(`[data-testid=cat-${cat}]`); await p.waitForTimeout(500);
    for (const [oid, ch] of Object.entries(pick)) {
      const tile = await p.$(`[data-testid=choose-${oid}] img`); if (!tile) continue;
      const src = await tile.getAttribute('src');
      check(src?.includes(`/${d.objectMap[room][oid]}/${ch.variant}`), `${room} picker ${oid}: shows ${src}`);
    }
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  }
}
await b.close();
console.log(`${n} variant choices checked`);
if (problems.length) { console.log('Problems:'); for (const x of problems) console.log('  ✗', x); process.exit(1); }
console.log('variant pictures and colour names: all passed');
