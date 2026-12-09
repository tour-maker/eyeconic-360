// The downloaded design image, for real (Playwright download -> saveAs), on every path that can be on the room screen:
//   composite  quick preview of an uploaded photo (AI off)
//   ai         the version's AI picture (a 3:2 picture, other shape than the photo; /api/generate answered here)
//   compare    a version kept from Compare (its picture is only on the kept option: imageUrl, square)
//   uploaded   another uploaded photo (marble, 4:3) with 6 products (long names: wrap to 2 rows)
//   returning  a returning visitor's version opened from History (real server + PGlite + tiny S3, as history-returning)
// Each file is saved to ~/Downloads/test-photos/download-check/<path>.jpg and checked with sharp: size = picture + bar
// (the picture at its own aspect, no black band at its edges), a dark bar at the bottom, and (window.__lastDesignImage)
// every selected product as "Category: Product · Code" in max 2 rows, no "₹", 360Eye drawn, the owner's logo drawn
// (the admin's Showroom logo setting: dataset.branding in the dataset.json the studio loads; /api/showroom 404 = workspaces off) and visible in the lower-right corner.
//   cd web && npm run build && npm run build:server
//   ADMIN_PASSWORD=super-test-pass-1 PORT=4415 node dist-server/server.mjs &   then   node tests/download-check.mjs 4415
//   (the returning path starts its own server + PGlite + tiny S3 on free ports the system gives)
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, signedIn, details } from './flow-util.mjs';
const ROOT = new URL('../', import.meta.url).pathname;
const sharp = createRequire(ROOT + 'web/package.json')('sharp');
const arg = process.argv[2] ?? '4415';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const FIX = ROOT + 'tests/fixtures/';
const OUT = `${homedir()}/Downloads/test-photos/download-check`; mkdirSync(OUT, { recursive: true });
const ONLY = process.env.ONLY?.split(',');
const problems = [], seen = {};
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };

