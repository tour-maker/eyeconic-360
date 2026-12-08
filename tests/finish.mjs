// Finish this visit, on every screen size, for a demo room and an own photo: QR code, the design link opens the same
// design, WhatsApp to the visitor's number with the link, Copy link (clipboard), Save image (a real picture file),
// Start a new visitor (everything of the last visitor is gone).   node tests/finish.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
import { statSync, readFileSync } from 'node:fs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP finish: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173';
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const VPS = [['390x844', 390, 844, true], ['844x390', 844, 390, true], ['768x1024', 768, 1024, true], ['1024x768', 1024, 768, true], ['1440x900', 1440, 900, false]];
const b = await chromium.launch();

async function finish(p, ctx, tag) {
  const s = (ms) => p.waitForTimeout(ms);
  await p.click('[data-testid=top-share]'); await p.waitForSelector('[data-testid=takehome] .qr svg'); await s(400);
  const link = (await p.textContent('[data-testid=design-link]')).trim();
  check(/^https?:\/\/.+/.test(link), `${tag}: no design link "${link}"`);
  // WhatsApp: to the visitor's number, with the link
  const [wa] = await Promise.all([p.waitForEvent('popup'), p.click('[data-testid=share]')]);
  // wa.me forwards to api.whatsapp.com/send?phone=…&text=… : either way the number and the link must be there
  const u = new URL(wa.url()), phone = u.searchParams.get('phone') ?? u.pathname.replace(/\D/g, ''), text = u.searchParams.get('text') ?? '';
  check(phone === '919876543210' && text.includes(link), `${tag}: WhatsApp ${wa.url().slice(0, 120)}`);
  await wa.close();
  // Copy link
  await p.click('[data-testid=copy-link]'); await s(300);
  check((await p.evaluate(() => navigator.clipboard.readText())) === link, `${tag}: clipboard is not the link`);
  check((await p.textContent('[data-testid=copy-link]')).includes('Copied'), `${tag}: no "Copied" feedback`);
  // Save image: a real picture
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.click('[data-testid=save-image]')]);
  const file = await dl.path(), head = readFileSync(file).subarray(0, 4).toString('hex');
  check(statSync(file).size > 30000 && /^(89504e47|ffd8ff)/.test(head) && /\.(png|jpe?g)$/i.test(dl.suggestedFilename()), `${tag}: saved image ${dl.suggestedFilename()} ${statSync(file).size} bytes`);
  // the link opens the same design for the client; an own photo is never in the link (privacy): it opens the studio, as the sheet says
  const own = tag.includes('own');
  if (own) check((await p.textContent('[data-testid=takehome]')).includes('Your photo is not part of the link'), `${tag}: no note that the photo is not in the link`);
  const q = await ctx.newPage(); q.on('pageerror', (e) => problems.push(`${tag} link: ${e.message}`)); await q.goto(link); await q.waitForTimeout(2500);
  if (!own) check(!(await q.locator('[data-testid=details-form]').count()) && await q.locator('[data-testid=composite], canvas, img').count() > 0, `${tag}: the client link does not show the design`);
  await q.close();
  notes.push(`${tag}: link, WhatsApp, copy, ${dl.suggestedFilename()} (${Math.round(statSync(file).size / 1024)} KB)`);
  return link;
}

for (const [n, w, h, touch] of VPS) {
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch && w < 900, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  await stubLeads(ctx); const p = await ctx.newPage(); const s = (ms) => p.waitForTimeout(ms);
  p.on('pageerror', (e) => problems.push(`${n}: ${e.message}`)); p.on('dialog', (d) => d.accept());
  // demo room with one generated change
  await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]'); await p.click('[data-testid=welcome-room-living-01]'); await p.click('[data-testid=open-room]');
  await p.waitForSelector('[data-testid=composite]'); await s(900);
  await p.evaluate(() => window.__agneya.store.getState().select('wall-1')); await p.waitForSelector('.editor .grid .tile');
  await p.locator('.editor .grid .tile:not(.on)').first().click(); await s(500);
  if (await p.locator('.editor').count()) await p.click('[data-testid=panel-close]');
  await p.waitForSelector('[data-testid=generate]'); await p.click('[data-testid=generate]'); await p.waitForSelector('[data-testid=generate]', { state: 'detached', timeout: 15000 }); await s(400);
  await finish(p, ctx, `${n} demo`);
  // Start a new visitor: back to the details form, nothing of the last visitor left
  await p.click('[data-testid=tool-new]'); await p.waitForSelector('[data-testid=details-form]', { timeout: 10000 }).catch(() => problems.push(`${n}: New visitor did not open the details form`));
  const left = await p.evaluate(() => { const x = window.__agneya.store.getState(); return { lead: !!x.lead, choices: Object.values(x.choices).reduce((a, c) => a + Object.keys(c).length, 0), versions: Object.values(x.versions ?? {}).reduce((a, v) => a + v.length, 0), name: document.querySelector('[data-testid=lead-name]')?.value ?? '' }; });
  check(!left.lead && left.choices === 0 && left.versions <= 0 && !left.name, `${n}: the last visitor is still there ${JSON.stringify(left)}`);
  // own photo
  await details(p); await p.waitForSelector('[data-testid=custom-card]');
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg'); await p.click('[data-testid=names-continue]'); await p.waitForSelector('[data-testid=composite]'); await s(900);
  await p.click('[data-testid=cat-wall]'); await p.click('[data-testid=mark-all]'); await p.waitForSelector('.editor .grid .tile'); await s(400);
  for (let i = 0; i < 5 && await p.locator('.editor[data-state=object]').count(); i++) { await p.locator('.editor .grid .tile:not([data-testid^=option-])').first().click(); await s(600); }
  await p.waitForSelector('[data-testid=generate]'); await p.click('[data-testid=generate]'); await p.waitForSelector('[data-testid=generate]', { state: 'detached', timeout: 15000 }); await s(400);
  await finish(p, ctx, `${n} own photo`);
  await ctx.close();
}
await b.close();
for (const m of notes) console.log('·', m);
if (problems.length) { console.log(`\n${problems.length} problems:`); for (const m of problems) console.log('✗', m); process.exitCode = 1; } else console.log('\nfinish: all passed');
