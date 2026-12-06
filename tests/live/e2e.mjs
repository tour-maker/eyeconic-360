// Final end-to-end test against a LIVE site, per screen size, with REAL leads (obviously-test identities, recorded
// in test-output/live-created-<host>.json so admin-live.mjs can delete them afterwards).
//   node tests/live/e2e.mjs <baseUrl> [390x844,844x390,768x1024,1024x768,1440x900]
// Demo: details -> how-demo -> living-01, kitchen-01, bedroom-01: every category button opens an editor/picker with
// loaded pictures, pick something -> Generate preview -> Compare -> Finish (QR, WhatsApp, copy link, save image).
// New visitor clears. Upload: phone photo -> names -> Floor -> mark one part (draw) or all -> Generate preview -> Finish.
import { statSync, readFileSync, existsSync } from 'node:fs';
import { chromium } from '../../web/node_modules/playwright/index.mjs';
import { details, prep } from '../flow-util.mjs';
import { ROOT, OUT, SIZES, host, identity, record, checker, watch, leadId, report } from './util.mjs';
const BASE = (process.argv[2] ?? '').replace(/\/$/, '');
if (!/^https?:\/\//.test(BASE)) { console.log('Usage: node tests/live/e2e.mjs <baseUrl> [sizes]'); process.exit(2); }
const sizes = (process.argv[3] ?? Object.keys(SIZES).join(',')).split(',');
const PHOTO = ROOT + 'tests/fixtures/phone-photo.jpg';
if (!existsSync(PHOTO)) { console.log(`Missing ${PHOTO}`); process.exit(2); }
const H = host(BASE), problems = [], notes = [];
const b = await chromium.launch();
const visible = (p, sel) => p.locator(sel).first().isVisible().catch(() => false);

/** Pick a tile in the open editor and walk the steps until it saves and closes (a picker left open is closed). */
async function pickAndSave(p) {
  for (let i = 0; i < 10; i++) {
    if (await p.locator('.editor[data-state=object]:not(.out)').count()) {
      const free = p.locator('.editor .grid .tile:not(.on)');
      const t = i === 0 && await free.count() ? free.first() : (await p.locator('.editor .grid .tile.on').count() ? p.locator('.editor .grid .tile.on').first() : p.locator('.editor .grid .tile').first());
      await t.click().catch(() => {}); await p.waitForTimeout(550);
    } else if (await p.locator('.editor[data-state=chooser]').count()) { await p.click('[data-testid=panel-close]').catch(() => {}); await p.waitForTimeout(400); } else break;
  }
  return !(await p.locator('.editor').count());
}
// pictures may still be on their way on a cold first load: wait up to 8 s for every tile image before judging
const tilesWithoutPicture = async (p, sel) => { await p.waitForFunction((s) => [...document.querySelectorAll(`${s} img`)].every((i) => i.complete), sel, { timeout: 8000 }).catch(() => {}); return tilesNow(p, sel); };
const tilesNow = (p, sel) => p.$$eval(sel, (e) => e.filter((t) => {
  const i = t.querySelector('img'); const sw = t.querySelector('.hexpic, .sw, .flat, [style*=background]'); const cv = t.querySelector('canvas');
  return !(i ? i.complete && i.naturalWidth > 0 : sw || (cv && cv.width > 0));
}).length);

async function generate(p, ck, tag) {
  if (!(await visible(p, '[data-testid=generate]'))) { await ck(p, false, `${tag}: no Generate preview button after a change`); return; }
  await p.click('[data-testid=generate]');
  await ck(p, await p.waitForSelector('[data-testid=generate]', { state: 'detached', timeout: 30000 }).then(() => true, () => false), `${tag}: Generate preview did not finish`);
  await p.waitForTimeout(500);
}
async function compare(p, ck, tag) {
  await prep(p, 'tool-compare');
  if (!(await visible(p, '[data-testid=tool-compare]'))) { notes.push(`${tag}: no Compare button shown`); return; }
  await p.locator('[data-testid=tool-compare]').first().click();
  if (!await ck(p, await p.waitForSelector('[data-testid=compare-ui]', { timeout: 8000 }).then(() => true, () => false), `${tag}: Compare did not open`)) return;
  await p.waitForTimeout(600);
  if (await p.locator('[data-testid=cmp-b]').count()) {
    await p.click('[data-testid=cmp-b]');
    if (await ck(p, await p.waitForSelector('[data-testid=cmp-menu]', { timeout: 5000 }).then(() => true, () => false), `${tag}: compare menu did not open`)) {
      const opt = p.locator('[data-testid=cmp-menu] [data-testid^=cmp-opt-]:not([disabled])');
      if (await opt.count()) await opt.first().click(); else await p.keyboard.press('Escape');
      await p.waitForTimeout(300);
    }
  }
  if (await p.locator('[data-testid=compare-close]').count()) await p.click('[data-testid=compare-close]'); else await p.keyboard.press('Escape');
  await p.waitForTimeout(400);
  await ck(p, !(await p.locator('[data-testid=compare-ui]').count()), `${tag}: Compare did not close`);
}
async function finish(p, ctx, ck, tag, phone) {
  await p.click('[data-testid=top-share]');
  if (!await ck(p, await p.waitForSelector('[data-testid=takehome] .qr svg', { timeout: 15000 }).then(() => true, () => false), `${tag}: Finish has no QR code`)) return;
  await p.waitForTimeout(400);
  const link = (await p.textContent('[data-testid=design-link]').catch(() => '')).trim();
  await ck(p, /^https?:\/\/.+/.test(link), `${tag}: no design link "${link}"`);
  try {
    const [wa] = await Promise.all([ctx.waitForEvent('page', { timeout: 10000 }), p.click('[data-testid=share]')]);
    await wa.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
    const u = new URL(wa.url()), ph = u.searchParams.get('phone') ?? u.pathname.replace(/\D/g, ''), text = u.searchParams.get('text') ?? '';
    await ck(p, ph === '91' + phone && text.includes(link), `${tag}: WhatsApp ${wa.url().slice(0, 140)}`);
    await wa.close();
  } catch (e) { await ck(p, false, `${tag}: WhatsApp popup ${e.message.split('\n')[0]}`); }
  await p.click('[data-testid=copy-link]'); await p.waitForTimeout(300);
  await ck(p, (await p.evaluate(() => navigator.clipboard.readText()).catch(() => '')) === link, `${tag}: clipboard is not the link`);
  try {
    const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 25000 }), p.click('[data-testid=save-image]')]);
    const f = await dl.path(), head = readFileSync(f).subarray(0, 4).toString('hex');
    await ck(p, statSync(f).size > 30000 && /^(89504e47|ffd8ff)/.test(head), `${tag}: saved image ${dl.suggestedFilename()} ${statSync(f).size} bytes`);
  } catch (e) { await ck(p, false, `${tag}: Save image ${e.message.split('\n')[0]}`); }
  notes.push(`${tag}: finish ok (${link.replace(BASE, '').slice(0, 60)})`);
}
async function backTo(p, id) {
  for (let k = 0; k < 6 && !(await visible(p, `[data-testid=${id}]`)); k++) {
    await p.locator('[data-testid=back]').first().click().catch(() => {}); await p.waitForTimeout(450);
    if (await visible(p, '[data-testid=leave-generate]')) { await p.click('[data-testid=leave-generate]'); await p.waitForTimeout(600); }
  }
}

