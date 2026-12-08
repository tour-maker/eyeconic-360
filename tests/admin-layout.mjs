// Dataset canvas as a moodboard of columns, at 1440 px (dev server: npm run dev).
// One column per category, side by side with ~120 px gaps; inside a column: Category -> Types -> each type's
// Variants in a row -> each variant's Colours box directly under it. Pinned column names, category chips,
// collapse/expand of Category (column gets narrow) and Type, no overlaps, Colours box opens the panel.
import { readFileSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
const BASE = process.argv[2] ?? 'http://localhost:5173';
const ROOT = new URL('../', import.meta.url).pathname;
const OUT = ROOT + 'test-output/';
const PASSWORD = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))[1].trim().replace(/^["']|["']$/g, '');
const problems = [];
const notes = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const settle = (p, ms = 600) => p.waitForTimeout(ms);

const browser = await chromium.launch();
const p = await (await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })).newPage();
p.on('pageerror', (e) => problems.push(e.message));
await p.goto(BASE + '/admin?open=all');
await (await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), p).fill('[data-testid=password]', PASSWORD);
await p.click('[data-testid=login]');
await p.waitForSelector('[data-testid=node-variant]');
await settle(p, 1500);
const d = await p.evaluate(async () => (await (await fetch('/api/admin/dataset')).json()));
const cats = d.categories;

/** world-space boxes of every node, from React Flow's own transforms */
const geometry = () => p.evaluate(() => {
  const vp = document.querySelector('.react-flow__viewport');
  const k = new DOMMatrix(getComputedStyle(vp).transform).a;
  return [...document.querySelectorAll('.react-flow__node')].map((e) => {
    const m = new DOMMatrix(e.style.transform);
    const r = e.getBoundingClientRect();
    return { id: e.dataset.id, x: m.e, y: m.f, w: r.width / k, h: r.height / k, sx: r.left, sy: r.top, sw: r.width, sh: r.height };
  });
});
const overlaps = (boxes) => {
  let n = 0;
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1) n++;
  }
  return n;
};
const inside = (a, b) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5;

async function checkLayout(label) {
  const g = await geometry();
  const bgs = g.filter((n) => n.id.startsWith('colbg:'));
  const cards = g.filter((n) => !n.id.startsWith('colbg:'));
  check(overlaps(cards) === 0, `${label}: ${overlaps(cards)} boxes overlap`);
  check(overlaps(bgs) === 0, `${label}: columns overlap`);
  const order = bgs.map((b) => b.id.slice(6));
  check(JSON.stringify(order) === JSON.stringify(cats.map((c) => c.id)), `${label}: column order ${order}`);
  const xs = [...bgs].sort((a, b) => a.x - b.x);
  check(JSON.stringify(xs.map((b) => b.id)) === JSON.stringify(bgs.map((b) => b.id)), `${label}: columns not left to right in order`);
  const gaps = xs.slice(1).map((b, i) => Math.round(b.x - (xs[i].x + xs[i].w)));
  check(gaps.every((x) => x >= 110 && x <= 130), `${label}: column gaps ${gaps}`);
  check(new Set(bgs.map((b) => Math.round(b.y))).size === 1, `${label}: a column starts lower than another`);
  for (const c of cats) {
    const bg = bgs.find((b) => b.id === `colbg:${c.id}`);
    const ids = new Set([`cat:${c.id}`, ...c.types.flatMap((t) => [`type:${t.id}`, ...t.variants.flatMap((v) => [`var:${t.id}/${v.id}`, `fin:${t.id}/${v.id}`, `col:${t.id}/${v.id}`])])]);
    const mine = cards.filter((n) => ids.has(n.id));
    check(mine.every((n) => inside(n, bg)), `${label}: a ${c.name} box is outside its column`);
  }
  const at = Object.fromEntries(cards.map((n) => [n.id, n]));
  for (const c of cats) for (const t of c.types) {
    const tb = at[`type:${t.id}`];
    if (!tb) continue;
    check(at[`cat:${c.id}`].y < tb.y, `${label}: ${t.name} is not below ${c.name}`);
    const vs = t.variants.map((v) => at[`var:${t.id}/${v.id}`]).filter(Boolean);
    if (!vs.length) continue;
    check(new Set(vs.map((v) => Math.round(v.y))).size === 1 && vs.every((v) => v.y > tb.y + tb.h), `${label}: ${t.name} variants not in one row under it`);
    check(vs.every((v, i) => i === 0 || v.x > vs[i - 1].x), `${label}: ${t.name} variants not left to right`);
    for (const v of t.variants) {
      const vb = at[`var:${t.id}/${v.id}`], cb = at[`col:${t.id}/${v.id}`];
      const fb = at[`fin:${t.id}/${v.id}`];
      if (vb) check(t.optionGroup === 'none' ? !fb : fb && Math.round(fb.x) === Math.round(vb.x) && fb.y > vb.y + vb.h && cb && cb.y > fb.y + fb.h, `${label}: Finish box of ${t.name} › ${v.name} not between variant and colours`);
      if (vb) check(cb && Math.round(cb.x) === Math.round(vb.x) && cb.y > vb.y + vb.h, `${label}: Colours box of ${t.name} › ${v.name} not under it`);
    }
  }
  return { bgs, cards };
}

