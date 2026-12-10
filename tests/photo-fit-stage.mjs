// The uploaded room photo always fits the stage (contain: the whole picture, centred, touching two opposite sides) in the
// state the CTO reported from a phone: an own photo, versions V1..V4, V4 selected while "Making your design…" shows, the
// AI pictures of ANOTHER shape than the upload (3:2 / 2:3 / square, as providers return). At 390x844 and 412x915 (phone,
// touch), with a portrait AND a landscape upload. Checked after: V4 making, switching V1..V4 while it is generating, a
// double-tap zoom followed by a version switch, a category sheet open / closed, rotating the phone and back, a page reload.
// The user's repro on top: tap Veneer (Wood) and close its editor (panel-close) on a new photo, on every version, while
// "Making your design…" shows and after the reload.
// Each check: the drawn picture (AI picture / the picture over the canvas / the canvas, clipped by its frame) is fully inside
// the stage, not cut, centred and fills it on one axis; and on the screenshot the coloured edge strips of the picture (left
// red, right blue) are really drawn at the picture's left and right edges. Mocked AI (no keys, no cost).
// Screenshots: /Users/harshdave/Downloads/test-photos/photo-cut/<SHOTS>-<size>-<shape>-<step>.png (SHOTS=after by default;
// SHOTS=before for a run on the unfixed code).
//   node tests/photo-fit-stage.mjs [baseUrl|port]          ENGINE=webkit for Safari's engine
import { chromium, webkit } from '../web/node_modules/playwright/index.mjs';
import sharp from '../web/node_modules/sharp/dist/index.mjs';
import { mkdirSync } from 'node:fs';
import { stubLeads, details } from './flow-util.mjs';

const arg = process.argv[2] ?? '4320';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const SHOTS = process.env.SHOTS ?? 'after';
const OUT = '/Users/harshdave/Downloads/test-photos/photo-cut';
mkdirSync(OUT, { recursive: true });
const DPR = Number(process.env.DPR) || 2;   // DPR=3: iPhone / Pixel
const fails = [];
let checks = 0;

// a picture with a red strip on its left edge and a blue strip on its right edge (8 % of the width, full height)
const strips = (w, h, mid) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${mid}"/><rect width="${Math.round(w * 0.08)}" height="${h}" fill="#ff0000"/><rect x="${w - Math.round(w * 0.08)}" width="${Math.round(w * 0.08)}" height="${h}" fill="#0000ff"/><rect x="${w * 0.3}" y="${h * 0.62}" width="${w * 0.4}" height="${h * 0.38}" fill="#6b4b2b"/></svg>`));
const UPLOADS = {
  portrait: await strips(1200, 1600, '#cdbb9f').jpeg().toBuffer(),
  landscape: await strips(1600, 1200, '#cdbb9f').jpeg().toBuffer(),
};
const AI = {
  land: await strips(1536, 1024, '#8aa66a').png().toBuffer(),
  port: await strips(1024, 1536, '#a8866a').png().toBuffer(),
  sq: await strips(1024, 1024, '#6a88a8').png().toBuffer(),
};

/** mocked AI: pictures 1 and 2 are done after one poll; picture 3 (V4) keeps "running", so "Making your design…" stays */
async function fakeAi(ctx, shapes) {
  let n = 0; const polls = {};
  await ctx.route(/\/fake-ai\/(\w+)\.png/, (r) => r.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: AI[r.request().url().match(/fake-ai\/(\w+)\.png/)[1]] }));
  const done = (i) => i < 3 && (polls[i] ?? 0) >= 1;
  const gen = (i) => ({ id: `g${i}`, roomId: 'test-room', version: i, status: done(i) ? 'done' : 'running', provider: 'muse', providerUsed: 'muse', fellBack: false,
    resultUrl: done(i) ? `${BASE}/fake-ai/${shapes[(i - 1) % shapes.length]}.png?n=${i}` : null, pastedBack: false, error: null, progress: { done: 0, total: 2, current: '' }, notes: [] });
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.endsWith('/providers')) return r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } });
    if (r.request().method() === 'POST') { n++; return r.fulfill({ status: 202, json: { generation: gen(n) } }); }
    const m = u.pathname.match(/\/g(\d+)$/);
    if (m) { const i = Number(m[1]); polls[i] = (polls[i] ?? 0) + 1; return r.fulfill({ json: { generation: gen(i) } }); }
    return r.fulfill({ json: { generations: Array.from({ length: n }, (_, k) => k + 1).filter(done).map(gen) } });
  });
}

/** the picture the visitor sees and its box: the AI picture (contain in its <img>), the picture over the canvas (contain
 *  in its box) or the canvas; `vis` = the part not clipped by the frame */
