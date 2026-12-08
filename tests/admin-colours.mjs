// Granite and Marble structure and per-colour previews at 1440 px (dev server: npm run dev).
// Run after importing at least Marble › Italian › Statuario white (tools/import_colour_previews.py).
import { readFileSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { adapt, editorTo } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:5173';
const ROOT = new URL('../', import.meta.url).pathname;
const OUT = ROOT + 'test-output/';
const PASSWORD = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))[1].trim().replace(/^["']|["']$/g, '');
const problems = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const settle = (p, ms = 500) => p.waitForTimeout(ms);
const browser = await chromium.launch();
const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
p.on('pageerror', (e) => problems.push(e.message));
await p.goto(BASE + '/admin?open=all');
await (await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), p).fill('[data-testid=password]', PASSWORD);
await p.click('[data-testid=login]');
await p.waitForSelector('[data-testid=node-variant]');
await settle(p, 1000);

const names = (key) => p.$$eval(`.react-flow__node[data-id^="var:${key}/"] [data-testid=node-variant]`, (els) => els.map((e) => e.dataset.title));
check(JSON.stringify(await names('granite')) === JSON.stringify(['Polished', 'Flamed', 'Leather']), `granite variants: ${await names('granite')}`);
const d = await p.evaluate(async () => (await (await fetch('/api/admin/dataset')).json()));
const floor = d.categories.find((c) => c.id === 'floor');
const g = floor.types.find((t) => t.id === 'granite');
for (const v of g.variants) check(v.palette.map((c) => c.name).join(', ') === 'Black galaxy, Tan brown, Steel grey, Kashmir white', `granite ${v.name} colours: ${v.palette.map((c) => c.name)}`);
const want = {
  italian: 'Statuario white, Carrara grey, Calacatta gold',
  indian: 'Makrana white #EDE9E1, Ambaji white #E7E4DD, Katni beige #D9C6A5, Udaipur green #5E6E55',
  european: 'Carrara white, Botticino beige, Emperador brown',
  'book-matched': 'Calacatta gold, Statuario white, Nero black',
};
const m = floor.types.find((t) => t.id === 'marble');
for (const v of m.variants) {
  const got = v.palette.map((c) => (v.id === 'indian' ? `${c.name} ${c.hex}` : c.name)).join(', ');
  check(got === want[v.id], `marble ${v.name}: ${got}`);
}
check(await p.locator('[data-testid=node-variant][data-title="Polished"] .thumb-tag').textContent() === 'Approved', 'Granite Polished has its own approved image now');
for (let i = 0; i < 2; i++) { await p.$eval('[data-testid=node-type][data-title="Granite"] [data-testid=node-toggle]', (e) => e.click()); await settle(p, 500); }
await settle(p, 500);
await p.screenshot({ path: OUT + 'admin-18-granite.png' });

// Colours side panel and visitor swatches (only once Statuario white has an imported preview)
const imported = !!m.variants.find((x) => x.id === 'italian').palette[0].preview;
if (!imported) console.log('· no imported colour preview yet: panel and visitor swatch checks skipped');
if (imported) {
for (let i = 0; i < 2; i++) { await p.$eval('[data-testid=node-type][data-title="Marble"] [data-testid=node-toggle]', (e) => e.click()); await settle(p, 500); }
await settle(p, 500);
await p.$eval('[data-testid=node-colours][data-key="marble/italian"]', (e) => e.click());
await settle(p, 700);
const thumbs = await p.$$eval('[data-testid=colour-item] .colour-thumb', (els) => els.map((e) => ({ src: e.querySelector('img').getAttribute('src'), ok: e.querySelector('img').naturalWidth > 0, dot: e.querySelector('.thumb-dot')?.title })));
check(thumbs[0].src.includes('statuario_white.webp') && thumbs[0].ok && thumbs[0].dot === 'Approved', `Statuario white thumb: ${JSON.stringify(thumbs[0])}`);
const italian = m.variants.find((x) => x.id === 'italian').palette;
check(thumbs.every((t, i) => t.dot === (italian[i].previewApproved ? 'Approved' : 'Placeholder')), `Italian colour tags: ${thumbs.map((t) => t.dot)}`);
await p.screenshot({ path: OUT + 'admin-19-colour-previews.png' });

// visitor swatches use the colour's preview (served dataset patched so the living-room carpet has it)
const v = adapt(await ctx.newPage());
let ownVariant = '';
await v.route('**/studio/catalogue/dataset.json*', async (route) => {
  const res = await route.fetch();
  const ds = await res.json();
  const carpet = ds.categories.flatMap((c) => c.types).find((t) => t.id === 'carpet');
  const own = carpet.variants.find((x) => x.palette.length); ownVariant = own.id;
  own.palette[0].preview = 'previews/marble/italian/statuario_white.webp';
  await route.fulfill({ response: res, json: ds });
});
await v.goto(BASE + '/living');
await v.waitForSelector('[data-testid=composite]');
await settle(v, 900);
// the colour's own variant: a variant without colours of its own draws them instead of borrowing another variant's photo
await editorTo(v, 'floor-1', 'variant'); await v.click(`[data-testid=variant-${ownVariant}]`); await settle(v, 500);
await editorTo(v, 'floor-1', 'colour');
const first = await v.$eval('.grid .tile .flat', (e) => e.getAttribute('style'));
check(/statuario_white\.webp/.test(first), `visitor swatch style: ${first}`);
await settle(v, 400);
await v.screenshot({ path: OUT + 'admin-20-visitor-colour-swatch.png' });
}
await browser.close();
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('All colour checks passed');
