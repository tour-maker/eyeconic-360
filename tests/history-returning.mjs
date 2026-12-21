// Returning visitor (same phone + email) sees their earlier work on Start -> History, against a REAL server with a throwaway
// PGlite database and a tiny in-memory S3 (no paid calls, no AI).
//   cd web && npm run build && npm run build:server
//   node tests/history-returning.mjs        (ports 4377, 4393 and PGlite 5477 must be free)
// Visit 1 (device A): details -> upload a photo (real /api/rooms) -> name it -> the room -> 2 quick-preview versions
//   (saved on the server as the room's design by the device sync, real /api/designs) + 1 AI picture seeded in the database.
// Visit 2 (device B, a new visit = a new lead id, same phone + email): Start -> History is enabled and says how much there is;
//   the sheet lists the earlier photo with its 2 versions (+ the AI picture) and tapping it reopens the photo with the versions.
// Visit 3 (device B again, quick previews only: the photo never reached the server): History still lists the design.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { signedIn, details } from './flow-util.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const FIX = ROOT + 'tests/fixtures/';
const PORT = '4377', PGPORT = '5477', S3PORT = 4393, BASE = `http://127.0.0.1:${PORT}`;
const DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres`;
const ENV = { DATABASE_URL, ROOM_TOKEN_SECRET: 'hist-test-' + randomBytes(6).toString('hex'), S3_ENDPOINT: `http://127.0.0.1:${S3PORT}`, S3_ACCESS_KEY_ID: 'x',
  S3_SECRET_ACCESS_KEY: 'x', S3_BUCKET: 'test', IMAGES_PUBLIC_URL: `http://127.0.0.1:${S3PORT}/test`, STAFF_SESSION_SECRET: 'hist-staff-' + randomBytes(6).toString('hex') };
Object.assign(process.env, ENV);
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };

// ---- a tiny S3: PUT keeps the bytes, GET/HEAD serve them (with CORS, so the studio can fetch the photo back) ----
const files = new Map();
function unchunk(buf) {   // aws-chunked bodies: "<hex>;chunk-signature=...\r\n<data>\r\n" ... "0;...\r\n"
  const out = []; let i = 0;
  while (i < buf.length) {
    const nl = buf.indexOf('\r\n', i); if (nl < 0) break;
    const n = parseInt(buf.subarray(i, nl).toString().split(';')[0], 16); if (!n) break;
    out.push(buf.subarray(nl + 2, nl + 2 + n)); i = nl + 2 + n + 2;
  }
  return Buffer.concat(out);
}
const s3 = createServer((req, res) => {
  const key = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'PUT') {
    const parts = []; req.on('data', (b) => parts.push(b));
    req.on('end', () => { let b = Buffer.concat(parts); if (/aws-chunked/.test(req.headers['content-encoding'] ?? '') || req.headers['x-amz-decoded-content-length']) b = unchunk(b); files.set(key, b); res.writeHead(200, { ETag: '"x"' }); res.end(); });
    return;
  }
  const b = files.get(key);
  if (!b) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Length': b.length, 'Content-Type': /\.png$/.test(key) ? 'image/png' : 'image/jpeg' });
  res.end(req.method === 'HEAD' ? undefined : b);
});
await new Promise((ok) => s3.listen(S3PORT, '127.0.0.1', ok));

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
process.on('exit', () => kids.forEach((k) => k.kill('SIGTERM')));
const waitFor = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await new Promise((r) => setTimeout(r, 300)); } };