const measure = (p) => p.evaluate(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; };
  const contain = (img) => { const e = r(img), ar = img.naturalWidth / img.naturalHeight, w = Math.min(e.w, e.h * ar), h = w / ar; return { x: e.x + (e.w - w) / 2, y: e.y + (e.h - h) / 2, w, h }; };
  const stage = r(document.querySelector('[data-testid=stage]'));
  const ai = document.querySelector('[data-testid=ai-shot]');
  if (ai && ai.naturalWidth) { const pic = contain(ai); return { kind: 'ai', stage, pic, vis: pic }; }
  const look = document.querySelector('[data-testid=look-shot]');
  const pic = look && look.naturalWidth ? contain(look) : r(document.querySelector('[data-testid=composite]'));
  const f = r(document.querySelector('.frame'));
  const x0 = Math.max(pic.x, f.x), y0 = Math.max(pic.y, f.y), x1 = Math.min(pic.x + pic.w, f.x + f.w), y1 = Math.min(pic.y + pic.h, f.y + f.h);
  return { kind: look && look.naturalWidth ? 'look' : 'canvas', stage, pic, vis: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, making: !!document.querySelector('[data-testid=making-design]') };
});

/** is the screenshot pixel at (x, y) (CSS px) close to red / blue? */
const near = (img, x, y, [R, G, B]) => {
  const i = (Math.round(y * DPR) * img.info.width + Math.round(x * DPR)) * img.info.channels;
  const d = img.data;
  return Math.abs(d[i] - R) < 70 && Math.abs(d[i + 1] - G) < 70 && Math.abs(d[i + 2] - B) < 70;
};

async function check(p, tag, step, shot = false) {
  await p.waitForTimeout(450);   // sheets slide, sizes settle (no reload)
  const m = await measure(p);
  checks++;
  const { stage: s, pic, vis } = m, bad = [];
  if (Math.abs(vis.w - pic.w) > 1 || Math.abs(vis.h - pic.h) > 1) bad.push(`cut: ${vis.w.toFixed(1)}x${vis.h.toFixed(1)} of ${pic.w.toFixed(1)}x${pic.h.toFixed(1)} shows`);
  if (pic.x < s.x - 1 || pic.y < s.y - 1 || pic.x + pic.w > s.x + s.w + 1 || pic.y + pic.h > s.y + s.h + 1) bad.push(`outside the stage`);
  const gx = Math.abs((pic.x - s.x) - (s.x + s.w - pic.x - pic.w)), gy = Math.abs((pic.y - s.y) - (s.y + s.h - pic.y - pic.h));
  if (gx > 2 || gy > 2) bad.push(`not centred (gaps differ ${gx.toFixed(1)} / ${gy.toFixed(1)} px)`);
  if (Math.abs(pic.w - s.w) > 1.5 && Math.abs(pic.h - s.h) > 1.5) bad.push(`not contain: ${pic.w.toFixed(1)}x${pic.h.toFixed(1)} in ${s.w.toFixed(1)}x${s.h.toFixed(1)}`);
  // on screen: the red strip at the picture's left edge and the blue one at its right edge (upper third: clear of overlays)
  const buf = await p.screenshot(shot ? { path: `${OUT}/${SHOTS}-${tag}-${step.replace(/\W+/g, '-')}.png` } : {});
  const img = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
  const yy = pic.y + pic.h * 0.3, edge = Math.max(2, pic.w * 0.03);
  const vx = Math.min(Math.max(pic.x + edge, 1), img.info.width / DPR - 2), bx = Math.min(Math.max(pic.x + pic.w - edge, 1), img.info.width / DPR - 2);
  if (!near(img, vx, yy, [255, 0, 0])) bad.push('the left edge of the picture is not drawn there');
  if (!near(img, bx, yy, [0, 0, 255])) bad.push('the right edge of the picture is not drawn there (cut off on the right)');
  const line = `${tag} ${step} [${m.kind}${m.making ? ', making' : ''}] picture ${pic.w.toFixed(1)}x${pic.h.toFixed(1)} at ${(pic.x - s.x).toFixed(1)},${(pic.y - s.y).toFixed(1)} in stage ${s.w.toFixed(1)}x${s.h.toFixed(1)}`;
  if (bad.length) fails.push(`${line}: ${bad.join('; ')}`);
  console.log(`${bad.length ? 'FAIL' : 'ok  '} ${line}${bad.length ? ' — ' + bad.join('; ') : ''}`);
}

