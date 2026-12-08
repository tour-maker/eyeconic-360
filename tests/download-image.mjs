// "Save image" (Finish -> Save image, Studio downloadDesign + designImage.ts): the saved JPEG is the photo at its own
// shape plus a compact product bar (name + code per line, the 360Eye logo in the lower corner when there is no showroom
// logo). No empty black band above or below the photo: height = photo height + bar. 390x844 and 1440x900. No AI call.
//   node tests/download-image.mjs [port|baseUrl]        SHOTS=<dir> keeps the saved images
import { mkdirSync, copyFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const ROOT = new URL('../', import.meta.url).pathname;
const sharp = createRequire(ROOT + 'web/package.json')('sharp');
const arg = process.argv[2] ?? '4322';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const FIX = ROOT + 'tests/fixtures/';
const SHOTS = process.env.SHOTS; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const b = await chromium.launch();
for (const [W, H] of [[390, 844], [1440, 900]]) {
  const tag = `${W}x${H}`, touch = W < 900;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch, acceptDownloads: true });
  await stubLeads(ctx);
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => new URL(r.request().url()).pathname.endsWith('/providers') ? r.fulfill({ json: { providers: [], ready: false, on: false } }) : r.fulfill({ json: { generations: [] } }));
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=name-0-bedroom]'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 });
  // two products on two drawn parts (the wall and the floor), with real catalogue items
  const want = await p.evaluate(() => {
    const st = window.__agneya.store, s = st.getState(), rid = s.roomId, data = s.data;
    const typeOfCat = (cat) => [...data.types.values()].find((t) => data.categoryOfType.get(t.id) === cat && t.variants.length) ?? [...data.types.values()].find((t) => t.variants.length);
    const pick = (cat) => { const t = typeOfCat(cat), v = t.variants[0], col = v.palette?.[0]?.id; return { type: t.id, variant: v.id, ...(col ? { colour: col } : {}) }; };
    const drawn = [{ id: 'area-wall', label: 'Wall', cat: 'wall', whole: true }, { id: 'area-floor', label: 'Floor', cat: 'floor', whole: true }];
    const choices = { 'area-wall': pick('wall'), 'area-floor': pick('floor') };
    st.setState((x) => ({ drawn: { ...x.drawn, [rid]: drawn }, choices: { ...x.choices, [rid]: choices } }));
    st.getState().saveVersion('Version 1');
    return { variants: Object.values(choices).map((c) => data.types.get(c.type).variants.find((v) => v.id === c.variant).name) };
  });
  await p.waitForTimeout(500);
  await p.locator('[data-testid=finish-share]:visible, [data-testid=finish-share-bar]:visible, [data-testid=top-share]:visible, [data-testid=tool-save]:visible').first().click();
  const saveBtn = await p.waitForSelector('[data-testid=save-image]', { timeout: 5000 }).catch(() => null);
  if (!check(saveBtn, `${tag}: no Save image button in Finish`)) { await ctx.close(); continue; }
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), saveBtn.click()]);
  const file = await dl.path();
  const meta = await sharp(file).metadata();
  const info = await p.evaluate(() => window.__agneya.lastDesignImage);
  if (SHOTS) copyFileSync(file, `${SHOTS}/download-${tag}.jpg`);
  check(info, `${tag}: no design image info (designImage.ts not used)`);
  if (info) {
    check(meta.width === info.width && meta.height === info.height, `${tag}: file ${meta.width}x${meta.height} vs drawn ${info.width}x${info.height}`);
    check(meta.height === info.photoH + info.barH, `${tag}: height ${meta.height} is not photo ${info.photoH} + bar ${info.barH}`);
    check(info.barH > 0 && info.barH <= info.photoH * 0.45, `${tag}: bar ${info.barH}px for a ${info.photoH}px photo (not compact)`);
    // the photo at its own shape: the fixture photo's aspect (no letterbox band)
    const src = await sharp(FIX + 'phone-photo.jpg').metadata();
    const srcAr = (src.orientation >= 5 ? src.height / src.width : src.width / src.height), outAr = info.photoW / info.photoH;
    check(Math.abs(srcAr - outAr) < 0.02, `${tag}: photo aspect ${outAr.toFixed(3)} differs from the uploaded photo ${srcAr.toFixed(3)} (a band or a stretch)`);
    check(info.lines.length === 2, `${tag}: ${info.lines.length} product lines (2 expected): ${JSON.stringify(info.lines)}`);
    for (const v of want.variants) check(info.lines.some((l) => l.name.includes(v)), `${tag}: product "${v}" not in the bar ${JSON.stringify(info.lines)}`);
    check(info.lines.every((l) => l.code && l.code.length >= 2), `${tag}: a line has no code ${JSON.stringify(info.lines)}`);
    check(info.logo === '360eye', `${tag}: logo ${info.logo} (360Eye expected without a showroom)`);
    // the top rows of the picture are photo, not an empty black band; the bar is dark
    const { data, info: raw } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
    const rowMean = (y) => { let s = 0; for (let x = 0; x < raw.width; x++) { const i = (y * raw.width + x) * raw.channels; s += data[i] + data[i + 1] + data[i + 2]; } return s / raw.width / 3; };
    check(rowMean(2) > 20 && rowMean(info.photoH - 3) > 20, `${tag}: black band at the top/bottom of the photo (rows ${rowMean(2).toFixed(0)}, ${rowMean(info.photoH - 3).toFixed(0)})`);
    check(rowMean(meta.height - 2) < 40, `${tag}: the bar is not dark`);
  }
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('FAIL download-image:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('download-image: all passed (photo at its own shape + product bar with name and code per line + logo; 390x844 and 1440x900)');
