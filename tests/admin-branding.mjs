// Showroom logo with workspaces OFF (as on the live site): admin (password) -> Staff tab -> "Showroom logo" -> Upload logo
// (a real file through the browser) -> stored with the catalogue pictures + dataset.branding (dataset.json here, the
// settings row 'branding' with a database) -> the studio's own Save image draws it in the lower-right corner, with no mocked
// logo. A catalogue save afterwards keeps it. Remove clears it. The catalogue files are put back as they were at the end.
//   ADMIN_PASSWORD=super-test-pass-1 PORT=4415 node dist-server/server.mjs (in web/), then node tests/admin-branding.mjs 4415
import { readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const ROOT = new URL('../', import.meta.url).pathname;
const sharp = createRequire(ROOT + 'web/package.json')('sharp');
const arg = process.argv[2] ?? '4415';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const PW = process.env.ADMIN_PASSWORD ?? 'super-test-pass-1';
const OUT = `${homedir()}/Downloads/test-photos/download-check`; mkdirSync(OUT, { recursive: true });
const FILES = ['studio/catalogue/dataset.json', 'web/public/studio/catalogue/dataset.json'].map((f) => ROOT + f);
const backup = FILES.map((f) => readFileSync(f));
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const logoFile = `${ROOT}tests/.tmp-logo.png`;
writeFileSync(logoFile, await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="360" height="120"><rect x="6" y="18" width="84" height="84" rx="16" fill="#C8102E"/><text x="104" y="80" font-family="Arial" font-weight="700" font-size="54" fill="#1A1A2E">Tilez</text></svg>')).png().toBuffer());
const b = await chromium.launch();
try {
  check((await fetch(`${BASE}/api/showroom/agneya`)).status === 404, 'workspaces are on here (this test is for workspaces off)');
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`admin page error: ${e.message}`));
  await p.goto(BASE + '/admin/');
  await p.click('[data-testid=use-password]'); await p.fill('[data-testid=password]', PW); await p.click('[data-testid=login]');
  await p.waitForSelector('[data-testid=admin-top]');
  await p.click('[data-testid=tab-staff]');
  await p.waitForSelector('[data-testid=branding-card]');
  check(await p.locator('[data-testid=branding-none]').count(), 'the card shows a logo before any upload');
  await p.setInputFiles('[data-testid=branding-upload]', logoFile);
  const img = await p.waitForSelector('[data-testid=branding-logo]', { timeout: 15000 }).catch(() => null);
  check(img, 'no logo shown in the card after the upload');
  await p.screenshot({ path: `${OUT}/admin-branding.png` });
  const url = img ? await img.getAttribute('src') : '';
  check(/^\/studio\/catalogue\/previews\/brand\/logo-site-[a-z0-9]+\.webp/.test(url), `logo stored at ${url}`);
  check((await (await fetch(BASE + url)).status) === 200, 'the stored logo is not served');
  const ds = JSON.parse(readFileSync(FILES[1], 'utf8'));
  check(ds.branding?.logoUrl === url, `dataset.json branding ${JSON.stringify(ds.branding)}`);
  // a catalogue save (Dataset tab, the whole dataset without branding) keeps the logo
  const saved = await p.evaluate(async () => { const d = await (await fetch('/api/admin/dataset')).json(); delete d.branding; const r = await fetch('/api/admin/dataset', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataset: d }) }); return r.status; });
  check(saved === 200 && JSON.parse(readFileSync(FILES[1], 'utf8')).branding?.logoUrl === url, `a catalogue save dropped the logo (${saved})`);
  // the studio (no mocks of the logo): Save image draws it
  const sc = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await stubLeads(sc);
  await sc.route(/\/api\/generate(\/|\?|$)/, (r) => new URL(r.request().url()).pathname.endsWith('/providers') ? r.fulfill({ json: { providers: [], ready: false, on: false } }) : r.fulfill({ json: { generations: [] } }));
  const s = await sc.newPage(); s.on('pageerror', (e) => problems.push(`studio page error: ${e.message}`));
  await s.goto(BASE + '/'); await details(s, { name: 'Riya Shah' });
  await s.setInputFiles('[data-testid=file-photo]', ROOT + 'tests/fixtures/phone-photo.jpg');
  await s.waitForSelector('[data-testid=names-continue]'); await s.click('[data-testid=name-0-bedroom]'); await s.click('[data-testid=names-continue]');
  await s.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await s.waitForTimeout(600);
  await s.locator('[data-testid=finish-share]:visible, [data-testid=finish-share-bar]:visible, [data-testid=top-share]:visible, [data-testid=finish-top]:visible').first().click();
  const btn = await s.waitForSelector('[data-testid=save-image]', { timeout: 6000 });
  const [dl] = await Promise.all([s.waitForEvent('download', { timeout: 30000 }), btn.click()]);
  await dl.saveAs(`${OUT}/admin-branding-studio.jpg`);
  const info = await s.evaluate(() => window.__lastDesignImage);
  check(info?.ownerLogo && info.ownerLogoUrl === url, `the studio image did not draw the admin's logo (${JSON.stringify(info && { logo: info.logo, url: info.ownerLogoUrl })})`);
  check(info?.title === 'Riya’s Bedroom', `title "${info?.title}"`);
  await sc.close();
  // Remove
  await p.click('[data-testid=branding-remove]');
  check(await p.waitForSelector('[data-testid=branding-none]', { timeout: 8000 }).catch(() => null), 'Remove did not clear the logo');
  check(!JSON.parse(readFileSync(FILES[1], 'utf8')).branding, 'dataset.json still has branding after Remove');
  await ctx.close();
} catch (e) { problems.push('crashed: ' + (e?.stack ?? e)); }
finally {
  await b.close();
  FILES.forEach((f, i) => writeFileSync(f, backup[i]));
  for (const d of ['studio/catalogue/previews/brand', 'web/public/studio/catalogue/previews/brand']) rmSync(ROOT + d, { recursive: true, force: true });
  rmSync(logoFile, { force: true });
}
if (problems.length) { console.log('FAIL admin-branding:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('admin-branding: all passed (Staff tab Showroom logo upload with workspaces off -> dataset.branding -> drawn on the studio\'s saved image; kept by a catalogue save; Remove clears it)');
