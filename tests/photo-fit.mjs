// The room photo is always whole (object-fit: contain): after every popup opens and closes (category editors, Compare,
// Finish, History, room size, View all) and after every window size change (1440x900 -> 1024x768 -> 390x844 -> 844x390,
// also while a popup is open), the picture on screen has the photo's own shape (within 1 px), sits fully inside the
// photo area, and touches two opposite sides of it (contain, not smaller). No reload in between.
//   node tests/photo-fit.mjs [port]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import sharp from '../web/node_modules/sharp/dist/index.mjs';
import { stubLeads, details } from './flow-util.mjs';

const arg = process.argv[2] ?? '4413';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const fails = [];
let checks = 0;

// mocked AI (as tests/layout-check.mjs): every picture is done after one poll. The AI pictures have OTHER shapes than the
// 4:3 room photo (3:2 and square, as real providers return), so a stretched or cropped picture shows in the numbers.
const SHAPES = [[1536, 1024], [1024, 1024], [1536, 1024]];
const PICS = SHAPES.map((_, i) => `/fake-ai/${i}.png`);
const PNG = await Promise.all(SHAPES.map(([w, h], i) => sharp({ create: { width: w, height: h, channels: 3, background: ['#8a6', '#68a', '#a86'][i] } }).png().toBuffer()));
async function fakeAi(ctx) {
  await ctx.route(/\/fake-ai\/(\d)\.png/, (r) => r.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: PNG[Number(r.request().url().match(/fake-ai\/(\d)/)[1])] }));
  const st = { n: 0, kept: null };
  const gen = (n, status) => ({ id: `g${n}`, roomId: 'test-room', version: n, status, provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: status === 'done' ? `${BASE}${PICS[(n - 1) % PICS.length]}?n=${n}` : null, pastedBack: false, error: null, progress: { done: 1, total: 1, current: '' }, notes: [] });
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.endsWith('/providers')) return r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } });
    if (r.request().method() === 'POST') return r.fulfill({ status: 409, json: { error: 'busy' } });
    const id = u.pathname.match(/\/g(\d+)$/); if (id) return r.fulfill({ json: { generation: gen(Number(id[1]), 'done') } });
    return r.fulfill({ json: { generations: st.kept ? [{ ...gen(st.kept, 'done'), id: 'k7', version: 7 }] : [] } });
  });
  await ctx.route(/\/api\/compare(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url()), body = r.request().postDataJSON() ?? {};
    if (u.searchParams.get('action') === 'run') { st.n++; return r.fulfill({ status: 202, json: { generation: gen(st.n, 'running') } }); }
    if (u.searchParams.get('action') === 'keep') { st.kept = Number(String(body.generationId).slice(1)); return r.fulfill({ json: { ok: true, version: 7, generationId: 'k7' } }); }
    return r.fulfill({ json: { ok: true, id: 'cs_' + '0'.repeat(24) } });
  });
}