for (const size of sizes) {
  if (!SIZES[size]) { problems.push(`unknown size ${size}`); continue; }
  const [w, h, touch] = SIZES[size];
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch && w < 900, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(BASE).origin });
  const p = await ctx.newPage(); const ck = checker(problems, `${H}-${size}`), tag = size;
  watch(p, BASE, problems, size, notes); p.on('dialog', (d) => d.accept());
  const stored = [];
  p.on('response', async (r) => { if (new URL(r.url()).pathname === '/api/lead' && r.request().method() === 'POST') stored.push(await r.json().then((j) => j.stored, () => null)); });
  const lead = async (who, script) => { await p.waitForTimeout(1500); const id = await leadId(p); await ck(p, !!id, `${tag}: no lead id after details`); if (id) record(BASE, { id, ...who, size, script, stored: stored.at(-1) ?? null }); return id; };
  try {
    // ---- demo
    const who = identity(size);
    await p.goto(BASE + '/'); await details(p, who); await lead(who, 'e2e demo');
    await p.click('[data-testid=how-demo]'); await p.waitForSelector('[data-testid=welcome-room-living-01]'); await p.waitForTimeout(600);
    const rooms = ['living-01', 'kitchen-01', 'bedroom-01', 'bathroom-01'];
    for (const room of rooms) {
      const t = `${tag} ${room}`;
      await p.click(`[data-testid=welcome-room-${room}]`); await p.waitForSelector('[data-testid=open-room]'); await p.click('[data-testid=open-room]');
      await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(1500);
      const cats = await p.$$eval('.catbar [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
      await ck(p, cats.length >= 3, `${t}: only ${cats.length} category buttons`);
      for (const cat of cats) {
        const c = `${t} › ${cat}`;
        await p.locator(`[data-testid=cat-${cat}]`).first().click(); await p.waitForTimeout(1200);
        if (!(await p.locator('.editor').count())) { const toast = (await p.locator('.toast').allTextContents()).join(' | '); await ck(p, /to change/i.test(toast), `${c}: button opened nothing and said nothing`); continue; }
        if (await p.getAttribute('.editor', 'data-state') === 'chooser') {
          const blank = await p.$$eval('.editor [data-testid^=choose-] img', (e) => e.filter((i) => !i.complete || !i.naturalWidth).length);
          await ck(p, blank === 0 && await p.locator('.editor [data-testid^=choose-]').count() > 0, `${c}: picker empty or ${blank} blank pictures`);
          await p.locator('.editor [data-testid^=choose-]').first().click(); await p.waitForTimeout(800);
        }
        if (!await ck(p, await p.waitForSelector('.editor[data-state=object] .grid .tile', { timeout: 8000 }).then(() => true, () => false), `${c}: no editor tiles`)) { await p.click('[data-testid=panel-close]').catch(() => {}); continue; }
        await p.waitForTimeout(900);
        const bad = await tilesWithoutPicture(p, '.editor .grid .tile');
        await ck(p, bad === 0, `${c}: ${bad} tile(s) without a loaded picture`);
        await ck(p, await pickAndSave(p), `${c}: editor did not save and close`);
      }
      await generate(p, ck, t);
      await compare(p, ck, t);
      await finish(p, ctx, ck, t, who.phone);
      await p.click('[data-testid=finish-close]').catch(() => {}); await p.waitForTimeout(400);
      if (room !== rooms.at(-1)) await backTo(p, 'welcome-room-living-01');
    }
    // ---- New visitor clears
    await p.click('[data-testid=top-share]'); await p.waitForSelector('[data-testid=tool-new]'); await p.click('[data-testid=tool-new]');
    await ck(p, await p.waitForSelector('[data-testid=details-form]', { timeout: 10000 }).then(() => true, () => false), `${tag}: New visitor did not open the details form`);
    const left = await p.evaluate(() => { const x = window.__agneya.store.getState(); return { lead: !!x.lead, choices: Object.values(x.choices).reduce((a, c) => a + Object.keys(c).length, 0), name: document.querySelector('[data-testid=lead-name]')?.value ?? '' }; });
    await ck(p, !left.lead && left.choices === 0 && !left.name, `${tag}: the last visitor is still there ${JSON.stringify(left)}`);
    // ---- upload
    const who2 = identity(`${size} upload`);
    await details(p, who2); await lead(who2, 'e2e upload');
    await p.waitForSelector('[data-testid=custom-card]');
    await p.setInputFiles('[data-testid=file-photo]', PHOTO);
    await p.waitForSelector('[data-testid=names-continue]', { timeout: 20000 }); await p.click('[data-testid=names-continue]');
    await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(1200);
    await p.click('[data-testid=cat-floor]'); await p.waitForTimeout(600);
    let drew = false;
    if (await visible(p, '[data-testid=mark-one]')) {
      await p.click('[data-testid=mark-one]'); await p.waitForTimeout(400);
      if (await visible(p, '[data-testid=tool-outline]')) await p.click('[data-testid=tool-outline]');
      const r = await p.$eval('.frame', (f) => { const x = f.getBoundingClientRect(); return { x: x.x, y: x.y, w: x.width, h: x.height }; });
      for (const [fx, fy] of [[0.25, 0.78], [0.75, 0.78], [0.8, 0.95], [0.2, 0.95]]) { await p.mouse.click(r.x + fx * r.w, r.y + fy * r.h); await p.waitForTimeout(100); }
      if (await p.locator('[data-testid=draw-done]').isEnabled().catch(() => false)) { await p.click('[data-testid=draw-done]'); drew = await p.waitForSelector('.editor .grid .tile', { timeout: 8000 }).then(() => true, () => false); }
      if (!drew) { notes.push(`${tag}: drawing did not open an editor, using Change all`); await p.keyboard.press('Escape'); await p.click('[data-testid=cat-floor]'); await p.waitForTimeout(600); }
    }
    if (!drew) { await p.click('[data-testid=mark-all]'); await p.waitForSelector('.editor .grid .tile', { timeout: 8000 }).catch(() => {}); }
    await p.waitForTimeout(600);
    await ck(p, await pickAndSave(p), `${tag} upload: editor did not save and close`);
    await generate(p, ck, `${tag} upload`);
    await p.screenshot({ path: `${OUT}${H}-${size}-room.png` });
    await finish(p, ctx, ck, `${tag} upload`, who2.phone);
    notes.push(`${tag}: upload via ${drew ? 'Mark just one part (drawn)' : 'Change all'}; lead POSTs: ${stored.length}, stored: ${[...new Set(stored)].join('/')}`);
  } catch (e) { await ck(p, false, `${tag}: stopped: ${e.message.split('\n')[0]}`); }
  await ctx.close();
}
await b.close();
report(`e2e ${H}`, problems, notes);
