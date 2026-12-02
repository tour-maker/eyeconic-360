// End-to-end check of the static site at 3 sizes: taps, pixel compare, design links, sharing, QR.
// Usage: node tests/site.mjs [baseUrl]   (default http://localhost:4173)
import { chromium, devices } from '../web/node_modules/playwright/index.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../screenshots/', import.meta.url).pathname;
const browser = await chromium.launch();
const problems = [];
const results = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };

async function open(ctx, path, name) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`${name}: ${m.text()}`));
  await page.goto(BASE + path);
  await page.waitForSelector('[data-testid=composite]');
  await page.waitForFunction(() => window.__agneya?.audit);
  await page.waitForTimeout(500);
  return page;
}
const settle = (p) => p.waitForTimeout(300);
async function audit(page, label) {
  const a = await page.evaluate(() => window.__agneya.audit());
  const ms = await page.evaluate(() => Math.round(window.__agneya.lastRenderMs));
  results.push({ step: label, renderMs: ms, outsideChanged: a.outsideChanged, insideChanged: a.insideChanged });
  check(a.outsideChanged === 0, `${label}: ${a.outsideChanged} pixels changed outside`);
}
const tapSpot = async (p, id) => { await p.click(`[data-testid=hotspot-${id}]`); await settle(p); };

// ---------- Desktop 1440 ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await open(ctx, '/', 'desktop');
  const t = await p.evaluate(() => window.__agneya.roomOpenMs);
  results.push({ step: 'desktop: first room open (local)', renderMs: Math.round(t) });
  check((await p.textContent('[data-testid=panel]')).includes('Tap a gold dot to start.'), 'empty state text missing');
  await p.screenshot({ path: OUT + 'desktop-1-start.png' });
  await tapSpot(p, 'sofa-1');
  await p.click('[data-testid=option-sofa-emerald-velvet]'); await settle(p); await audit(p, 'desktop: sofa option');
  await p.waitForTimeout(400);
  await p.screenshot({ path: OUT + 'desktop-2-options.png' });
  await tapSpot(p, 'wall-1'); await p.click('[data-testid=tab-finish]'); await p.click('[data-testid=finish-sage]'); await settle(p); await audit(p, 'desktop: wall sage');
  await p.screenshot({ path: OUT + 'desktop-3-finish.png' });
  await tapSpot(p, 'curtains-1'); await p.click('[data-testid=option-curtain-green-velvet]'); await settle(p);
  await p.click('[data-testid=tab-finish]'); await p.click('[data-testid=finish-blush]'); await settle(p); await audit(p, 'desktop: curtains option + finish');
  await p.click('[data-testid=tab-custom]'); await settle(p);
  check((await p.textContent('[data-testid=custom-soon]')).includes('Coming soon at the expo'), 'custom tab text');
  await p.click('[data-testid=room-bedroom-01]'); await p.waitForSelector('[data-testid=hotspot-bed-1]'); await p.waitForFunction(() => window.__agneya?.audit); await settle(p);
  await tapSpot(p, 'ac-1'); await p.click('[data-testid=option-ac-matte-black]'); await settle(p); await audit(p, 'desktop: bedroom AC');
  await p.click('[data-testid=room-living-01]'); await p.waitForSelector('[data-testid=hotspot-sofa-1]'); await p.waitForTimeout(500);
  await p.click('[data-testid=tool-compare]'); await settle(p);
  await p.screenshot({ path: OUT + 'desktop-4-compare.png' });
  await p.click('[data-testid=tool-compare]');
  const url = p.url();
  results.push({ step: 'design link in address bar: ' + url.replace(BASE, '') });
  await p.click('[data-testid=tool-save]'); await p.waitForSelector('.qr svg'); await p.waitForTimeout(600);
  await p.screenshot({ path: OUT + 'desktop-5-takehome.png' });
  const link = (await p.textContent('[data-testid=design-link]')).trim();
  check(link === url, `take-home link ${link} != address ${url}`);
  const [popup] = await Promise.all([p.waitForEvent('popup'), p.click('[data-testid=share]')]);
  const wa = popup.url();
  results.push({ step: 'desktop share opens: ' + decodeURIComponent(wa).slice(0, 120) });
  check(wa.includes('wa.me') || wa.includes('whatsapp'), 'desktop share did not open WhatsApp');
  const waText = new URL(wa).searchParams.get('text');
  check(waText === 'My Agneya design: ' + link, `WhatsApp text is "${waText}"`);
  const living = await p.evaluate(() => JSON.stringify(window.__agneya.store.getState().choices));
  await ctx.close();

  // ---------- fresh browser opens the shared link ----------
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p2 = await open(ctx2, link.replace(/^https?:\/\/[^/]+/, ''), 'fresh');
  const restored = await p2.evaluate(() => JSON.stringify(window.__agneya.store.getState().choices));
  check(restored === living, `restored design differs:\n${restored}\n${living}`);
  results.push({ step: 'fresh browser restores the same design', renderMs: restored === living ? 'same' : 'DIFFERENT' });
  await audit(p2, 'fresh: restored living');
  await p2.screenshot({ path: OUT + 'desktop-6-restored.png' });
  await ctx2.close();
}

// ---------- iPad 1024 and phone 390: Web Share with the JPG ----------
for (const [name, opts] of [
  ['ipad', { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
  ['phone', { ...devices['iPhone 13'], defaultBrowserType: undefined, viewport: { width: 390, height: 844 } }],
]) {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript(() => {
    window.__shared = null;
    navigator.canShare = (d) => !!d;
    navigator.share = async (d) => { window.__shared = { text: d.text, files: (d.files || []).map((f) => ({ name: f.name, type: f.type, size: f.size })) }; };
  });
  const p = await open(ctx, '/bedroom?bed=beige-upholstered&wall=sage&curtains=green-velvet', name);
  await p.screenshot({ path: OUT + `${name}-1-room.png` });
  await audit(p, `${name}: link-restored bedroom`);
  await p.tap(`[data-testid=hotspot-cushions-1]`); await settle(p);
  await p.tap('[data-testid=option-cushion-mustard]'); await settle(p); await audit(p, `${name}: cushions`);
  await p.screenshot({ path: OUT + `${name}-2-panel.png` });
  await p.tap('[data-testid=tab-finish]'); await settle(p);
  await p.screenshot({ path: OUT + `${name}-3-finish.png` });
  await p.tap('[data-testid=tool-save]'); await p.waitForSelector('.qr svg'); await p.waitForFunction(() => !document.querySelector('[data-testid=share]').disabled);
  await p.waitForTimeout(600);
  await p.screenshot({ path: OUT + `${name}-4-takehome.png` });
  await p.tap('[data-testid=share]'); await p.waitForTimeout(300);
  const shared = await p.evaluate(() => window.__shared);
  const link = (await p.textContent('[data-testid=design-link]')).trim();
  results.push({ step: `${name} share: ${JSON.stringify(shared)}`.slice(0, 160) });
  check(shared?.files?.[0]?.type === 'image/jpeg' && shared.files[0].size > 50000, `${name}: share had no JPG`);
  check(shared?.text === 'My Agneya design: ' + link, `${name}: share text wrong`);
  await ctx.close();
}

console.table(results);
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'All checks passed');
await browser.close();
