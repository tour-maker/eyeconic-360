// Drawn areas: move / resize / drag corners, Custom build (own words + own product photo) and "Create picture" from
// words alone. Every API call is stubbed (no database, no AI). Usage: node tests/draw-edit.mjs [baseUrl]
import { chromium, devices } from '../web/node_modules/playwright/index.mjs';
import { fileURLToPath } from 'node:url';
import { stubLeads, details } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4173';
const FIX = fileURLToPath(new URL('./fixtures/', import.meta.url));
const OUT = fileURLToPath(new URL('../test-output/', import.meta.url));
const browser = await chromium.launch();
const problems = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const settle = (p, ms = 350) => p.waitForTimeout(ms);
const sent = [];

async function at(p, fx, fy) {
  const r = await p.$eval('.frame', (f) => { const b = f.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
  return { x: r.x + fx * r.w, y: r.y + fy * r.h };
}
async function dragTo(p, from, to) {
  const a = await at(p, ...from), b = await at(p, ...to);
  await p.mouse.move(a.x, a.y); await p.mouse.down();
  await p.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2); await p.mouse.move(b.x, b.y);
  await p.mouse.up(); await settle(p, 120);
}
const shape = (p) => p.evaluate(() => { const s = window.__agneya.store.getState(); return s.drawn[s.roomId]?.[0]; });
const points = (p) => p.$eval('.draw-svg polygon', (e) => e.getAttribute('points').split(' ').map((q) => q.split(',').map(Number)));
const width = (pts) => Math.max(...pts.map((q) => q[0])) - Math.min(...pts.map((q) => q[0]));

for (const [name, opts] of [
  ['desktop', { viewport: { width: 1440, height: 900 } }],
  ['phone-390', { ...devices['iPhone 13'], defaultBrowserType: undefined, viewport: { width: 390, height: 844 } }],
]) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts });
  await stubLeads(ctx);
  const gen = { id: 'g1', version: 1, status: 'done', resultUrl: null, changes: [], notes: [] };
  await ctx.route('**/api/generate/providers', (r) => r.fulfill({ json: { providers: [{ id: 'm', name: 'M', default: true }], on: true } }));
  await ctx.route(/\/api\/generate(\?.*)?$/, (r) => {
    if (r.request().method() === 'POST') { sent.push({ name, body: r.request().postDataJSON() }); return r.fulfill({ status: 202, json: { generation: gen } }); }
    return r.fulfill({ json: { generations: [] } });
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  await p.goto(BASE + '/');
  await details(p);
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=tool-draw]'); await p.waitForFunction(() => window.__agneya?.audit); await settle(p, 800);

  // ---- outline: move, bigger / smaller, drag a corner ----
  await p.click('[data-testid=tool-draw]'); await p.click('[data-testid=tool-outline]');
  for (const f of [[0.3, 0.3], [0.6, 0.3], [0.6, 0.6], [0.3, 0.6]]) { const q = await at(p, ...f); await p.mouse.click(q.x, q.y); await settle(p, 400); }
  const start = await points(p);
  await p.click('[data-testid=draw-bigger]'); const big = await points(p);
  check(width(big) > width(start) * 1.05, `${name}: bigger did nothing`);
  await p.click('[data-testid=draw-smaller]'); await p.click('[data-testid=draw-smaller]');
  check(width(await points(p)) < width(start), `${name}: smaller did nothing`);
  await p.click('[data-testid=draw-move]');
  const before = await points(p);
  await dragTo(p, [0.45, 0.45], [0.55, 0.5]);
  const moved = await points(p);
  check(moved.length === 4 && moved[0][0] > before[0][0] && Math.abs(width(moved) - width(before)) <= 1, `${name}: move failed ${JSON.stringify([before, moved])}`);
  await p.click('[data-testid=draw-move]');
  const size = await p.$eval('.draw-svg', (e) => e.getAttribute('viewBox').split(' ').slice(2).map(Number));
  const frac = ([x, y]) => [x / size[0], y / size[1]];
  await dragTo(p, frac(moved[2]), [0.8, 0.75]);
  const dragged = await points(p);
  check(dragged.length === 4 && dragged[2][0] > moved[2][0] + 20 && dragged[0][0] === moved[0][0], `${name}: corner drag failed`);
  await p.screenshot({ path: OUT + `${name}-draw-adjust.png` });
  await p.click('[data-testid=draw-done]'); await settle(p);

  // ---- Custom build: own words and own product photo on the drawn part ----
  await p.click('[data-testid=area-custom]');
  await p.fill('[data-testid=custom-note]', 'A walnut TV unit');
  await p.setInputFiles('[data-testid=custom-file]', FIX + 'marble-photo.jpg');
  await p.waitForSelector('[data-testid=custom-pic]');
  await p.screenshot({ path: OUT + `${name}-custom-build.png` });
  await p.click('[data-testid=custom-save]'); await settle(p, 500);
  check(await p.locator('[data-testid=generate]').count() === 1, `${name}: no Generate after custom build`);

  // ---- the saved area: a side drag adds a corner, the change counts as pending ----
  const chip = p.locator('[data-testid^=chip-area-], [data-testid^=el-edit-area-]').locator('visible=true').first();
  await chip.click();
  await p.waitForSelector('[data-testid=custom-build]');
  await p.click('[data-testid=area-adjust]');
  await p.waitForSelector('.draw-svg polygon');
  const old = await shape(p);
  const [a, b] = old.polygon;
  await dragTo(p, frac([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]), [frac(a)[0] + 0.1, 0.15]);
  await p.click('[data-testid=draw-done]'); await settle(p);
  const now = await shape(p);
  check(now.id === old.id && now.polygon.length === 5, `${name}: side drag did not reshape the same area`);
  check(await p.evaluate((id) => { const s = window.__agneya.store.getState(); return !!s.choices[s.roomId][id].shape; }, now.id), `${name}: reshape not pending`);
  await p.click('[data-testid=panel-close]'); await settle(p, 500);

  await p.click('[data-testid=generate]');
  await p.waitForFunction(() => !Object.keys(window.__agneya.store.getState().aiRun).some((k) => window.__agneya.store.getState().aiRun[k])); await settle(p, 800);
  const first = sent.filter((s) => s.name === name)[0]?.body.selections ?? [];
  check(first.length === 1 && first[0].request === 'A walnut TV unit' && /^data:image\/jpeg/.test(first[0].image ?? '') && !!first[0].area.mask,
    `${name}: custom build not sent ${JSON.stringify(first.map((s) => Object.keys(s)))}`);

  // ---- words alone make a picture ----
  await p.click('[data-testid=prompt-open]');
  await p.fill('[data-testid=prompt-text]', 'Add a brass floor lamp');
  await p.click('[data-testid=prompt-generate]');
  await p.waitForFunction(() => window.__agneya.store.getState().versions.custom.length === 3); await settle(p, 1200);
  const last = sent.filter((s) => s.name === name)[1]?.body.selections ?? [];
  check(last.some((s) => s.request === 'Add a brass floor lamp' && s.area.whole), `${name}: words not sent ${JSON.stringify(last.map((s) => s.request))}`);

  // ---- brush: the painted part moves too ----
  await p.click('[data-testid=tool-draw]'); await p.click('[data-testid=tool-brush]');
  await dragTo(p, [0.2, 0.8], [0.4, 0.8]);
  const x0 = await p.$eval('[data-testid=brush-preview] polyline', (e) => Number(e.getAttribute('points').split(',')[0]));
  await p.click('[data-testid=draw-move]');
  await dragTo(p, [0.3, 0.8], [0.45, 0.7]);
  const x1 = await p.$eval('[data-testid=brush-preview] polyline', (e) => Number(e.getAttribute('points').split(',')[0]));
  check(x1 > x0 + 20 && await p.locator('[data-testid=brush-preview] polyline').count() === 1, `${name}: brush move failed`);
  await ctx.close();
}
await browser.close();
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'draw-edit: all checks passed');
process.exit(problems.length ? 1 : 0);
