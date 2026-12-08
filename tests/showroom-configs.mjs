// Showroom configs UI + catalogue export (FEATURE_SHOWROOMS=1), against a throwaway PGlite. Starts both servers itself:
//   cd web && npm run build && npm run build:server
//   node tests/showroom-configs.mjs http://localhost:4313        (ports 4313 + PGlite 5449 must be free)
// A showroom admin, in "My showroom": Copy config (from master), Rename, Set active (confirm), Delete (the active one is
// refused with a message; cancel keeps it; confirm deletes), Save config (an existing name asks to overwrite).
// Scope: an admin can't delete another showroom's config. Export: the catalogue PDF (16:9, showroom + category names,
// prices only when "Include prices" is ticked; text read with pdfjs) and the board ZIP (one PNG per category).
// Two pages are kept as previews in test-output/.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { getDocument } from '../web/node_modules/pdfjs-dist/legacy/build/pdf.mjs';

const BASE = process.argv[2] ?? 'http://localhost:4313';
const PORT = new URL(BASE).port || '80', PGPORT = '5449';
const ROOT = new URL('../', import.meta.url).pathname, OUT = ROOT + 'test-output/';
mkdirSync(OUT, { recursive: true });
const PW = 'super-test-password-2';
const problems = []; const check = (ok, m) => { if (!ok) problems.push(m); };
const kids = [];
const start = (args, env, ready) => new Promise((ok, fail) => {
  const k = spawn(process.execPath, args, { cwd: ROOT + 'web', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  kids.push(k);
  let log = '';
  const t = setTimeout(() => fail(new Error(`not ready: ${args[0]}\n${log}`)), 30000);
  k.stdout.on('data', (b) => { log += b; if (ready.test(log)) { clearTimeout(t); ok(k); } });
  k.stderr.on('data', (b) => { log += b; if (process.env.VERBOSE) process.stderr.write(b); });
  k.on('exit', (c) => { clearTimeout(t); fail(new Error(`${args[0]} exited ${c}\n${log}`)); });
});
const stop = () => kids.forEach((k) => k.kill('SIGTERM'));
process.on('exit', stop);

async function pdfText(buf) {
  const doc = await getDocument({ data: new Uint8Array(buf), useSystemFonts: false, isEvalSupported: false, standardFontDataUrl: new URL('../web/node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const pg = await doc.getPage(i);
    pages.push({ view: pg.view, text: (await pg.getTextContent()).items.map((x) => x.str).join(' ') });
  }
  return pages;
}
/** names in a ZIP's central directory */
function zipNames(b) {
  const names = [];
  for (let i = 0; i + 46 <= b.length; i++) if (b.readUInt32LE(i) === 0x02014b50) { const n = b.readUInt16LE(i + 28); names.push(b.subarray(i + 46, i + 46 + n).toString()); i += 45 + n; }
  return names;
}
/** the n-th page's JPEG (each page is one full-page image) */
function pageJpeg(buf, n) {
  let at = 0;
  for (let k = 0; k <= n; k++) { at = buf.indexOf('/Subtype /Image', at + 1); if (at < 0) return null; }
  const s = buf.indexOf('stream\n', at) + 7, e = buf.indexOf('\nendstream', s);
  return buf.subarray(s, e);
}

let page;
try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, FEATURE_SHOWROOMS: '1', ADMIN_PASSWORD: PW, DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres` }, /studio on http/);
  const call = (path, { body, cookie } = {}) => fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sup = (await call('/api/admin/login', { body: { password: PW } })).headers.getSetCookie()[0].split(';')[0];
  const surat = await (await call('/api/admin/showroom-create', { cookie: sup, body: { id: 'test-surat', name: 'Test Surat Studio' } })).json();
  const delhi = await (await call('/api/admin/showroom-create', { cookie: sup, body: { id: 'delhi', name: 'Delhi Studio' } })).json();
  await call('/api/admin/user-create', { cookie: sup, body: { email: 'surat@test.local', password: 'surat-password-1', showroomId: 'test-surat' } });
  const adm = (await call('/api/admin/login', { body: { email: 'surat@test.local', password: 'surat-password-1' } })).headers.getSetCookie()[0].split(';')[0];

  // a price in the active config (shown only with "Include prices")
  const d = await (await call('/api/admin/dataset', { cookie: adm })).json();
  d.categories.find((c) => c.id === 'floor').types.find((t) => t.id === 'vitrified-tile').variants[0].fields.price = 4321;
  check((await fetch(BASE + `/api/admin/dataset?config=${surat.config.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: adm }, body: JSON.stringify({ dataset: d }) })).ok, 'admin save');

  // scope + server rules
  check((await call('/api/admin/config-delete', { cookie: adm, body: { configId: delhi.config.id } })).status === 403, "admin deleted another showroom's config");
  check((await call('/api/admin/config-delete', { cookie: adm, body: { configId: surat.config.id } })).status === 409, 'active config deleted');
  check((await call('/api/admin/config-save', { cookie: adm, body: { showroomId: 'delhi', name: 'x', dataset: d } })).status === 403, 'admin saved into another showroom');

  // ----- UI -----
  const b = await chromium.launch();
  page = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, acceptDownloads: true })).newPage();
  const p = page;
  p.on('pageerror', (e) => problems.push('ui: ' + e.message));
  await p.goto(BASE + '/admin?view=canvas'); await p.waitForSelector('[data-testid=email]');
  await p.fill('[data-testid=email]', 'surat@test.local'); await (await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), p).fill('[data-testid=password]', 'surat-password-1'); await p.click('[data-testid=login]');
  await p.waitForSelector('[data-testid=node-variant]', { timeout: 20000 });
  await p.click('[data-testid=tab-showrooms]'); await p.waitForSelector('[data-testid=showroom-card]');
  const row = (name) => p.locator(`[data-testid=config-row][data-name="${name}"]`);
  const dialog = async (fill, ok = true) => {
    await p.waitForSelector('[data-testid=dialog]');
    const title = await p.textContent('[data-testid=dialog-title]'), text = (await p.locator('[data-testid=dialog-text]').count()) ? (await p.textContent('[data-testid=dialog-text]')) ?? '' : '';
    if (fill?.select) await p.selectOption('[data-testid=dialog-select]', { label: fill.select });
    if (fill?.name != null) await p.fill('[data-testid=dialog-input]', fill.name);
    await p.click(ok ? '[data-testid=dialog-ok]' : '[data-testid=dialog-cancel]');
    await p.waitForSelector('[data-testid=dialog]', { state: 'detached' });
    return { title, text };
  };
  check((await row('Catalogue').locator('[data-testid=config-saved]').textContent())?.startsWith('Last saved'), 'last saved missing');
  // copy from master, rename, set active
  await p.click('[data-testid=config-copy]'); await dialog({ select: 'Master catalogue', name: 'Copy A' });
  await row('Copy A').waitFor();
  await row('Copy A').locator('[data-testid=config-rename]').click(); await dialog({ name: 'Copy B' });
  await row('Copy B').waitFor();
  await row('Copy B').locator('[data-testid=config-activate]').click(); const act = await dialog();
  check(/active/i.test(act.title), 'set-active confirm');
  await row('Copy B').locator('[data-testid=config-active]').waitFor();
  // delete: the active one is refused; cancel keeps; confirm deletes
  await row('Copy B').locator('[data-testid=config-delete]').click(); const refused = await dialog();
  check(/can't be deleted/.test(refused.text), `active delete message: ${refused.text}`);
  check(await row('Copy B').count() === 1, 'active config gone');
  await row('Catalogue').locator('[data-testid=config-delete]').click(); await dialog(null, false);
  check(await row('Catalogue').count() === 1, 'cancel deleted');
  // copy the (priced) Catalogue before deleting it, for the export
  await p.click('[data-testid=config-copy]'); await dialog({ select: 'Catalogue', name: 'Priced' });
  await row('Priced').waitFor();
  await row('Catalogue').locator('[data-testid=config-delete]').click(); await dialog();
  await row('Catalogue').waitFor({ state: 'detached' });
  // save config: a taken name asks to overwrite
  await p.click('[data-testid=config-save]'); await p.waitForSelector('[data-testid=dialog]');
  await p.fill('[data-testid=dialog-input]', 'Copy B'); await p.click('[data-testid=dialog-ok]');
  const ow = await dialog();
  check(/Overwrite/.test(ow.title), `overwrite confirm: ${ow.title}`);
  await p.waitForSelector('.admin-toast.ok >> text=overwritten');
  await p.click('[data-testid=config-save]'); await dialog({ name: 'Fresh' });
  await row('Fresh').waitFor();
  const names = (await (await call('/api/admin/showrooms', { cookie: adm })).json()).configs.map((c) => c.name).sort().join();
  check(names === 'Copy B,Fresh,Priced', `configs after UI: ${names}`);
  await p.screenshot({ path: OUT + 'showroom-configs.png' });

  // ----- export -----
  await p.selectOption('[data-testid=export-config]', { label: 'Priced' });
  const download = async (btn) => { const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 120000 }), p.click(btn)]); return { name: dl.suggestedFilename(), buf: readFileSync(await dl.path()) }; };
  const plain = await download('[data-testid=export-pdf]');
  check(plain.name === 'test-surat-studio-catalogue.pdf', `pdf name ${plain.name}`);
  const pp = await pdfText(plain.buf);
  const all = pp.map((x) => x.text).join(' ');
  check(pp.length > 10, `pdf pages ${pp.length}`);
  check(pp.every((x) => x.view[2] === 960 && x.view[3] === 540), 'pdf not 16:9 landscape');
  check(/TEST SURAT STUDIO/.test(pp[0].text), 'cover without showroom name');
  for (const c of ['Floor', 'Wall', 'Furniture', 'Kitchen', 'Decor']) check(all.includes(c), `category ${c} missing`);
  check(!all.includes('4,321') && !/\bPrice:/.test(all), 'prices shown without the tick');
  check(!/Agneya/i.test(all), 'Agneya in the export');
  await p.check('[data-testid=export-prices]');
  const priced = await download('[data-testid=export-pdf]');
  const pt = (await pdfText(priced.buf)).map((x) => x.text).join(' ');
  check(pt.includes('Rs 4,321'), 'price missing with the tick');
  const zip = await download('[data-testid=export-zip]');
  check(zip.name === 'test-surat-studio-catalogue-boards.zip', `zip name ${zip.name}`);
  const zn = zipNames(zip.buf);
  check(zn.length === d.categories.length && zn.every((n) => n.endsWith('.png')), `zip files ${zn}`);
  check(zip.buf.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47])) > 0, 'no PNG in the zip');
  // previews: the first board (PNG from the zip) and a type page of the priced PDF
  const first = zip.buf.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47])), end = zip.buf.indexOf(Buffer.from('IEND'), first) + 8;
  writeFileSync(OUT + 'catalogue-board.png', zip.buf.subarray(first, end));
  const jp = pageJpeg(priced.buf, 3);
  if (jp) { writeFileSync(OUT + 'catalogue-type.jpg', jp); try { execFileSync('sips', ['-s', 'format', 'png', OUT + 'catalogue-type.jpg', '--out', OUT + 'catalogue-type.png'], { stdio: 'ignore' }); } catch { /* not macOS */ } }
  const cover = pageJpeg(priced.buf, 0);
  if (cover) { writeFileSync(OUT + 'catalogue-cover.jpg', cover); try { execFileSync('sips', ['-s', 'format', 'png', OUT + 'catalogue-cover.jpg', '--out', OUT + 'catalogue-cover.png'], { stdio: 'ignore' }); } catch { /* */ } }
  await b.close();
} catch (e) {
  problems.push(e.stack ?? String(e));
  await page?.screenshot({ path: OUT + 'showroom-configs-fail.png' }).catch(() => {});
} finally { stop(); }
console.log(problems.length ? `FAIL\n- ${problems.join('\n- ')}` : 'PASS showroom-configs');
process.exit(problems.length ? 1 : 0);
