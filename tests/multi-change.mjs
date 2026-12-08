// Several changes at once in every demo room (living-01, kitchen-01, bedroom-01): Floor + Wall + Ceiling + one furniture/decor
// item together. 1) browser, switch off: all four choices are saved as ONE new version, no AI request. Demo rooms have no
// masks or patches any more (commit 6ebd913: parts are picked by box, the AI picture is kept whole, no paste-back), so
// the picture itself is not checked here.
// 2) AI path (server pipeline, fake models, real photos): one call per change, each part changes inside its outline,
// nothing else. Outlines exist only on an own (uploaded) photo now, so the room is sent as an uploaded one with drawn
// (rectangle) outlines.
//   node tests/multi-change.mjs [baseUrl]
process.env.AI_ENGINE = 'layers';   // this test covers the one-call-per-change engine (the default is one call for all: BUG-REPORT #22)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, saved } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP multi-change: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173';
const web = new URL('../web/', import.meta.url);
const sharp = createRequire(new URL('package.json', web))('sharp');
const ROOMS = { 'living-01': 'sofa-1', 'kitchen-01': 'stool-1', 'bedroom-01': 'bed-1' };
const PARTS = (id) => ['floor-1', 'wall-1', 'ceiling-1', ROOMS[id]];
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };

// ---- 1. several choices, one version (switch off) ----
const b = await chromium.launch();
for (const id of Object.keys(ROOMS)) {
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  await stubLeads(ctx);
  const posts = [];
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => { if (r.request().method() === 'POST') posts.push(1); return r.fulfill(new URL(r.request().url()).pathname.endsWith('/providers') ? { json: { providers: [], on: false } } : { status: 503, json: { error: 'off' } }); });
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${id}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]');
  await p.click(`[data-testid=welcome-room-${id}]`); await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]'); await p.waitForTimeout(1500);
  for (const oid of PARTS(id)) {
    await p.evaluate((o) => window.__agneya.store.getState().select(o), oid);
    await p.waitForSelector('[data-state=object] .grid .tile', { timeout: 5000 }).catch(() => problems.push(`${id}: ${oid} has no choices`));
    // objects reopen at Type: with only one type (already ticked) go on to the variants
    if (!(await p.locator('[data-state=object] .grid .tile:not(.on)').count()) && await p.locator('[data-testid=step-variant]').count()) { await p.locator('[data-testid=step-variant]').click(); await p.waitForTimeout(300); }
    await p.locator('[data-state=object] .grid .tile:not(.on)').first().click(); await saved(p); await p.waitForTimeout(300);
  }
  await p.click('[data-testid=generate]'); await p.waitForSelector('[data-testid=generate]', { state: 'detached', timeout: 3000 }).catch(() => problems.push(`${id}: generate did not save at once`));
  await p.waitForTimeout(800);
  const saved2 = await p.evaluate((id) => { const st = window.__agneya.store.getState(), l = st.versions[id] ?? []; return Object.keys(l[l.length - 1]?.choices ?? {}); }, id);
  for (const oid of PARTS(id)) check(saved2.includes(oid), `${id}: ${oid} is not in the saved version (${saved2})`);
  const vers = await p.$$eval('.vers button[data-testid^=ver-]', (e) => e.length);
  check(vers === 2, `${id}: ${vers} versions (want V1 + V2)`);
  check(!posts.length, `${id}: an AI request was sent with the switch off`);
  notes.push(`${id} saved: ${saved2.join(', ')}`);
  await ctx.close();
}
await b.close();