const ED = '.editor:not(.out)';
const b = await (process.env.ENGINE === 'webkit' ? webkit : chromium).launch();
for (const [vw, vh] of [[390, 844], [412, 915]]) for (const [kind, shapes] of [['portrait', ['land', 'sq']], ['landscape', ['port', 'sq']]]) {
  const tag = `${vw}x${vh}-${kind}`;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: vw, height: vh }, hasTouch: true, isMobile: true, deviceScaleFactor: DPR });
  if (process.env.LIVE) await ctx.route(/\/api\//, (r) => r.fulfill({ status: 200, json: {} }));   // live site: no request reaches the real API (registered first = used last)
  await stubLeads(ctx); await fakeAi(ctx, shapes);
  const p = await ctx.newPage(); p.on('pageerror', (e) => fails.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  await p.evaluate(() => localStorage.setItem('eye_ai_on', '1'));
  await p.waitForSelector('[data-testid=custom-card]');
  await p.setInputFiles('[data-testid=file-photo]', { name: `${kind}.jpg`, mimeType: 'image/jpeg', buffer: UPLOADS[kind] });
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(800);
  const cats = await p.$$eval('[data-testid=dock] [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
  // the user's repro: tap Veneer (Wood), then close its editor (panel-close) -> is the photo cut?
  const veneer = cats.find((c) => /veneer/.test(c)) ?? cats[0];
  const veneerOpenClose = async (step, shot = false) => {
    await p.click(`[data-testid=cat-${veneer}]`); await p.waitForTimeout(300);
    if (await p.locator('[data-testid=mark-all]').count()) await p.click('[data-testid=mark-all]');
    await p.waitForSelector(`${ED} [data-testid=panel-close]`, { timeout: 5000 }).catch(() => fails.push(`${tag}: ${step}: the ${veneer} editor did not open`));
    await p.click(`${ED} [data-testid=panel-close]`).catch(() => {}); await p.waitForSelector(ED, { state: 'detached' }).catch(() => {});
    await check(p, tag, `${step}, ${veneer} opened and closed`, shot);
  };
  await veneerOpenClose('new photo (V1)', true);
  const pick = async (c) => {
    await p.click(`[data-testid=cat-${c}]`); await p.waitForSelector(`${ED} .grid .tile`, { timeout: 5000 });
    for (let i = 0; i < 6 && await p.locator(`${ED}[data-state=object]`).count(); i++) { await p.locator(`${ED}[data-state=object] .grid .tile:not(.on)`).first().click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(600); }
    if (await p.locator(`${ED} [data-testid=panel-close]`).count()) await p.click(`${ED} [data-testid=panel-close]`).catch(() => {});
    await p.waitForTimeout(400);
  };
  // V2 and V3: AI pictures of another shape than the photo; V4: two changes, its AI picture still being made
  for (let g = 0; g < 3; g++) {
    await pick(cats[g % cats.length]); if (g === 2) await pick(cats[3 % cats.length]);
    await p.click('[data-testid=generate]');
    if (g < 2) await p.waitForSelector('[data-testid=ai-shot]', { timeout: 20000 }).catch(() => fails.push(`${tag}: AI picture ${g + 1} never showed`));
    await p.waitForTimeout(600);
  }
  if (!(await p.waitForSelector('[data-testid=making-design]', { timeout: 5000 }).catch(() => null))) fails.push(`${tag}: no "Making your design…" on V4`);
  if (!(await p.locator('[data-testid=ver-4].on').count())) fails.push(`${tag}: V4 is not selected`);
  await check(p, tag, 'V4 making', true);
  await veneerOpenClose('V4 making', true);
  for (const v of [1, 2, 3, 4]) { await p.click(`[data-testid=ver-${v}]`); await check(p, tag, `switch to V${v} while making`); await veneerOpenClose(`V${v}`); }
  // a double tap zooms in (2.5x); V1 is the photo itself (an AI version opens its picture full screen on a tap); the next version opens whole again
  await p.click('[data-testid=ver-1]'); await p.waitForTimeout(400);
  const fr = await p.$eval('.frame', (f) => { const r = f.getBoundingClientRect(); return { x: r.x + r.width * 0.25, y: r.y + r.height * 0.4 }; });
  await p.touchscreen.tap(fr.x, fr.y); await p.waitForTimeout(120); await p.touchscreen.tap(fr.x, fr.y); await p.waitForTimeout(400);
  await p.click('[data-testid=ver-4]');
  await check(p, tag, 'V4 making after a zoom on V1', true);
  await p.click(`[data-testid=cat-${cats[0]}]`); await p.waitForSelector(`${ED} [data-testid=panel-close]`, { timeout: 5000 }).catch(() => {});
  await p.click(`${ED} [data-testid=panel-close]`).catch(() => {}); await p.waitForSelector(ED, { state: 'detached' }).catch(() => {});
  await check(p, tag, 'V4 making, category sheet opened and closed');
  await p.setViewportSize({ width: vh, height: vw }); await check(p, tag, 'rotated');
  await p.setViewportSize({ width: vw, height: vh }); await check(p, tag, 'rotated back', true);
  // a page reload (the versions and the photo come back from the device)
  await p.reload(); await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(1500);
  await check(p, tag, 'after a reload', true);
  await veneerOpenClose('after a reload', true);
  for (const v of [1, 2, 3, 4]) if (await p.locator(`[data-testid=ver-${v}]`).count()) { await p.click(`[data-testid=ver-${v}]`); await check(p, tag, `after a reload, V${v}`); await veneerOpenClose(`after a reload, V${v}`); }
  await ctx.close();
}
await b.close();
if (fails.length) { console.log(`\n${checks} checks, ${fails.length} failed:`); for (const f of fails) console.log('  ✗', f); process.exit(1); }
console.log(`\n${checks} checks, 0 failed\nPASS photo-fit-stage`);