// test pictures: a busy gradient (no uniform rows), and the owner's logo (dark text on transparent: needs the white plate)
const picture = (w, h, hue) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},60%,55%)"/><stop offset="1" stop-color="hsl(${hue + 60},50%,35%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>${Array.from({ length: 40 }, (_, i) => `<circle cx="${(i * 97) % w}" cy="${(i * 61) % h}" r="${20 + (i % 7) * 9}" fill="hsl(${(hue + i * 23) % 360},55%,${40 + (i % 5) * 8}%)"/>`).join('')}</svg>`)).png().toBuffer();
const AI_PNG = await picture(1536, 1024, 20), CMP_PNG = await picture(1024, 1024, 200);
const LOGO_PNG = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="360" height="120"><rect x="6" y="18" width="84" height="84" rx="16" fill="#C8102E"/><text x="104" y="80" font-family="Arial" font-weight="700" font-size="54" fill="#1A1A2E">Tilez</text></svg>')).png().toBuffer();
const LOGO_URL = '/test-assets/owner-logo.png';

/** The admin's Showroom logo setting (dataset.branding, showrooms OFF): the real dataset.json the studio loads, with
 *  branding added, as the 'branding' admin action writes it. /api/showroom/* stays the server's own answer (404 when off). */
async function logoSetting(ctx) {
  await ctx.route(/\/studio\/catalogue\/dataset\.json(\?|$)/, async (r) => { const res = await r.fetch(); const d = await res.json(); d.branding = { logoUrl: LOGO_URL }; return r.fulfill({ response: res, json: d }); });
  await ctx.route(/\/api\/showroom\//, (r) => r.fulfill({ status: 404, json: { error: 'Not found.' } }));   // workspaces off, as on the live site
}
async function mocks(ctx, gens = []) {
  await logoSetting(ctx);
  await ctx.route(/\/test-assets\/(.+)$/, (r) => { const f = new URL(r.request().url()).pathname.split('/').pop(); return r.fulfill({ status: 200, contentType: 'image/png', body: f === 'owner-logo.png' ? LOGO_PNG : f.startsWith('cmp') ? CMP_PNG : AI_PNG }); });
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => new URL(r.request().url()).pathname.endsWith('/providers') ? r.fulfill({ json: { providers: [], ready: false, on: false } }) : r.fulfill({ json: { generations: gens } }));
}
const gen = (n, url) => ({ id: `g${n}`, roomId: 'test-room', version: n, status: 'done', provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: url, pastedBack: false, error: null, progress: { done: 1, total: 1, current: '' }, notes: [] });

/** n products on n drawn parts, each from another category (real catalogue items); returns what the bar must list. */
const addProducts = (p, n, label) => p.evaluate(([n, label]) => {
  const st = window.__agneya.store, s = st.getState(), rid = s.roomId, data = s.data;
  const cats = [...new Set([...data.types.values()].filter((t) => t.variants.length).map((t) => data.categoryOfType.get(t.id)).filter(Boolean))];
  const order = ['wall', 'floor', 'ceiling', ...cats.filter((c) => !['wall', 'floor', 'ceiling'].includes(c))].filter((c) => cats.includes(c)).slice(0, n);
  const drawn = [], choices = {};
  order.forEach((cat, i) => {
    const t = [...data.types.values()].find((x) => data.categoryOfType.get(x.id) === cat && x.variants.length);
    const v = t.variants[t.variants.length - 1], col = v.palette?.[0]?.id;
    const id = `area-${cat}-${i}`;
    drawn.push({ id, label: i < 3 ? cat[0].toUpperCase() + cat.slice(1) : `${cat[0].toUpperCase() + cat.slice(1)} by the big window on the left side`, cat, whole: true });
    choices[id] = { type: t.id, variant: v.id, ...(col ? { colour: col } : {}) };
  });
  st.setState((x) => ({ drawn: { ...x.drawn, [rid]: drawn }, choices: { ...x.choices, [rid]: choices } }));
  st.getState().saveVersion(label);
  return { rid, n: order.length, variants: Object.values(choices).map((c) => data.types.get(c.type).variants.find((v) => v.id === c.variant).name) };
}, [n, label]);

async function upload(p, file = 'phone-photo.jpg') {
  await p.setInputFiles('[data-testid=file-photo]', FIX + file);
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=name-0-bedroom]').catch(() => {}); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 });
}

/** Finish -> Save image -> the real download, saved under OUT; then every check on the file. */
async function saveAndCheck(p, tag, want) {
  await p.waitForTimeout(600);
  if (process.env.SCREEN) await p.screenshot({ path: process.env.SCREEN + '/' + tag + '-before.png' });
  await p.locator('[data-testid=finish-share]:visible, [data-testid=finish-share-bar]:visible, [data-testid=top-share]:visible, [data-testid=tool-save]:visible, [data-testid=finish-top]:visible').first().click();
  const btn = await p.waitForSelector('[data-testid=save-image]', { timeout: 6000 }).catch(() => null);
  if (!check(btn, `${tag}: no Save image button`)) return;
  await p.evaluate(() => { window.__lastDesignImage = null; });
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), btn.click()]);
  const file = `${OUT}/${tag}.jpg`;
  await dl.saveAs(file);
  const info = await p.evaluate(() => window.__lastDesignImage);
  const meta = await sharp(file).metadata();
  seen[tag] = { file, size: `${meta.width}x${meta.height}`, info };
  if (!check(info, `${tag}: window.__lastDesignImage not set (designImage.ts not used)`)) return;
  check(meta.width === info.width && meta.height === info.height, `${tag}: file ${meta.width}x${meta.height} vs drawn ${info.width}x${info.height}`);
  check(meta.height === info.photoH + info.barH, `${tag}: height ${meta.height} != picture ${info.photoH} + bar ${info.barH} (fixed box?)`);
  check(Math.abs(info.photoW / info.photoH - want.ar) < 0.02, `${tag}: picture aspect ${(info.photoW / info.photoH).toFixed(3)}, expected ${want.ar.toFixed(3)} (band or stretch)`);
  check(info.barH > 0 && info.barH < info.photoH * 0.75, `${tag}: bar ${info.barH}px for a ${info.photoH}px picture`);
  // no black band: the edge rows and columns of the picture area are not uniform black
  const { data, info: raw } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  const px = (x, y) => { const i = (y * raw.width + x) * raw.channels; return (data[i] + data[i + 1] + data[i + 2]) / 3; };
  const stat = (pts) => { const m = pts.reduce((s, v) => s + v, 0) / pts.length; return { m, sd: Math.sqrt(pts.reduce((s, v) => s + (v - m) ** 2, 0) / pts.length) }; };
  const row = (y) => stat(Array.from({ length: raw.width }, (_, x) => px(x, y)));
  const col = (x) => stat(Array.from({ length: info.photoH }, (_, y) => px(x, y)));
  for (const [nm, s] of [['top row', row(1)], ['bottom row of the picture', row(info.photoH - 2)], ['left column', col(1)], ['right column', col(raw.width - 2)]])
    check(!(s.m < 12 && s.sd < 6), `${tag}: ${nm} is uniform black (mean ${s.m.toFixed(0)}): an empty band`);
  check(row(meta.height - 2).m < 40 && row(info.photoH + 2).m < 40, `${tag}: no dark bar at the bottom`);
  // the products: every one, "Category: Product · Code", max 2 rows, no price
  check(info.lines.length === want.n && info.items.length === want.n, `${tag}: ${info.items.length} products in the bar, ${want.n} selected`);
  for (const v of want.variants) check(info.lines.some((l) => l.name.includes(v)), `${tag}: "${v}" not listed ${JSON.stringify(info.lines)}`);
  info.lines.forEach((l, i) => {
    const t = info.items[i] ?? '';
    check(l.code && t.endsWith(`· ${l.code}`), `${tag}: item ${i} "${t}" does not end with its code ${l.code}`);
    check(t.startsWith(`${l.cat}: `) || t.startsWith(l.cat.slice(0, 8)), `${tag}: item ${i} "${t}" does not start with its category "${l.cat}:"`);
    check(t.includes(l.name) || t.includes('…'), `${tag}: item ${i} "${t}" lacks the product name "${l.name}"`);
    check(info.rows[i].length <= 2, `${tag}: item ${i} takes ${info.rows[i].length} rows`);
  });
  check(!JSON.stringify(info).includes('₹'), `${tag}: a price (₹) is in the bar`);
  check(info.title === want.title, `${tag}: title "${info.title}", expected "${want.title}"`);
  if (want.wrap) check(info.rows.some((r) => r.length === 2), `${tag}: no long item wrapped to 2 rows (${JSON.stringify(info.rows)})`);
  // the logos: 360Eye on the left, the owner's on a white plate in the lower-right corner of the bar
  check(info.eyeLogo, `${tag}: 360Eye logo not drawn`);
  check(info.ownerLogo && info.ownerLogoUrl === LOGO_URL && info.logo === 'showroom', `${tag}: owner logo not drawn (${info.logo})`);
  const pad = Math.round(Math.min(34, Math.max(14, info.photoW * 0.021)) * 1.1);
  const corner = stat(Array.from({ length: 10 }, (_, k) => px(raw.width - pad - 4 - k, meta.height - pad - 4)));
  check(corner.m > 200, `${tag}: no light logo plate in the lower-right corner (mean ${corner.m.toFixed(0)})`);
  let red = 0; for (let y = info.photoH; y < meta.height; y += 2) for (let x = Math.round(raw.width * 0.6); x < raw.width; x += 2) { const i = (y * raw.width + x) * raw.channels; if (data[i] > 150 && data[i + 1] < 60 && data[i + 2] < 80) red++; }
  check(red > 20, `${tag}: the owner logo's red mark is not in the bar's right side (${red} px)`);
}

const b = await chromium.launch();
const fixAr = async (f) => { const m = await sharp(FIX + f).metadata(); return m.orientation >= 5 ? m.height / m.width : m.width / m.height; };
const phoneAr = await fixAr('phone-photo.jpg');
async function page(W = 1440, H = 900, gens = []) {
  const touch = W < 900;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch, acceptDownloads: true });
  await stubLeads(ctx); await mocks(ctx, gens);
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  return { ctx, p };
}
const run = (t) => !ONLY || ONLY.includes(t);
const T = 'Test’s Bedroom';   // the bar title: the visitor's first name + the room name they picked (name-0-bedroom)

try {
  if (run('composite')) {   // 1. quick preview of an uploaded photo
    const { ctx, p } = await page();
    await upload(p);
    const w = await addProducts(p, 3, 'Version 1');
    await saveAndCheck(p, 'composite', { ar: phoneAr, title: T, ...w });
    await ctx.close();
  }
  if (run('ai')) {          // 2. the version's AI picture (3:2, the photo is another shape)
    const gens = [gen(1, `${BASE}/test-assets/ai1.png`)];
    const { ctx, p } = await page(390, 844, gens);
    await upload(p);
    const w = await addProducts(p, 4, 'Version 1');
    await p.evaluate((gens) => { const st = window.__agneya.store, rid = st.getState().roomId;
      st.setState((x) => ({ ai: { ...x.ai, [rid]: gens.map((g) => ({ ...g, roomId: rid })) }, versions: { ...x.versions, [rid]: x.versions[rid].map((v, i, a) => (i === a.length - 1 ? { ...v, ai: 'ai1' } : v)) } })); }, gens);
    await saveAndCheck(p, 'ai', { ar: 1.5, title: T, ...w });
    await ctx.close();
  }
  if (run('compare')) {     // 3. a kept Compare picture (the room's list has not got it yet: the kept option's imageUrl)
    const { ctx, p } = await page(1024, 768);
    await upload(p);
    const w = await addProducts(p, 3, '');
    await p.evaluate((u) => { const st = window.__agneya.store, rid = st.getState().roomId;
      const compared = { setId: null, category: 'floor', options: [{ label: 'A', imageUrl: u.replace('cmp', 'ai'), kept: false }, { label: 'B', imageUrl: u, kept: true }] };
      st.setState((x) => ({ versions: { ...x.versions, [rid]: x.versions[rid].map((v, i, a) => (i === a.length - 1 ? { ...v, ai: 'ai7', compared } : v)) } })); }, `${BASE}/test-assets/cmp7.png`);
    await saveAndCheck(p, 'compare', { ar: 1, title: T, ...w });
    await ctx.close();
  }
  if (run('uploaded')) {    // 4. another uploaded photo (marble, 4:3) with 6 products, some with long names
    const { ctx, p } = await page(768, 1024);
    await upload(p, 'marble-photo.jpg');
    const w = await addProducts(p, 6, 'Version 1');
    await saveAndCheck(p, 'uploaded', { ar: await fixAr('marble-photo.jpg'), wrap: true, title: T, ...w });
    await ctx.close();
  }
} catch (e) { problems.push('crashed: ' + (e?.stack ?? e)); }

// 5. a returning visitor: visit 1 saves 2 versions on a real server; visit 2 opens them from History and saves the image
if (run('returning')) {
  const free = () => new Promise((ok) => { const sv = createServer(); sv.listen(0, '127.0.0.1', () => { const n = sv.address().port; sv.close(() => ok(n)); }); });
  const PORT = String(await free()), PGPORT = String(await free()), S3PORT = await free(), RB = `http://127.0.0.1:${PORT}`;
  const ENV = { DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres`, ROOM_TOKEN_SECRET: 'dl-test-' + randomBytes(6).toString('hex'), S3_ENDPOINT: `http://127.0.0.1:${S3PORT}`, S3_ACCESS_KEY_ID: 'x',
    S3_SECRET_ACCESS_KEY: 'x', S3_BUCKET: 'test', IMAGES_PUBLIC_URL: `http://127.0.0.1:${S3PORT}/test`, STAFF_SESSION_SECRET: 'dl-staff-' + randomBytes(6).toString('hex') };
  Object.assign(process.env, ENV);
  const files = new Map();
  const unchunk = (buf) => { const out = []; let i = 0; while (i < buf.length) { const nl = buf.indexOf('\r\n', i); if (nl < 0) break; const n = parseInt(buf.subarray(i, nl).toString().split(';')[0], 16); if (!n) break; out.push(buf.subarray(nl + 2, nl + 2 + n)); i = nl + 2 + n + 2; } return Buffer.concat(out); };
  const s3 = createServer((req, res) => {
    const key = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'PUT') { const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => { let c = Buffer.concat(parts); if (/aws-chunked/.test(req.headers['content-encoding'] ?? '') || req.headers['x-amz-decoded-content-length']) c = unchunk(c); files.set(key, c); res.writeHead(200, { ETag: '"x"' }); res.end(); }); return; }
    const c = files.get(key); if (!c) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Length': c.length, 'Content-Type': 'image/jpeg' }); res.end(req.method === 'HEAD' ? undefined : c);
  });
  await new Promise((ok) => s3.listen(S3PORT, '127.0.0.1', ok));
  const kids = [];
  const start = (args, env, ready) => new Promise((ok, fail) => {
    const k = spawn(process.execPath, args, { cwd: ROOT + 'web', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); kids.push(k);
    let log = ''; const t = setTimeout(() => fail(new Error(`not ready: ${args[0]}\n${log}`)), 30000);
    k.stdout.on('data', (c) => { log += c; if (ready.test(log)) { clearTimeout(t); ok(k); } }); k.stderr.on('data', (c) => { log += c; });
    k.on('exit', (c) => { clearTimeout(t); fail(new Error(`${args[0]} exited ${c}\n${log}`)); });
  });
  process.on('exit', () => kids.forEach((k) => k.kill('SIGTERM')));
  const waitFor = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await new Promise((r) => setTimeout(r, 300)); } };
  let sql;
  try {
    await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
    await start(['dist-server/server.mjs'], { PORT, HOST: '127.0.0.1', PUBLISH_CATALOGUE: '0', ADMIN_PASSWORD: 'super-test-pass-1', ...ENV }, /studio on http/);
    const { connect } = await import(ROOT + 'web/db/client.mjs');
    sql = connect();
    const { signStaff } = await import(new URL('../web/db/staffSession.mjs', import.meta.url).href);
    const device = async () => {
      const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, acceptDownloads: true });
      await signedIn(ctx);
      await ctx.addCookies([{ name: 'eye_staff', value: signStaff({ uid: null, email: 'staff@test.local', name: 'Test Staff', role: 'staff' }), url: RB }]);
      await ctx.route(/\/api\/staff(\?|$)/, (r) => r.fulfill({ status: 200, json: r.request().method() === 'POST' ? { staff: false } : { salt: null, hashes: [] } }));
      await logoSetting(ctx);
      await ctx.route(/\/test-assets\/(.+)$/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: LOGO_PNG }));
      const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`returning page error: ${e.message}`));
      return { ctx, p };
    };
    const who = { name: 'Back Again', phone: '98765 12341', email: 'dl.back@example.com' };
    const A = await device();
    await A.p.goto(RB + '/'); await details(A.p, who);
    const lead1 = await A.p.evaluate(() => window.__agneya.store.getState().lead.id);
    await upload(A.p);
    const w = await addProducts(A.p, 3, 'Version 1');
    const design = await waitFor(async () => { const [d] = await sql`select data from designs where client_id = ${lead1}`; return (d?.data?.versions?.length ?? 0) >= 2 ? d : null; });
    check(design, 'returning: the version was not saved on the server (designs)');
    await A.ctx.close();
    const B = await device();
    await B.p.goto(RB + '/'); await details(B.p, who);
    const on = await B.p.waitForSelector('[data-testid=how-earlier]:not([disabled])', { timeout: 10000 }).catch(() => null);
    if (check(on, 'returning: History not enabled')) {
      await B.p.click('[data-testid=how-earlier]');
      const row = await B.p.waitForSelector('[data-testid=earlier-sheet] [data-testid^=earlier-]', { timeout: 8000 }).catch(() => null);
      if (check(row, 'returning: History lists nothing')) {
        await row.click();
        check(await B.p.waitForSelector('[data-testid=composite]', { timeout: 20000 }).catch(() => null), 'returning: the earlier design did not reopen');
        const back = await waitFor(() => B.p.evaluate(() => { const s = window.__agneya.store.getState(); return Object.keys(s.choices[s.roomId] ?? {}).length >= 3; }), 8000);
        check(back, 'returning: the reopened design has not got its 3 products');
        // the reopened photo shows its versions (History sheet): close it, as the visitor would
        for (let i = 0; i < 3 && await B.p.locator('.layer .sheet button.x:visible').count(); i++) { await B.p.locator('.layer .sheet button.x:visible').first().click(); await B.p.waitForTimeout(400); }
        await saveAndCheck(B.p, 'returning', { ar: phoneAr, title: 'Back’s Bedroom', ...w });
      }
    }
    await B.ctx.close();
  } catch (e) { problems.push('returning crashed: ' + (e?.stack ?? e)); }
  finally { await sql?.end?.().catch?.(() => {}); s3.close(); kids.forEach((k) => k.kill('SIGTERM')); }
}
await b.close();
for (const [t, s] of Object.entries(seen)) console.log(`${t}: ${s.file} ${s.size} bar ${s.info?.barH}px, logo ${s.info?.logo}\n   ${(s.info?.items ?? []).join('\n   ')}`);
if (problems.length) { console.log('FAIL download-check:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('download-check: all passed (5 paths downloaded and checked: picture at its own aspect + bar, every product with name + code, no price, 360Eye + owner logo)');
process.exit(0);