const PHONE = '98765 12340', EMAIL = 'back.again@example.com';
let sql, b;
try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, HOST: '127.0.0.1', PUBLISH_CATALOGUE: '0', ADMIN_PASSWORD: 'super-test-pass-1', ...ENV }, /studio on http/);
  const { connect } = await import(ROOT + 'web/db/client.mjs');
  sql = connect();
  b = await chromium.launch();
  const device = async () => {
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await signedIn(ctx);
    // the server needs a real signed staff session for uploads (/api/rooms POST): the same eye_staff cookie it makes
    const { signStaff } = await import(new URL('../web/db/staffSession.mjs', import.meta.url).href);
    await ctx.addCookies([{ name: 'eye_staff', value: signStaff({ uid: null, email: 'staff@test.local', name: 'Test Staff', role: 'staff' }), url: BASE }]);
    await ctx.route(/\/api\/staff(\?|$)/, (r) => r.fulfill({ status: 200, json: r.request().method() === 'POST' ? { staff: false } : { salt: null, hashes: [] } }));
    const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
    return { ctx, p };
  };

  // ---------------- visit 1: upload, name, 2 quick previews ----------------
  const A = await device();
  await A.p.goto(BASE + '/'); await details(A.p, { name: 'Back Again', phone: PHONE, email: EMAIL });
  const lead1 = await A.p.evaluate(() => window.__agneya.store.getState().lead.id);
  // the card says "Looking for earlier work…" until the server's first answer (history-after-refresh), then this
  // was: check(/No earlier work yet/.test(await A.p.locator('[data-testid=how-earlier]').innerText()), 'visit 1: History is not empty for a first visit');
  await A.p.waitForFunction(() => /No earlier work yet/.test(document.querySelector('[data-testid=how-earlier]')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
  check(/No earlier work yet/.test(await A.p.locator('[data-testid=how-earlier]').innerText()), 'visit 1: History is not empty for a first visit');
  await A.p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await A.p.waitForSelector('[data-testid=names-continue]');
  await A.p.click('[data-testid=name-0-bedroom]'); await A.p.click('[data-testid=names-continue]');
  check(await A.p.waitForSelector('[data-testid=composite]', { timeout: 30000 }).catch(() => null), 'visit 1: the room did not open');
  const room = await waitFor(async () => (await sql`select id from client_rooms where client_id = ${lead1}`)[0]);
  check(room, 'visit 1: the uploaded photo was not saved on the server (client_rooms)');
  // two quick previews (as Generate preview does): a change, then saveVersion
  await A.p.evaluate(() => {
    const st = window.__agneya.store, rid = st.getState().roomId;
    st.setState((s) => ({ choices: { ...s.choices, [rid]: { ...s.choices[rid], 'area-wall': { type: 'paint', variant: 'paint-matt', colour: 'c-sage' } } } })); st.getState().saveVersion('Version 1');
    st.setState((s) => ({ choices: { ...s.choices, [rid]: { ...s.choices[rid], 'area-wall': { type: 'paint', variant: 'paint-matt', colour: 'c-navy' } } } })); st.getState().saveVersion('Version 2');
  });
  const design = await waitFor(async () => { const [d] = await sql`select data from designs where client_id = ${lead1}`; return (d?.data?.versions?.length ?? 0) >= 3 ? d : null; });
  check(design, 'visit 1: the 2 versions were not saved on the server (designs)');
  // one AI picture of that photo, straight into the database (the AI engine is not run here)
  if (room) {
    const [img] = await sql`insert into images (storage_key, kind, status) values (${`clients/${lead1}/rooms/${room.id}/gen/1.jpg`}, 'generated', 'approved') returning id`;
    files.set(`/test/clients/${lead1}/rooms/${room.id}/gen/1.jpg`, files.get([...files.keys()].find((k) => k.endsWith('/work.jpg'))));
    await sql`insert into generations (room_id, client_id, version, status, result_image_id, selections) values (${room.id}, ${lead1}, 1, 'done', ${img.id}, ${sql.json([])})`.catch(async (e) => {
      // older/newer column sets: insert the minimum the table needs
      problems.push('seed generation: ' + e.message);
    });
  }
  await A.ctx.close();

  // ---------------- visit 2: same phone + email on another device ----------------
  const B = await device();
  await B.p.goto(BASE + '/'); await details(B.p, { name: 'Back Again', phone: PHONE, email: EMAIL });
  const lead2 = await B.p.evaluate(() => window.__agneya.store.getState().lead.id);
  check(lead2 !== lead1, 'visit 2 reused the first visit\'s lead id (the test needs a new visit)');
  const on = await B.p.waitForSelector('[data-testid=how-earlier]:not([disabled])', { timeout: 8000 }).catch(() => null);
  const text = await B.p.locator('[data-testid=how-earlier]').innerText();
  check(on, `visit 2: History is not enabled for a returning visitor ("${text.replace(/\s+/g, ' ')}")`);
  check(/2 versions/.test(text) || /[2-9] versions/.test(text), `visit 2: History card does not count the 2 versions ("${text.replace(/\s+/g, ' ')}")`);
  // history-after-refresh: a page reload (real server, real staff session) still shows the work, 3 times
  for (let i = 1; i <= 3; i++) {
    await B.p.reload(); await B.p.waitForSelector('[data-testid=custom-card]');
    const back = await B.p.waitForFunction(() => { const c = document.querySelector('[data-testid=how-earlier]'); return c && !c.hasAttribute('disabled') && /versions/.test(c.textContent || ''); }, null, { timeout: 8000 }).then(() => true, () => false);
    check(back, `visit 2 reload ${i}: History lost the work ("${(await B.p.locator('[data-testid=how-earlier]').innerText()).replace(/\s+/g, ' ')}")`);
  }
  if (on) {
    await B.p.click('[data-testid=how-earlier]');
    const row = await B.p.waitForSelector('[data-testid=earlier-sheet] [data-testid^=earlier-]', { timeout: 5000 }).catch(() => null);
    check(row, 'visit 2: the History sheet lists nothing');
    const sheet = row ? await B.p.locator('[data-testid=earlier-sheet]').innerText() : '';
    check(/2 versions/.test(sheet), `visit 2: the sheet does not show the 2 versions ("${sheet.replace(/\s+/g, ' ').slice(0, 200)}")`);
    check(/1 AI picture/.test(sheet), `visit 2: the sheet does not show the AI picture ("${sheet.replace(/\s+/g, ' ').slice(0, 200)}")`);
    if (row) {
      await B.p.click(`[data-testid=earlier-sheet] [data-testid=earlier-${room?.id}]`);
      check(await B.p.waitForSelector('[data-testid=composite]', { timeout: 20000 }).catch(() => null), 'visit 2: tapping the earlier photo did not reopen it');
      const vers = await waitFor(() => B.p.evaluate(() => { const s = window.__agneya.store.getState(); const v = s.versions[s.roomId] ?? []; return v.length >= 3 ? v.map((x) => x.label) : null; }), 5000);
      check(vers, 'visit 2: the reopened photo does not have its 2 versions');
      const ai = await B.p.evaluate(() => { const s = window.__agneya.store.getState(); return (s.ai[s.roomId] ?? []).length; });
      check(ai === 1, `visit 2: the reopened photo has ${ai} AI pictures (1 expected)`);
      // it opens with its newest picture on show, not with a sheet asking which version
      await B.p.waitForTimeout(600);
      check(await B.p.evaluate(() => { const s = window.__agneya.store.getState(); const v = s.verCur[s.roomId] ?? 0; return s.viewAi?.roomId === s.roomId || v > 0; }), 'visit 2: the newest picture is not on show');
      check(!(await B.p.locator('[data-testid=history]').count()), 'visit 2: the room opens a History sheet asking which version');
    }
  }
  await B.ctx.close();

  // ---------------- visit 3: quick previews only (no photo on the server) are still History ----------------
  await sql`delete from generations where room_id in (select id from client_rooms where client_id = ${lead1})`;
  await sql`delete from client_rooms where client_id = ${lead1}`;
  const C = await device();
  await C.p.goto(BASE + '/'); await details(C.p, { name: 'Back Again', phone: PHONE, email: EMAIL });
  const on3 = await C.p.waitForSelector('[data-testid=how-earlier]:not([disabled])', { timeout: 8000 }).catch(() => null);
  const text3 = await C.p.locator('[data-testid=how-earlier]').innerText();
  check(on3 && /2 versions/.test(text3), `visit 3: History not enabled / no versions for a design-only visitor ("${text3.replace(/\s+/g, ' ')}")`);
  if (on3) {
    await C.p.click('[data-testid=how-earlier]');
    const row3 = await C.p.waitForSelector('[data-testid=earlier-sheet] [data-testid=earlier-design-custom]', { timeout: 5000 }).catch(() => null);
    check(row3 && /2 versions/.test(await row3.innerText()), 'visit 3: the design is not listed with its 2 versions');
    if (row3) {
      // its photo is not on our server: the visitor picks it again and the versions come back on it
      await C.p.setInputFiles('[data-testid=earlier-design-file-custom]', FIX + 'phone-photo.jpg');
      check(await C.p.waitForSelector('[data-testid=composite]', { timeout: 20000 }).catch(() => null), 'visit 3: picking the photo did not open the design');
      const v3 = await waitFor(() => C.p.evaluate(() => { const s = window.__agneya.store.getState(); return (s.versions[s.roomId] ?? []).length >= 3; }), 5000);
      check(v3, 'visit 3: the design opened without its 2 versions');
      await C.p.waitForTimeout(600);
      check(await C.p.evaluate(() => { const s = window.__agneya.store.getState(); return (s.verCur[s.roomId] ?? 0) === (s.versions[s.roomId] ?? []).length - 1; }), 'visit 3: the newest version is not on show');
      check(!(await C.p.locator('[data-testid=history]').count()), 'visit 3: the room opens a History sheet asking which version');
    }
  }
  await C.ctx.close();
} catch (e) {
  problems.push('crashed: ' + (e?.stack ?? e));
} finally {
  await b?.close().catch(() => {});
  await sql?.end?.().catch?.(() => {});
  s3.close();
}
if (problems.length) { console.log('FAIL history-returning:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('history-returning: all passed (returning visitor sees 2 quick-preview versions + 1 AI picture on History and reopens them; design-only visits too)');
process.exit(0);
