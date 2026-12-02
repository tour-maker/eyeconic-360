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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  const p = await open(ctx, '/', 'desktop');
  const t = await p.evaluate(() => window.__agneya.roomOpenMs);
  results.push({ step: 'desktop: first room open', renderMs: Math.round(t) });
  check((await p.textContent('[data-testid=panel]')).includes('Tap a dot on the photo to start.'), 'empty state text missing');
  await p.screenshot({ path: OUT + 'desktop-1-start.png' });
  // category bar filters the hotspots
  await p.click('[data-testid=cat-furniture]'); await settle(p);
  const shown = await p.$$eval('.hotspot', (els) => els.map((e) => e.dataset.testid).sort());
  check(JSON.stringify(shown) === JSON.stringify(['hotspot-chair-1', 'hotspot-sofa-1', 'hotspot-table-1']), `furniture filter shows ${shown}`);
  results.push({ step: 'category Furniture shows: ' + shown.join(', ') });
  await p.screenshot({ path: OUT + 'desktop-2-category.png' });
  await p.click('[data-testid=cat-all]'); await settle(p);
  await tapSpot(p, 'sofa-1');
  await p.click('[data-testid=option-sofa-emerald-velvet]'); await settle(p); await audit(p, 'desktop: sofa option');
  await p.click('[data-testid=variant-l-shape]'); await p.click('[data-testid=surface-matt]'); await settle(p); await audit(p, 'desktop: sofa + type + finish');
  check((await p.textContent('[data-testid=current-choice]')).includes('L-shape · Matt'), 'sofa summary');
  await p.$eval('.panel-body', (e) => e.scrollTo(0, 0)); await p.waitForTimeout(300);
  await p.screenshot({ path: OUT + 'desktop-3-panel.png' });
  await tapSpot(p, 'wall-1'); await p.click('[data-testid=colour-sage]'); await p.click('[data-testid=surface-satin]'); await settle(p); await audit(p, 'desktop: wall sage satin');
  await p.screenshot({ path: OUT + 'desktop-4-colour.png' });
  await tapSpot(p, 'curtains-1'); await p.click('[data-testid=option-curtain-green-velvet]'); await settle(p);
  await p.click('[data-testid=colour-blush]'); await settle(p); await audit(p, 'desktop: curtains option + colour');
  check((await p.textContent('[data-testid=custom-soon]')).includes('Custom: coming soon at the expo'), 'custom text');
  await p.click('[data-testid=room-bedroom-01]'); await p.waitForSelector('[data-testid=hotspot-bed-1]'); await p.waitForFunction(() => window.__agneya?.audit); await settle(p);
  await tapSpot(p, 'ac-1'); await p.click('[data-testid=option-ac-matte-black]'); await settle(p); await audit(p, 'desktop: bedroom AC');
  await p.click('[data-testid=room-living-01]'); await p.waitForSelector('[data-testid=hotspot-sofa-1]'); await p.waitForTimeout(500);
  await p.click('[data-testid=tool-compare]'); await settle(p);
  await p.screenshot({ path: OUT + 'desktop-5-compare.png' });
  await p.click('[data-testid=tool-compare]');
  const url = p.url();
  results.push({ step: 'design link in address bar: ' + url.replace(BASE, '') });
  await p.click('[data-testid=tool-save]'); await p.waitForSelector('.qr svg'); await p.waitForTimeout(600);
  await p.screenshot({ path: OUT + 'desktop-6-takehome.png' });
  const link = (await p.textContent('[data-testid=design-link]')).trim();
  check(link === url, `take-home link ${link} != address ${url}`);
  const [popup] = await Promise.all([p.waitForEvent('popup'), p.click('[data-testid=share]')]);
  const wa = popup.url();
  results.push({ step: 'desktop share opens: ' + decodeURIComponent(wa).slice(0, 120) });
  check(wa.includes('wa.me') || wa.includes('whatsapp'), 'desktop share did not open WhatsApp');
  const waText = new URL(wa).searchParams.get('text');
  check(waText === 'My 360Eye design: ' + link, `WhatsApp text is "${waText}"`);
  await popup.close();
  await p.keyboard.press('Escape');
  await p.click('[data-testid=theme]'); await p.waitForTimeout(400);
  check(await p.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'dark mode toggle');
  await tapSpot(p, 'sofa-1'); await p.waitForTimeout(300);
  await p.screenshot({ path: OUT + 'desktop-7-dark.png' });
  const living = await p.evaluate(() => JSON.stringify(window.__agneya.store.getState().choices));
  await ctx.close();

  // ---------- fresh browser opens the shared link ----------
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p2 = await open(ctx2, link.replace(/^https?:\/\/[^/]+/, ''), 'fresh');
  const norm = (j) => JSON.stringify(JSON.parse(j), (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
  const restored = norm(await p2.evaluate(() => JSON.stringify(window.__agneya.store.getState().choices)));
  check(restored === norm(living), `restored design differs:\n${restored}\n${living}`);
  results.push({ step: 'fresh browser restores the same design', renderMs: restored === norm(living) ? 'same' : 'DIFFERENT' });
  await audit(p2, 'fresh: restored living');
  await p2.screenshot({ path: OUT + 'desktop-8-restored.png' });
  // a link made by the previous version still opens
  const p3 = await open(ctx2, '/living?sofa=emerald-velvet&wall=sage&curtains=green-velvet.blush&bedroom.ac=matte-black', 'old-link');
  const old = await p3.evaluate(() => window.__agneya.store.getState().choices);
  check(old['living-01']?.['curtains-1']?.colour === 'blush' && old['bedroom-01']?.['ac-1']?.product === 'ac-matte-black', 'old link not restored');
  await audit(p3, 'old link restored');
  await ctx2.close();
}

// ---------- tablet 1024 (drawer), tablet 768 portrait and phone 390 (bottom sheet): Web Share with the JPG ----------
for (const [name, opts] of [
  ['ipad', { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
  ['ipad-portrait', { viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
  ['phone', { ...devices['iPhone 13'], defaultBrowserType: undefined, viewport: { width: 390, height: 844 } }],
]) {
  const ctx = await browser.newContext({ ...opts, colorScheme: 'light' });
  await ctx.addInitScript(() => {
    window.__shared = null;
    navigator.canShare = (d) => !!d;
    navigator.share = async (d) => { window.__shared = { text: d.text, files: (d.files || []).map((f) => ({ name: f.name, type: f.type, size: f.size })) }; };
  });
  const p = await open(ctx, '/bedroom?bed=beige-upholstered&wall=sage~matt&curtains=green-velvet', name);
  await p.screenshot({ path: OUT + `${name}-1-room.png` });
  await audit(p, `${name}: link-restored bedroom`);
  await p.tap(`[data-testid=hotspot-cushions-1]`); await settle(p);
  await p.tap('[data-testid=option-cushion-mustard]'); await settle(p); await audit(p, `${name}: cushions`);
  check((await p.textContent('[data-testid=current-choice]')).includes('Mustard'), `${name}: mustard cushions not chosen`);
  await p.screenshot({ path: OUT + `${name}-2-panel.png` });
  if (name !== 'ipad') {
    await p.tap('.sheet-handle'); await p.waitForTimeout(400);
    check(await p.$eval('[data-testid=panel]', (e) => e.classList.contains('expanded')), `${name}: handle did not expand the sheet`);
    await p.$eval('.panel-body', (e) => e.scrollTo(0, 420)); await p.waitForTimeout(200);
    await p.screenshot({ path: OUT + `${name}-3-sheet.png` });
    await p.tap('.sheet-handle'); await p.waitForTimeout(300);
    check((await p.textContent('[data-testid=current-choice]')).includes('Mustard'), `${name}: handle tap changed the choice`);
  } else {
    await p.$eval('.panel-body', (e) => e.scrollTo(0, 420)); await p.waitForTimeout(200);
    await p.screenshot({ path: OUT + `${name}-3-drawer.png` });
  }
  if (name === 'phone') {
    // touch targets: at least 44 px tall
    const small = await p.$$eval('.cat, .chip-btn, .toolbar button, .hotspot, .rooms button, .icon-btn', (els) =>
      els.filter((e) => e.offsetParent && e.getBoundingClientRect().height < 36).map((e) => e.className + ' ' + Math.round(e.getBoundingClientRect().height)));
    const under44 = await p.$$eval('.cat, .chip-btn, .toolbar button, .hotspot, .icon-btn, .swatch, .card, .sheet-handle', (els) =>
      els.filter((e) => e.offsetParent && Math.min(e.getBoundingClientRect().height, e.getBoundingClientRect().width) < 44).map((e) => e.className.split(' ')[0] + ':' + Math.round(e.getBoundingClientRect().height)));
    const wide = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth || document.querySelector('.panel').scrollWidth > innerWidth);
    check(!wide, 'phone: page wider than the screen');
    results.push({ step: `phone: targets under 44 px: ${under44.join(', ') || 'none'}` });
    check(!small.length, `phone: tiny targets ${small}`);
  }
  await p.tap('[data-testid=tool-save]'); await p.waitForSelector('.qr svg'); await p.waitForFunction(() => !document.querySelector('[data-testid=share]').disabled);
  await p.waitForTimeout(600);
  await p.screenshot({ path: OUT + `${name}-4-takehome.png` });
  await p.tap('[data-testid=share]'); await p.waitForTimeout(300);
  const shared = await p.evaluate(() => window.__shared);
  const link = (await p.textContent('[data-testid=design-link]')).trim();
  results.push({ step: `${name} share: ${JSON.stringify(shared)}`.slice(0, 160) });
  check(shared?.files?.[0]?.type === 'image/jpeg' && shared.files[0].size > 50000, `${name}: share had no JPG`);
  check(shared?.text === 'My 360Eye design: ' + link, `${name}: share text wrong`);
  await ctx.close();
}

console.table(results);
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'All checks passed');
await browser.close();