/** what the visitor sees of the photo: the composite canvas (clipped by its frame) or the AI picture */
const measure = (p) => p.evaluate(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; };
  const stage = document.querySelector('[data-testid=stage]');
  const ai = document.querySelector('[data-testid=ai-shot]');
  if (ai && ai.naturalWidth) {
    // the picture drawn inside the <img> box (object-fit: contain draws it centred at its own shape)
    const e = r(ai), ar = ai.naturalWidth / ai.naturalHeight, fit = getComputedStyle(ai).objectFit;
    let w = e.w, h = e.h;
    if (fit === 'contain' || fit === 'scale-down') { w = Math.min(e.w, e.h * ar); h = w / ar; }
    const pic = { x: e.x + (e.w - w) / 2, y: e.y + (e.h - h) / 2, w, h };
    return { kind: 'ai', box: r(stage), pic, vis: pic, ar };
  }
  const c = document.querySelector('[data-testid=composite]'), f = document.querySelector('.frame');
  // a ready look / the AI picture of the version being edited sits over the canvas: measure that picture at its own shape
  const look = document.querySelector('[data-testid=look-shot]');
  const top = look && look.naturalWidth && getComputedStyle(look).display !== 'none' ? look : null;
  const pic = r(top ?? c), fr = r(f);
  const x0 = Math.max(pic.x, fr.x), y0 = Math.max(pic.y, fr.y), x1 = Math.min(pic.x + pic.w, fr.x + fr.w), y1 = Math.min(pic.y + pic.h, fr.y + fr.h);
  return { kind: top ? 'look' : 'canvas', box: r(stage), pic, vis: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, ar: top ? top.naturalWidth / top.naturalHeight : c.width / c.height };
});
async function check(p, label) {
  // let sheets slide and the size settle (no reload)
  await p.waitForTimeout(450);
  const m = await measure(p);
  checks++;
  const { box, pic, vis, ar } = m, bad = [];
  if (Math.abs(vis.w - pic.w) > 1 || Math.abs(vis.h - pic.h) > 1) bad.push(`cut: shows ${vis.w.toFixed(1)}x${vis.h.toFixed(1)} of ${pic.w.toFixed(1)}x${pic.h.toFixed(1)}`);
  if (Math.abs(pic.w - pic.h * ar) > 1 && Math.abs(pic.h - pic.w / ar) > 1) bad.push(`shape ${pic.w.toFixed(1)}x${pic.h.toFixed(1)} is not ${ar.toFixed(3)}`);
  if (pic.x < box.x - 1 || pic.y < box.y - 1 || pic.x + pic.w > box.x + box.w + 1 || pic.y + pic.h > box.y + box.h + 1) bad.push(`outside its area ${JSON.stringify(box)}: ${JSON.stringify(pic)}`);
  const fillsW = Math.abs(pic.w - box.w) <= 1, fillsH = Math.abs(pic.h - box.h) <= 1;
  if (!fillsW && !fillsH) bad.push(`not contain: ${pic.w.toFixed(1)}x${pic.h.toFixed(1)} in ${box.w.toFixed(1)}x${box.h.toFixed(1)}`);
  if (box.w < 50 || box.h < 50) bad.push(`photo area too small ${box.w}x${box.h}`);
  if (bad.length) fails.push(`${label} [${m.kind}]: ${bad.join('; ')}`);
  console.log(`${bad.length ? 'FAIL' : 'ok  '} ${label} [${m.kind}] ${pic.w.toFixed(1)}x${pic.h.toFixed(1)} in ${box.w.toFixed(0)}x${box.h.toFixed(0)}`);
}

const ED = '.editor:not(.out)';
const closeEditor = async (p) => { await p.click(`${ED} [data-testid=panel-close]`); await p.waitForSelector(ED, { state: 'detached' }).catch(() => {}); };
async function popups(p, tag) {
  const cats = await p.$$eval('[data-testid=dock] [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
  for (const c of cats.slice(0, 3)) {
    await p.click(`[data-testid=cat-${c}]`);
    if (await p.locator('[data-testid=mark-all]').count()) await p.click('[data-testid=mark-all]');
    await p.waitForSelector(`${ED} [data-testid=panel-close]`, { timeout: 5000 });
    await check(p, `${tag} editor ${c} open`);
    await closeEditor(p);
    await check(p, `${tag} editor ${c} closed`);
  }
  const sheet = async (open, sel, close, name) => {
    if (!(await p.locator(open).count()) || !(await p.locator(open).first().isVisible())) return;
    await p.locator(open).first().click(); await p.waitForSelector(sel);
    await check(p, `${tag} ${name} open`);
    await p.locator(close).first().click(); await p.waitForSelector(sel, { state: 'detached' }).catch(() => {});
    await check(p, `${tag} ${name} closed`);
  };
  await sheet('[data-testid=history-open]', '[data-testid=history]', '[data-testid=history-close]', 'History');
  await sheet('[data-testid=top-share]', '[data-testid=takehome]', '[data-testid=finish-close]', 'Finish');
  await sheet('[data-testid=room-size]', '.layer .sheet', '.layer .sheet .x', 'room size');
  await sheet('[data-testid=tool-compare]', '[data-testid=compare-ui]', '[data-testid=compare-close]', 'Compare');
}

async function multiCompare(p, tag) {
  const cats = await p.$$eval('[data-testid=dock] [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
  const cat = cats.includes('veneer') ? 'veneer' : cats[0];
  await p.click(`[data-testid=cat-${cat}]`);
  if (await p.locator('[data-testid=mark-all]').count()) await p.click('[data-testid=mark-all]');
  await p.waitForSelector(`${ED} .grid .tile`);
  if (await p.locator(`${ED} [data-testid=step-brand].now`).count()) { await p.locator(`${ED} .grid [data-testid^=brand-]`).first().click(); await p.waitForTimeout(500); }
  const types = await p.locator(`${ED} .grid .tile`).count(); let ok = false;
  for (let t = 0; t < types && !ok; t++) {
    if (t) { await p.click(`${ED} [data-testid=step-type]`); await p.waitForTimeout(300); }
    await p.locator(`${ED} .grid .tile`).nth(t).click(); await p.waitForTimeout(600);
    ok = await p.locator(`${ED} [data-testid=step-variant].now`).count() && await p.locator(`${ED} .grid [data-testid^=variant-]`).count() >= 3;
  }
  if (!ok) throw new Error(`${cat}: no type with 3 variants`);
  await p.click(`${ED} [data-testid=compare-toggle]`);
  for (let i = 0; i < 3; i++) { await p.locator(`${ED} .grid [data-testid^=variant-]`).nth(i).click(); await p.waitForTimeout(150); }
  await p.click(`${ED} [data-testid=compare-done]`); await p.waitForTimeout(500);
  if (await p.locator(`${ED} [data-testid=panel-close]`).count()) await closeEditor(p);
  await p.click('[data-testid=generate]');
  await p.waitForSelector('[data-testid=compare-results]');
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=compare-results] [data-status=done]').length === 3, null, { timeout: 30000 });
  await check(p, `${tag} compare results open`);
  const W = p.viewportSize().width;
  if (W < 700 && await p.locator('[data-testid=compare-dot-2]').count()) { await p.click('[data-testid=compare-dot-2]'); await p.waitForTimeout(700); }
  // DISABLED: compare-keep-one — was: await p.click('[data-testid=compare-keep-2]'); await p.waitForTimeout(1500);
  // compare keeps all: every picture is saved as a version, then the results close on their own
  await p.waitForSelector('[data-testid=compare-results]', { state: 'detached', timeout: 15000 }); await p.waitForTimeout(800);
}
async function intoRoom(ctx) {
  await stubLeads(ctx);
  await fakeAi(ctx);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => fails.push(`page error ${e.message}`));
  await p.goto(BASE + '/');
  await details(p);
  await p.evaluate(() => localStorage.setItem('eye_ai_on', '1'));
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]');
  await p.click('[data-testid=name-0-living-room]').catch(() => {});
  await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 });
  await p.waitForTimeout(800);
  return p;
}

