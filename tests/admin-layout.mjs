// Dataset canvas layout at 1440 px: Category -> Type -> Variant -> Colours for every type, expanded by default,
// finish chips inside each variant box, one Colours box per variant, no overlaps, Type arrow hides/shows.
// Needs the dev server (npm run dev). Usage: node tests/admin-layout.mjs [baseUrl]
import { readFileSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
const BASE = process.argv[2] ?? 'http://localhost:5173';
const ROOT = new URL('../', import.meta.url).pathname;
const OUT = ROOT + 'screenshots/';
const PASSWORD = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))[1].trim().replace(/^["']|["']$/g, '');
const problems = [];
const notes = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const settle = (p, ms = 500) => p.waitForTimeout(ms);

const browser = await chromium.launch();
const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
p.on('pageerror', (e) => problems.push(e.message));
await p.goto(BASE + '/admin');
await p.fill('[data-testid=password]', PASSWORD);
await p.click('[data-testid=login]');
await p.waitForSelector('[data-testid=node-variant]');
await settle(p, 1200);
await p.screenshot({ path: OUT + 'admin-15-layout-open.png' });

// every type in every category: one variant box per variant, one Colours box per variant, no Finish boxes
const d = await p.evaluate(async () => (await (await fetch('/api/admin/dataset')).json()));
const types = d.categories.flatMap((c) => c.types);
const variants = types.flatMap((t) => t.variants.map((v) => `${t.id}/${v.id}`));
const varBoxes = await p.locator('[data-testid=node-variant]').count();
const colBoxes = await p.$$eval('[data-testid=node-colours]', (els) => els.map((e) => e.dataset.key));
check(varBoxes === variants.length, `${varBoxes} variant boxes for ${variants.length} variants`);
check(JSON.stringify([...colBoxes].sort()) === JSON.stringify([...variants].sort()), 'Colours boxes do not match the variants one to one');
check(await p.locator('[data-testid=node-finish]').count() === 0, 'separate Finish boxes still on the canvas');
const edgeIds = await p.$$eval('.react-flow__edge', (els) => els.map((e) => e.dataset.testid?.replace('rf__edge-', '')));
const missingEdges = types.flatMap((t) => t.variants.flatMap((v) => [`${t.id}->${v.id}`, `${t.id}/${v.id}->col`])).filter((id) => !edgeIds.includes(id));
check(!missingEdges.length, `missing edges: ${missingEdges.slice(0, 5).join(', ')}`);
notes.push(`${d.categories.length} categories, ${types.length} types, ${varBoxes} variant boxes, ${colBoxes.length} Colours boxes, ${edgeIds.length} edges`);

// layout: left to right ranks, no overlaps anywhere
const geo = await p.evaluate(() => {
  const vp = document.querySelector('.react-flow__viewport');
  const k = new DOMMatrix(getComputedStyle(vp).transform).a;
  return [...document.querySelectorAll('.react-flow__node')].map((e) => {
    const m = new DOMMatrix(e.style.transform);
    const r = e.getBoundingClientRect();
    return { id: e.dataset.id, x: m.e, y: m.f, w: r.width / k, h: r.height / k };
  });
});
let overlaps = 0;
for (let i = 0; i < geo.length; i++) for (let j = i + 1; j < geo.length; j++) {
  const a = geo[i], b = geo[j];
  if (a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1) overlaps++;
}
check(overlaps === 0, `${overlaps} overlapping boxes`);
const rankX = (pre) => [...new Set(geo.filter((g) => g.id.startsWith(pre)).map((g) => Math.round(g.x)))];
const ranks = ['cat:', 'type:', 'var:', 'col:'].map(rankX);
check(ranks.every((r) => r.length === 1) && ranks[0][0] < ranks[1][0] && ranks[1][0] < ranks[2][0] && ranks[2][0] < ranks[3][0], `columns not left to right: ${JSON.stringify(ranks)}`);
notes.push(`columns x: category ${ranks[0]}, type ${ranks[1]}, variant ${ranks[2]}, colours ${ranks[3]}; overlaps ${overlaps}`);

// Floor > Marble: 4 variants with chips, each linked to its Colours box
const marble = d.categories.find((c) => c.id === 'floor').types.find((t) => t.id === 'marble');
const mv = await p.$$eval('[data-testid=node-variant]', (els) => els.filter((e) => e.closest('.react-flow__node').dataset.id.startsWith('var:marble/')).map((e) => ({
  name: e.dataset.title, spec: e.querySelector('.node-sub').textContent, chips: [...e.querySelectorAll('[data-testid=variant-finishes] span')].map((s) => s.textContent).join(' · '),
})));
check(JSON.stringify(mv.map((v) => v.name)) === JSON.stringify(['Italian', 'Indian', 'European', 'Book-matched']), `Marble variants: ${mv.map((v) => v.name)}`);
check(mv.find((v) => v.name === 'European')?.spec === 'European · Carrara look', 'European spec line');
check(mv.every((v) => v.chips === 'Polished · Honed · Matt'), `finish chips: ${mv.map((v) => v.chips).join(' / ')}`);
notes.push(`Marble: ${mv.map((v) => `${v.name} [${v.spec}] {${v.chips}}`).join('; ')}`);
check(marble.variants.length === 4, 'dataset Marble does not have 4 variants');

// Type arrow collapses and expands (and zooms to Marble)
const marbleToggle = p.locator('[data-testid=node-type][data-title="Marble"] [data-testid=node-toggle]');
await marbleToggle.click();
await settle(p, 600);
check(await p.locator('.react-flow__node[data-id^="var:marble/"]').count() === 0 && await p.locator('.react-flow__node[data-id^="col:marble/"]').count() === 0, 'collapse left Marble variants or colours');
await marbleToggle.click();
await settle(p, 1000);
check(await p.locator('.react-flow__node[data-id^="var:marble/"]').count() === 4 && await p.locator('.react-flow__node[data-id^="col:marble/"]').count() === 4, 'expand did not bring back 4 + 4 boxes');
await p.screenshot({ path: OUT + 'admin-16-marble-variants-colours.png' });

// clicking a Colours box opens the colour panel
await p.locator('[data-testid=node-colours][data-key="marble/european"]').click();
await settle(p);
const title = await p.textContent('[data-testid=colours-title]');
const items = await p.locator('[data-testid=colour-item]').count();
const badge = await p.textContent('[data-testid=drawer] .badge');
check(title === `Colours · ${items}` && items === marble.variants.find((v) => v.id === 'european').palette.length && /EUROPEAN/.test(badge), `colour panel: ${badge} / ${title} / ${items} rows`);
check(await p.locator('[data-testid=colour-item] input[type=color]').count() === items && await p.locator('[data-testid=add-colour]').count() === 1 && await p.locator('[data-testid=remove-colour]').count() === items, 'panel needs swatch, add and remove');
await p.screenshot({ path: OUT + 'admin-17-colours-panel.png' });

await browser.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('\nProblems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('\nAll layout checks passed');
