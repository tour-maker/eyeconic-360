// "Use your own" end to end at 4 sizes: phone photo and a 5-page brochure PDF, draw (outline + brush),
// change, compare, save and share; pixels outside drawn areas must not change.
// Usage: ../.venv-ai/bin/python tests/make_fixtures.py && node tests/custom.mjs [baseUrl]
// the local test server has no AI service: its 500 for /api/generate is expected (the app falls back to the instant preview)
import { chromium, devices } from '../web/node_modules/playwright/index.mjs';
// our own server only: the lead, and (since the AI history feature) a copy of an uploaded photo + the visitor's history;
// a brochure PDF is never sent, and nothing goes to any other address
const OUR_API = /\/api\/(lead|staff|rooms(\/.*)?|history)$/;
import { stubLeads, details, choosePath } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4173';
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const OUT = new URL('../test-output/', import.meta.url).pathname;
const browser = await chromium.launch();
const problems = [];
const results = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const settle = (p, ms = 350) => p.waitForTimeout(ms);

async function audit(p, label) {
  await settle(p, 450);
  const a = await p.evaluate(() => window.__agneya.audit());
  results.push({ step: label, outsideChanged: a.outsideChanged, insideChanged: a.insideChanged });
  check(a.outsideChanged === 0, `${label}: ${a.outsideChanged} pixels changed outside`);
  check(a.insideChanged > 0, `${label}: nothing changed inside`);
}
/** In the editor of the area just drawn: finish then colour, then Save. */
const pick = (p, ids) => choosePath(p, null, ids);
/** Screen point for a fraction of the photo. */
async function at(p, fx, fy) {
  const r = await p.$eval('.frame', (f) => { const b = f.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
  return { x: r.x + fx * r.w, y: r.y + fy * r.h };
}
async function outline(p, pts) {
  await p.click('[data-testid=tool-draw]'); await settle(p, 200);
  await p.click('[data-testid=tool-outline]');
  for (const [fx, fy] of pts) { const q = await at(p, fx, fy); await p.mouse.click(q.x, q.y); await settle(p, 80); }
  await p.click('[data-testid=draw-done]'); await settle(p);
}
async function brush(p, rows) {
  await p.click('[data-testid=tool-draw]'); await settle(p, 200);
  await p.click('[data-testid=tool-brush]');
  for (const [y, x0, x1] of rows) {
    const a = await at(p, x0, y), b = await at(p, x1, y);
    await p.mouse.move(a.x, a.y); await p.mouse.down();
    for (let i = 1; i <= 12; i++) await p.mouse.move(a.x + ((b.x - a.x) * i) / 12, a.y);
    await p.mouse.up(); await settle(p, 80);
  }
  check(await p.locator('[data-testid=brush-preview] polyline').count() === rows.length, 'brush strokes not shown');
  await p.click('[data-testid=draw-done]'); await settle(p);
}

for (const [name, opts] of [
  ['desktop', { viewport: { width: 1440, height: 900 } }],
  ['tablet-1024', { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
  ['tablet-768', { viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
  ['phone-390', { ...devices['iPhone 13'], defaultBrowserType: undefined, viewport: { width: 390, height: 844 } }],
]) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts, colorScheme: 'light', acceptDownloads: true });
  await ctx.addInitScript(() => {
    window.__shared = null;
    navigator.canShare = (d) => !!d;
    navigator.share = async (d) => { window.__shared = { text: d.text, files: (d.files || []).map((f) => ({ name: f.name, type: f.type, size: f.size })) }; };
  });
  const leads = await stubLeads(ctx);
  let p = await ctx.newPage();
  const uploads = [];
  p.on('request', (r) => { if (r.method() !== 'GET' && !OUR_API.test(r.url())) uploads.push(r.url()); });
  p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && !/\/api\/generate/.test(m.location()?.url ?? '') && problems.push(`${name}: ${m.text()}`));
  await p.goto(BASE + '/');
  await details(p);
  await p.waitForSelector('[data-testid=custom-card]'); await settle(p, 800);
  check((await p.textContent('[data-testid=custom-card]')).includes('A copy is saved to your history'), `${name}: privacy note missing`);
  await p.screenshot({ path: OUT + `${name}-6-welcome-own.png` });

  // wrong type and too big: friendly messages
  await p.setInputFiles('[data-testid=file-photo]', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  const e1 = await p.textContent('[data-testid=custom-error]');
  check(e1.includes('JPG, PNG or HEIC'), `${name}: wrong-type message "${e1}"`);
  await p.setInputFiles('[data-testid=file-pdf]', { name: 'huge.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(21 * 1024 * 1024) });
  const e2 = await p.textContent('[data-testid=custom-error]');
  check(e2.includes('under 20 MB'), `${name}: size message "${e2}"`);
  if (name === 'desktop') results.push({ step: `messages: "${e1}" / "${e2}"` });

  // ---- phone photo ----
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=tool-draw]');
  await p.waitForFunction(() => window.__agneya?.audit); await settle(p, 500);
  const size = await p.evaluate(() => window.__agneya.store.getState().roomId);
  check(size === 'custom', `${name}: custom room not open`);
  check(await p.locator('[data-testid=draw-hint]').count() === 1, `${name}: draw hint missing`);
  await p.screenshot({ path: OUT + `${name}-7-own-photo.png` });
  // wall: outline
  await outline(p, [[0.70, 0.3], [0.97, 0.3], [0.97, 0.58], [0.70, 0.58]]);
  check(await p.locator('[data-testid^=option-]').count() === 0, `${name}: ready options on a drawn area`);
  await pick(p, ['surface-satin', 'colour-sage']); await audit(p, `${name}: own photo, wall outline, sage`);
  // sofa: brush
  await brush(p, [[0.74, 0.5, 0.95], [0.82, 0.48, 0.97], [0.9, 0.46, 0.97]]);
  await pick(p, ['surface-matt', 'colour-emerald_velvet']); await audit(p, `${name}: own photo, sofa brush, emerald + matt`);
  await p.screenshot({ path: OUT + `${name}-8-own-drawn.png` });
  const wide = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth || scrollY > 0 || document.querySelector('#app').scrollTop > 0);
  check(!wide, `${name}: the page moved or got wider than the screen`);
  await p.evaluate(() => window.__agneya.store.getState().select(null)); await settle(p);
  await p.click('[data-testid=tool-compare]'); await p.waitForSelector('.cmpbox img'); await settle(p, 800);
  await p.screenshot({ path: OUT + `${name}-9-own-compare.png` });
  await p.click('[data-testid=compare-close]'); await settle(p);
  await p.click('[data-testid=top-share]'); await p.waitForSelector('.qr svg'); await settle(p, 600);
  await p.screenshot({ path: OUT + `${name}-10-own-takehome.png` });
  const link = (await p.textContent('[data-testid=design-link]')).trim();
  const [popup] = await Promise.all([p.waitForEvent('popup'), p.click('[data-testid=share]')]);
  const text = new URL(popup.url()).searchParams.get('text');
  check(text?.includes(link) && popup.url().includes('919876543210'), `${name}: WhatsApp "${popup.url().slice(0, 80)}"`);
  results.push({ step: `${name}: WhatsApp to the client with "${text}"` });
  await popup.close();
  await p.click('[data-testid=finish-close]'); await settle(p);

  // ---- 5-page brochure (fresh tab) ----
  await p.close();
  p = await ctx.newPage();
  p.on('request', (r) => { if (r.method() !== 'GET' && !OUR_API.test(r.url())) uploads.push(r.url()); });
  p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && !/\/api\/generate/.test(m.location()?.url ?? '') && problems.push(`${name}: ${m.text()}`));
  await p.goto(BASE + '/');
  await details(p);
  await p.waitForSelector('[data-testid=custom-card]');
  await p.setInputFiles('[data-testid=file-pdf]', FIX + 'brochure.pdf');
  await p.waitForSelector('[data-testid=pdf-picker]');
  await p.waitForFunction(() => document.querySelectorAll('.page-thumb img').length === 5, null, { timeout: 30000 });
  check(await p.locator('.page-thumb').count() === 5, `${name}: not 5 pages`);
  await settle(p, 300);
  await p.screenshot({ path: OUT + `${name}-11-brochure-pages.png` });
  await p.click('[data-testid=pdf-page-2]');
  await p.waitForSelector('[data-testid=crop-box] img'); await settle(p, 400);
  // page 2 has two pictures side by side: frame the left one (living room)
  const box = await p.$eval('[data-testid=crop-box]', (b) => { b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  check(box.y >= 0 && box.y + box.h <= (await p.evaluate(() => innerHeight)), `${name}: crop page does not fit the screen`);
  const dragTo = async (handle, fx, fy) => {
    const box = await p.$eval('[data-testid=crop-box]', (b) => { const r = b.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    const h = await p.$eval(`[data-testid=crop-${handle}]`, (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await p.mouse.move(h.x, h.y); await p.mouse.down();
    await p.mouse.move(box.x + fx * box.w, box.y + fy * box.h, { steps: 6 }); await p.mouse.up();
  };
  await dragTo('nw', 90 / 1240, 260 / 1754);
  await dragTo('se', 610 / 1240, 650 / 1754);
  await settle(p, 200);
  await p.screenshot({ path: OUT + `${name}-12-brochure-crop.png` });
  await p.click('[data-testid=use-crop]');
  await p.waitForSelector('[data-testid=tool-draw]'); await p.waitForFunction(() => window.__agneya?.audit); await settle(p, 500);
  const [cw, ch] = await p.evaluate(async () => (await window.__agneya.store.getState().roomId) && document.querySelector('[data-testid=composite]') && [document.querySelector('[data-testid=composite]').width, document.querySelector('[data-testid=composite]').height]);
  check(Math.abs(cw / ch - 520 / 390) < 0.08, `${name}: cropped room is ${cw}x${ch}, expected about 4:3`);
  await outline(p, [[0.62, 0.15], [0.98, 0.15], [0.98, 0.6], [0.62, 0.6]]);
  await pick(p, ['surface-matt', 'colour-terracotta']); await audit(p, `${name}: brochure crop ${cw}x${ch}, wall terracotta`);
  await p.evaluate(() => window.__agneya.store.getState().select(null)); await settle(p, 400);
  await p.screenshot({ path: OUT + `${name}-13-brochure-room.png` });
  check(uploads.length === 0, `${name}: the page sent data out: ${uploads.join(', ')}`);
  check(leads.length > 0 && leads.every((l) => JSON.stringify(l).length < 6000 && !/data:|base64|blob:/.test(JSON.stringify(l))), `${name}: a lead carried file data`);
  results.push({ step: `${name}: requests that send data: ${uploads.length}` });
  await ctx.close();
}

console.table(results);
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'All checks passed');
await browser.close();