// ---- 2. AI path: the server pipeline with fake models on the real photos, drawn outlines (own-photo flow) ----
const { startGeneration } = await import(new URL('db/generate.mjs', web));
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CAT = { floor: 'floor', wall: 'wall', ceiling: 'ceiling' };
for (const id of Object.keys(ROOMS)) {
  const R = new URL(`public/studio/rooms/${id}/`, web);
  const photo = await sharp(new URL('photo.webp', R).pathname).jpeg({ quality: 92 }).toBuffer();
  const { width: W, height: H } = await sharp(photo).metadata();
  const files = { 'work.jpg': photo };
  const parts = PARTS(id);
  const zones = parts.map((oid, i) => ({ id: U(100 + i), zone: oid.split('-')[0], label: oid.split('-')[0][0].toUpperCase() + oid.split('-')[0].slice(1), objectKey: oid }));
  // drawn outlines: four side-by-side rectangles (an uploaded photo's areas), white = inside
  const rect = (i) => { const w = Math.floor(W / 4), m = Math.floor(w / 8); return { left: i * w + m, top: Math.floor(H / 4), width: w - 2 * m, height: Math.floor(H / 2) }; };
  for (const [i, oid] of parts.entries()) {
    const r = rect(i);
    files[`m/${oid}.png`] = await sharp({ create: { width: W, height: H, channels: 3, background: '#000' } })
      .composite([{ input: await sharp({ create: { width: r.width, height: r.height, channels: 3, background: '#fff' } }).png().toBuffer(), left: r.left, top: r.top }]).png().toBuffer();
  }
  const variants = parts.map((oid, i) => ({ variant_id: U(200 + i), variant_name: 'V' + i, size_l: null, size_b: null, size_h: null, type_slug: 't' + i, type_name: CAT[oid.split('-')[0]] ? 'Material' : 'Item', type_status: 'active', type_info: {}, category: CAT[oid.split('-')[0]] ?? 'furniture', variant_img: `p/${i}.webp`, variant_img_status: 'approved' }));
  for (let i = 0; i < parts.length; i++) files[`p/${i}.webp`] = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#777' } }).jpeg().toBuffer();
  const db = { updates: [], calls: 0, layers: {} };
  const impl = async (s, ...v) => {
    const q = s.join('?').replace(/\s+/g, ' ');
    if (q.includes('from settings')) return [{ value: { default: 'muse', enabled: ['muse'], pipeline: true, dailyCap: 300, perVisitor: 10 } }];
    if (q.includes('from variants')) return variants;
    if (q.includes('count(*)')) return [{ n: 0 }];
    if (q.startsWith('select 1')) return [];
    if (q.startsWith('select calls from ai_usage')) return [{ calls: db.calls }];
    if (q.startsWith('insert into ai_usage')) { db.calls++; return [{ calls: db.calls }]; }
    if (q.startsWith('select storage_key from ai_layers')) return db.layers[v[0]] ? [{ storage_key: db.layers[v[0]] }] : [];
    if (q.startsWith('insert into ai_layers')) { db.layers[v[0]] = v[3]; return []; }
    if (q.includes('z.object_key, i.storage_key from room_zones')) return zones.map((z) => ({ id: z.id, object_key: z.objectKey, storage_key: `m/${z.objectKey}.png` }));
    if (q.startsWith('insert into generations')) return [{ id: U(500), version: 1 }];
    if (q.startsWith('insert into images')) return [{ id: 'img' }];
    if (q.startsWith('update generations')) { db.updates.push({ q, v }); return []; }
    throw new Error('unexpected query: ' + q);
  };
  const sql = new Proxy(Object.assign(impl, { json: (x) => x }), { apply: (t, _, a) => (a[0]?.raw ? t(...a) : { list: a[0] }) });
  const store = { put: async (k, buf) => { files[k] = buf; }, url: (k) => 'https://img.test/' + k };
  const fetchBuf = async (u) => files[u.replace('https://img.test/', '')] ?? (() => { throw new Error('no ' + u); })();
  const COLS = ['#ff00ff', '#00ffff', '#ffff00', '#00ff00'];
  const seen = [];
  process.env.T_MUSE = 'x';
  const providers = { muse: { name: 'Meta Muse', keyEnv: 'T_MUSE', ready: true, edit: async (a) => {
    const i = seen.length; seen.push(a.prompt.split('EDIT TO MAKE:\n')[1].split('\n')[0]);
    return { image: await sharp({ create: { width: W, height: H, channels: 3, background: COLS[i % 4] } }).jpeg().toBuffer(), model: 'fake' };
  } } };
  const room = { id: U(2), clientId: 's_x', roomType: 'living_room', workUrl: 'https://img.test/work.jpg', width: W, height: H, zones };
  const g = await startGeneration(sql, store, room, { selections: zones.map((z, i) => ({ zoneId: z.id, variantId: U(200 + i) })), quick: 'data:image/jpeg;base64,' + photo.toString('base64') }, { providers, fetchBuf });
  await g._job;
  const done = db.updates.find((u) => u.q.includes("status = 'done'"));
  try {
    assert.ok(done, `${id}: AI path did not finish: ${JSON.stringify(db.updates.at(-1)?.v?.[0])}`);
    assert.equal(seen.length, 4, `${id}: ${seen.length} model calls (want one per change)`);
    assert.ok(seen.every((l, i) => l.toLowerCase().includes(zones[i].zone)), `${id}: calls out of order: ${seen.join(' / ')}`);
    const fin = await sharp(files[`clients/s_x/rooms/${U(2)}/gen/v1.jpg`]).raw().toBuffer();
    const orig = await sharp(photo).raw().toBuffer();
    const res = [];
    for (const [i, oid] of parts.entries()) {
      const m = await sharp(files[`m/${oid}.png`]).flatten({ background: '#000' }).resize(W, H, { fit: 'fill', kernel: 'nearest' }).removeAlpha().extractChannel(0).raw().toBuffer();
      const target = [parseInt(COLS[i].slice(1, 3), 16), parseInt(COLS[i].slice(3, 5), 16), parseInt(COLS[i].slice(5, 7), 16)];
      let hit = 0, n = 0;
      // later layers may cover parts of earlier ones (the sofa on the floor): count pixels that took ANY fake colour, and this one's colour
      for (let k = 0, p = 0; k < m.length; k++, p += 3) if (m[k] > 127) { n++; if (Math.abs(fin[p] - target[0]) + Math.abs(fin[p + 1] - target[1]) + Math.abs(fin[p + 2] - target[2]) < 60) hit++; }
      res.push(`${oid} ${Math.round((hit / n) * 100)}%`);
      assert.ok(hit / n > 0.5, `${id}: ${oid} did not take its AI edit (${Math.round((hit / n) * 100)}%)`);
    }
    // nothing else: pixels far from every outline are the original (JPEG noise only)
    const union = new Uint8Array(W * H);
    for (const oid of parts) { const m = await sharp(files[`m/${oid}.png`]).flatten({ background: '#000' }).resize(W, H, { fit: 'fill', kernel: 'nearest' }).removeAlpha().extractChannel(0).raw().toBuffer(); for (let k = 0; k < m.length; k++) if (m[k] > 127) union[k] = 1; }
    const wide = await sharp(Buffer.from(union.map((x) => x * 255)), { raw: { width: W, height: H, channels: 1 } }).blur(8).extractChannel(0).raw().toBuffer();
    let far = 0, drift = 0;
    for (let k = 0, p = 0; k < wide.length; k++, p += 3) if (wide[k] === 0) { far++; drift += (Math.abs(fin[p] - orig[p]) + Math.abs(fin[p + 1] - orig[p + 1]) + Math.abs(fin[p + 2] - orig[p + 2])) / 3; }
    assert.ok(!far || drift / far < 3, `${id}: pixels outside the outlines moved (mean ${drift / far})`);
    notes.push(`${id} AI: 4 calls in order; ${res.join(', ')}; outside drift ${far ? (drift / far).toFixed(2) : 'n/a'} (JPEG only)`);
  } catch (e) { problems.push(e.message); }
}

for (const n of notes) console.log('·', n);
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('multi-change ok');