// open view: Floor and Walls side by side
const g0 = await checkLayout('open');
const floor = g0.bgs.find((b) => b.id === 'colbg:floor'), wall = g0.bgs.find((b) => b.id === 'colbg:wall');
const onScreen = (b) => b.sx < 1440 && b.sx + b.sw > 0 && b.sy < 900;
check(onScreen(floor) && onScreen(wall) && floor.sx < wall.sx, 'open view should show Floor and Walls side by side');
check(floor.sx >= -2 && wall.sx + wall.sw <= 1442, `open view cuts a column: floor ${Math.round(floor.sx)}, wall right ${Math.round(wall.sx + wall.sw)}`);
const catBoxes = await p.$$eval('[data-testid=node-cat]', (els) => els.map((e) => ({ t: e.dataset.title, top: e.getBoundingClientRect().top })));
check(['Floor', 'Wall'].every((t) => catBoxes.find((c) => c.t === t && c.top > 100 && c.top < 400)), 'Floor and Wall category boxes should be at the top of the view');
const heads = await p.$$eval('.column-head', (els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.right > 0 && r.left < 1440; }).map((e) => e.textContent));
check(heads.includes('Floor') && heads.includes('Wall'), `pinned names on screen: ${heads}`);
const types = cats.flatMap((c) => c.types);
const nv = types.reduce((a, t) => a + t.variants.length, 0);
notes.push(`${cats.length} columns, ${types.length} types, ${nv} variants: ${g0.cards.filter((n) => n.id.startsWith('var:')).length} variant boxes, ${g0.cards.filter((n) => n.id.startsWith('col:')).length} Colours boxes, column gaps ${g0.bgs.slice(1).map((b, i) => Math.round(b.x - g0.bgs[i].x - g0.bgs[i].w))}`);
check(g0.cards.filter((n) => n.id.startsWith('col:')).length === nv, 'one Colours box per variant');
const edgeIds = await p.$$eval('.react-flow__edge', (els) => els.map((e) => e.dataset.testid?.replace('rf__edge-', '')));
const missing = cats.flatMap((c) => c.types.flatMap((t) => [`${c.id}->${t.id}`, ...t.variants.flatMap((v) => [`${t.id}->${v.id}`, `${t.id}/${v.id}->col`, ...(t.optionGroup === 'none' ? [] : [`${t.id}/${v.id}->fin`])])])).filter((id) => !edgeIds.includes(id));
check(!missing.length, `missing edges: ${missing.slice(0, 4)}`);
await p.screenshot({ path: OUT + 'admin-21-moodboard-open.png' });

// pinned name stays when scrolled down the column
await p.mouse.move(700, 600);
const yBefore = (await geometry()).find((n) => n.id === 'cat:floor').sy;
for (let i = 0; i < 6; i++) await p.mouse.wheel(0, 300);
await settle(p, 500);
const yAfter = (await geometry()).find((n) => n.id === 'cat:floor').sy;
check(yAfter < yBefore - 500, `mouse wheel should scroll down the column (moved ${Math.round(yBefore - yAfter)} px)`);
const heads2 = await p.$$eval('.column-head', (els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.right > 0 && r.left < 1440; }).map((e) => [e.textContent, Math.round(e.getBoundingClientRect().top)]));
check(heads2.some(([t, top]) => t === 'Floor' && top < 170), `pinned name after scrolling: ${JSON.stringify(heads2)}`);
await p.screenshot({ path: OUT + 'admin-22-moodboard-scrolled.png' });

// chips: Kitchen
await p.click('[data-testid=chip-kitchen]');
await settle(p, 900);
const kb = (await geometry()).find((n) => n.id === 'colbg:kitchen');
check(kb.sx > -5 && kb.sx < 200 && kb.sy < 300, `Kitchen chip should bring its column into view (at ${Math.round(kb.sx)}, ${Math.round(kb.sy)})`);
await p.screenshot({ path: OUT + 'admin-23-chip-kitchen.png' });