const b = await chromium.launch();
try {
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  const p = await intoRoom(ctx);
  await check(p, '1440x900 room');
  await popups(p, '1440x900');

  // multi-compare (3 AI pictures, mocked) -> keep one: a second version, the AI picture on the photo, and Compare
  await multiCompare(p, '1440x900');
  await check(p, '1440x900 AI picture kept');
  await popups(p, '1440x900 v2');
  const cats = await p.$$eval('[data-testid=dock] [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));

  // window sizes, with and without a popup open
  for (const [w, h] of [[1024, 768], [390, 844], [844, 390], [1440, 900]]) {
    const tag = `${w}x${h}`;
    await p.setViewportSize({ width: w, height: h });
    await check(p, `${tag} resized`);
    // resize while an editor is open, then close it
    await p.click(`[data-testid=cat-${cats[0]}]`);
    if (await p.locator('[data-testid=mark-all]').count()) await p.click('[data-testid=mark-all]');
    await p.waitForSelector(`${ED} [data-testid=panel-close]`);
    const [w2, h2] = w > h ? [h, w] : [w + 200, h - 100];
    await p.setViewportSize({ width: w2, height: h2 });
    await check(p, `${tag} -> ${w2}x${h2} with editor open`);
    await p.setViewportSize({ width: w, height: h });
    await closeEditor(p);
    await check(p, `${tag} editor closed after resize`);
    await popups(p, tag);
  }
  // rotate (orientationchange): a phone turned on its side and back
  await p.setViewportSize({ width: 390, height: 844 });
  await check(p, 'rotate 390x844');
  await p.setViewportSize({ width: 844, height: 390 });
  await p.evaluate(() => dispatchEvent(new Event('orientationchange')));
  await check(p, 'rotate 844x390');
  await ctx.close();
  // touch phones (upright and on its side), each from the start: popups, multi-compare, the AI picture, rotation
  for (const [w, h] of [[390, 844], [844, 390]]) {
    const tag = `phone ${w}x${h}`;
    const c2 = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, hasTouch: true, isMobile: true });
    const q = await intoRoom(c2);
    await check(q, `${tag} room`);
    await popups(q, tag);
    await multiCompare(q, tag);
    await check(q, `${tag} AI picture kept`);
    await popups(q, `${tag} v2`);
    await q.setViewportSize({ width: h, height: w });
    await q.evaluate(() => dispatchEvent(new Event('orientationchange')));
    await check(q, `${tag} rotated`);
    await popups(q, `${tag} rotated`);
    await c2.close();
  }
} catch (e) {
  fails.push(`flow: ${e.message.split('\n')[0]}`);
} finally {
  await b.close();
}
console.log(`\n${checks} checks, ${fails.length} failed`);
if (fails.length) { console.log(fails.map((f) => ' - ' + f).join('\n')); process.exit(1); }
console.log('PASS photo-fit');