// collapse / expand a Type (Floor › Marble)
await p.click('[data-testid=chip-floor]');
await settle(p, 900);
const toggle = (sel) => p.$eval(sel, (e) => e.click());
const h0 = (await geometry()).find((n) => n.id === 'colbg:floor').h;
await toggle('[data-testid=node-type][data-title="Marble"] [data-testid=node-toggle]');
await settle(p, 800);
let g = await checkLayout('Marble collapsed');
check(!g.cards.some((n) => n.id.startsWith('var:marble/') || n.id.startsWith('col:marble/') || n.id.startsWith('fin:marble/')), 'Marble collapse left boxes');
check(g.bgs.find((b) => b.id === 'colbg:floor').h < h0, 'Floor column did not get shorter');
await toggle('[data-testid=node-type][data-title="Marble"] [data-testid=node-toggle]');
await settle(p, 900);
g = await checkLayout('Marble expanded');
const mv = g.cards.filter((n) => n.id.startsWith('var:marble/')).length, mc = g.cards.filter((n) => n.id.startsWith('col:marble/')).length;
check(mv === 4 && mc === 4 && g.cards.filter((n) => n.id.startsWith('fin:marble/')).length === 4, `Marble expanded: ${mv} variants, ${mc} Colours boxes`);
await p.screenshot({ path: OUT + 'admin-24-marble-in-column.png' });

// collapse / expand a Category: the column gets narrow, the others move left, nothing overlaps
const before = g.bgs.find((b) => b.id === 'colbg:wall').x;
await toggle('[data-testid=node-cat][data-title="Floor"] [data-testid=node-toggle]');
await settle(p, 800);
g = await checkLayout('Floor collapsed');
const fb = g.bgs.find((b) => b.id === 'colbg:floor');
check(Math.round(fb.w) <= 300 && g.bgs.find((b) => b.id === 'colbg:wall').x < before, `collapsed Floor column is ${Math.round(fb.w)} wide`);
await p.screenshot({ path: OUT + 'admin-25-floor-collapsed.png' });
await toggle('[data-testid=node-cat][data-title="Floor"] [data-testid=node-toggle]');
await settle(p, 800);
g = await checkLayout('Floor expanded');
check(g.bgs.find((b) => b.id === 'colbg:wall').x === before, 'Floor expand did not restore the layout');

// badges, chips, and the Finish box opening the panel at its list
const badge = (id) => p.textContent(`.react-flow__node[data-id="${id}"] .badge`);
for (const [id, want] of [['var:marble/italian', 'VARIANT · MARBLE'], ['var:sofa/3-seater', 'VARIANT · SOFA'], ['fin:marble/italian', 'FINISH'], ['fin:sofa/3-seater', 'FABRIC'], ['fin:coffee-table/round', 'MATERIAL'], ['col:marble/italian', 'COLOURS · ITALIAN']]) check(await badge(id) === want, `${id} badge ${await badge(id)}`);
check(await p.locator('[data-testid=node-variant] .finish-chips').count() === 0, 'chips still in variant boxes');
for (const t of types.filter((x) => x.optionGroup !== 'none')) for (const v of t.variants) {
  const n = v.options[t.optionGroup].length;
  const c = await p.$$eval(`.react-flow__node[data-id="fin:${t.id}/${v.id}"] .finish-chips span`, (e) => e.map((x) => x.textContent));
  check(c.length === Math.min(n, 3) + (n > 3 ? 1 : 0) && (n <= 3 || c[3] === `+${n - 3}`), `${t.id}/${v.id} chips ${c}`);
}
const src = await p.$$eval('.react-flow__edge', (els) => Object.fromEntries(els.map((e) => [e.dataset.testid?.replace('rf__edge-', ''), e.getAttribute('aria-label')])));
check(/fin:marble\/italian/.test(src['marble/italian->col'] ?? '') && /var:indoor-plant/.test(src['indoor-plant/floor-plant->col'] ?? ''), `edges ${src['marble/italian->col']} ${src['indoor-plant/floor-plant->col']}`);
await toggle('[data-testid=node-finish][data-key="marble/italian"]');
await settle(p);
check(await p.textContent('[data-testid=options-title]') === 'Finish · 3' && await p.$eval('[data-testid=options-section]', (e) => e.getBoundingClientRect().top < 300), 'Finish box should open the panel at the finish list');
const on = () => p.$$eval('[data-testid=option-item] input[aria-label="Option name"]', (e) => e.map((x) => x.value).join());
await p.locator('[data-testid=option-item]').first().locator('button[aria-label$=" down"]').click(); check(await on() === 'Honed,Polished,Matt', `reorder ${await on()}`);
await p.click('[data-testid=add-option]'); check(await p.locator('[data-testid=option-item]').count() === 4, 'add finish');
await p.locator('[data-testid=remove-option]').last().click(); await p.locator('[data-testid=option-item]').first().locator('button[aria-label$=" down"]').click(); check(await on() === 'Polished,Honed,Matt', 'remove finish');
await p.screenshot({ path: OUT + 'admin-27-finish-panel.png' });

// a Colours box opens the side panel
await toggle('[data-testid=node-colours][data-key="marble/european"]');
await settle(p);
const title = await p.textContent('[data-testid=colours-title]');
const items = await p.locator('[data-testid=colour-item]').count();
check(await p.locator('[data-testid=options-section]').count() === 1 && title === `Colours · ${items}` && items > 0, `colour panel: ${title}, ${items} rows`);
await p.screenshot({ path: OUT + 'admin-26-colours-panel.png' });

await browser.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('\nProblems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('\nAll moodboard layout checks passed');
