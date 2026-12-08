// Admin visitor history (Leads → a client): one timeline per room, V1, V2, V3… in order, each with picture, date, changes
// (category → type · variant · finish · colour), the AI prompt (collapsed), model, secs, cost and the auto-check notes;
// device versions without an AI picture marked "Quick preview"; a picture opens a big view with before/after (slider and
// side by side) against the version before it. Deleted leads stay hidden. 1024x768 and 1920x1080.
// 1) db/history-admin.mjs with a fake database (no real data). 2) the UI with that output served as the API answer
// (the copy has no database). Writes leads: run it in a copy:  zsh tests/in-copy.sh admin-history
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from '../web/node_modules/playwright/index.mjs';
const BASE = process.argv[2] ?? 'http://localhost:5181';
const ROOT = new URL('../', import.meta.url).pathname;
const PW = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))[1].trim().replace(/^["']|["']$/g, '');
const problems = []; const check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const { adminTimeline } = await import(ROOT + 'web/db/history-admin.mjs');

// ---- 1. the helper, on a fake database
const room = (id, source, demo, when) => ({ id, client_id: 's_20261206_hst01', source, demo_room: demo, room_type: 'living_room', created_at: when, original_key: `o/${id}.jpg`, work_key: `w/${id}.jpg`, zones: [] });
const gen = (room_id, version, o = {}) => ({ id: `g-${room_id}-${version}`, room_id, version, status: 'done', provider: 'muse', provider_used: 'muse', model: 'gemini-2.5-flash-image',
  selections: [{ label: 'Floor', line: 'Marble · Carrara · Polished · White' }], custom_text: null, prompt: `PROMPT ${room_id} v${version}`, secs: '12.4', cost: '0.039', notes: [], error: null,
  created_at: `2026-12-06T10:${10 + version}:00Z`, result_key: `gen/${room_id}-${version}.jpg`, ...o });
const DB = {
  rooms: [room('r-own', 'upload', null, '2026-12-06T10:05:00Z'), room('r-demo', 'demo', 'living-01', '2026-12-06T10:00:00Z')],   // newest first, like the real query
  gens: [gen('r-demo', 1), gen('r-demo', 2, { selections: [{ label: 'Walls', line: 'Paint · Matt · Sage green', hex: '#9caf88' }], notes: ['Checked: missed Walls. Made again once.'], prompt: 'Change the walls to sage green matt paint.' }),
    gen('r-demo', 3, { status: 'failed', result_key: null, error: 'model timeout', secs: '60', cost: null }), gen('r-own', 1, { provider_used: 'nano-banana-2', model: null, cost: '0.02' })],
  designs: [
    { client_id: 's_20261206_hst01', room_key: 'living-01', room_name: 'Living room (sample)', updated_at: '2026-12-06T10:30:00Z', data: { versions: [
      { label: 'Original', choices: {} }, { label: 'V2', choices: {}, ai: 'ai1' }, { label: 'V3', choices: { 'sofa-1': { type: 'leather', variant: 'chesterfield', colour: 'tan' } } }, { label: 'V4', choices: {}, ai: 'ai2' }] } },
    { client_id: 's_20261206_hst01', room_key: 'custom-1', room_name: 'IMG_2041.jpg', updated_at: '2026-12-06T10:31:00Z', data: { versions: [{ label: 'Original', choices: {} }, { label: 'V2', choices: {}, ai: 'ai1' }] } },
    { client_id: 's_20261206_hst01', room_key: 'bedroom-02', room_name: 'Bedroom (sample)', updated_at: '2026-12-06T10:32:00Z', data: { versions: [{ label: 'Original', choices: {} }, { label: 'V2', choices: { 'floor-main': { type: 'wood', variant: 'oak', surface: 'matt' } } }] } },
  ],
};
const asked = [];
const sql = new Proxy(Object.assign(async (s, ...v) => {
  const q = s.join('?').replace(/\s+/g, ' '); asked.push({ q, v });
  if (q.includes('from designs d')) return DB.designs;
  if (q.includes('from client_rooms r')) return JSON.stringify(v).includes('9876543299') && JSON.stringify(v).includes('asha@example.com') ? DB.rooms : [];
  if (q.includes('from generations g')) return DB.gens.slice().sort((a, b) => a.version - b.version);
  return [];
}, {}), { apply: (t, _, a) => (a[0]?.raw ? (a[0][0].trim().startsWith('r.client_id') ? { frag: a.slice(1) } : t(...a)) : { list: a[0] }) });
const store = { url: (k) => `/mock-img/${k}` };
const T = await adminTimeline(sql, store, '+91 98765 43299', 'Asha@Example.com', ['s_20261206_hst01']);
try {
  assert.deepEqual(T.rooms.map((r) => r.name), ['Living room (sample)', 'IMG_2041.jpg', 'Bedroom (sample)'], 'rooms oldest first, named from the device; device-only room last');
  const [demo, own, bed] = T.rooms;
  assert.deepEqual(demo.versions.map((v) => [v.label, v.kind, v.aiVersion]), [['V1 · original', 'original', null], ['V2', 'ai', 1], ['V3', 'quick', null], ['V4', 'ai', 2], ['V5', 'ai', 3]], 'V1 original, device order, quick preview in between, unlinked AI after');
  assert.equal(demo.versions[0].changes.length, 0, 'V1 · original lists no changes');
  assert.equal(demo.versions[2].changes[0].label, 'Sofa 1'); assert.equal(demo.versions[2].changes[0].line, 'Leather · Chesterfield · Tan');
  assert.deepEqual([demo.versions[3].prompt, demo.versions[3].secs, demo.versions[3].cost, demo.versions[3].notes[0]], ['Change the walls to sage green matt paint.', 12.4, 0.039, 'Checked: missed Walls. Made again once.']);
  assert.equal(demo.versions[3].imageUrl, '/mock-img/gen/r-demo-2.jpg');
  assert.equal(demo.versions[4].error, 'model timeout'); assert.equal(demo.versions[4].imageUrl, null);
  assert.equal(own.versions.length, 2); assert.equal(own.versions[0].label, 'V1 · original'); assert.equal(own.versions[0].changes.length, 0); assert.equal(own.versions[1].providerUsed, 'nano-banana-2');
  assert.ok(bed.deviceOnly && bed.versions[0].kind === 'original' && bed.versions[1].kind === 'quick' && bed.versions[1].label === 'V2');
  assert.ok(asked.some((x) => JSON.stringify(x.v).includes('asha@example.com')), 'email compared in lower case');
  const n = asked.length; const none = await adminTimeline(sql, store, '123', 'bad', []);
  assert.deepEqual(none.rooms, []); assert.ok(asked.length - n <= 1, 'no room query for bad phone/email');
} catch (e) { problems.push(`helper: ${e.message}`); }

// ---- 2. the UI
const post = (o) => fetch(BASE + '/api/lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o) });
const lead = (id, name, phone, email) => ({ id, name, phone, email, consent: true, createdAt: '2026-12-06T10:00:00Z', updatedAt: '2026-12-06T10:00:00Z', room: 'Living room', choices: ['Floor: Marble'] });
check((await (await post(lead('s_20261206_hst01', 'Asha Rao', '9876543299', 'asha@example.com'))).json()).stored, 'lead not stored');
check((await (await post(lead('s_20261206_hst02', 'Gone Person', '9876543298', 'gone@example.com'))).json()).stored, 'lead 2 not stored');
const r401 = await fetch(BASE + '/api/admin/client-history', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
check(r401.status === 401, `client-history works without login (${r401.status})`);
const jpg = [readFileSync(ROOT + 'tests/fixtures/marble-photo.jpg'), readFileSync(ROOT + 'tests/fixtures/phone-photo.jpg')];

const b = await chromium.launch();
for (const [w, h] of [[1920, 1080], [1024, 768]]) {
  const tag = `${w}x${h}`;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h } });
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  let body = null;
  await p.route('**/api/admin/client-history', async (rt) => { body = rt.request().postDataJSON(); await rt.fulfill({ json: T }); });
  let k = 0; await p.route('**/mock-img/**', (rt) => rt.fulfill({ body: jpg[k++ % 2], contentType: 'image/jpeg' }));
  await p.goto(BASE + '/admin?view=canvas'); await (await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), p).fill('[data-testid=password]', PW); await p.click('[data-testid=login]');
  await p.waitForSelector('[data-testid=tab-leads]');
  if (w === 1920) check((await p.request.post(BASE + '/api/admin/leads-delete', { data: { ids: ['s_20261206_hst02'] } })).ok(), 'could not delete lead 2');
  await p.click('[data-testid=tab-leads]'); await p.waitForSelector('[data-testid=lead-row]');
  await p.waitForTimeout(400);
  const names = await p.$$eval('[data-testid=lead-row] td:nth-child(2) b', (e) => e.map((x) => x.textContent));
  check(names.includes('Asha Rao') && !names.includes('Gone Person'), `${tag}: rows ${JSON.stringify(names)} (deleted lead must stay hidden)`);
  await p.click('[data-testid=lead-row]:has-text("Asha Rao")');
  await p.waitForSelector('[data-testid=client-version]');
  check(body?.ids?.includes('s_20261206_hst01') && body?.phone === '9876543299', `${tag}: request ${JSON.stringify(body)}`);
  const rooms = await p.$$eval('[data-testid=room-name]', (e) => e.map((x) => x.textContent));
  check(JSON.stringify(rooms) === JSON.stringify(['Living room (sample)', 'IMG_2041.jpg', 'Bedroom (sample)']), `${tag}: rooms ${JSON.stringify(rooms)}`);
  const first = p.locator('[data-testid=client-room]').first();
  const labels = await first.locator('[data-testid=version-label]').allTextContents();
  check(labels.join() === 'V1 · original,V2,V3,V4,V5', `${tag}: labels ${labels}`);
  check((await first.locator('[data-testid=client-version]').nth(0).locator('[data-testid=original-tag]').count()) === 1, `${tag}: V1 not marked original`);
  check((await first.locator('[data-testid=client-version]').nth(2).locator('[data-testid=quick-tag]').count()) === 1, `${tag}: V3 not marked quick preview`);
  const v3 = first.locator('[data-testid=client-version]').nth(3);
  const meta = await v3.locator('[data-testid=version-meta]').textContent();
  check(/gemini-2\.5-flash-image/.test(meta) && /12\.4s/.test(meta) && /\$0\.039/.test(meta), `${tag}: meta "${meta}"`);
  check(/Walls\s*→\s*Paint · Matt · Sage green/.test(await v3.textContent()), `${tag}: V3 changes`);
  check((await v3.locator('[data-testid=version-note]').textContent()).includes('Made again once'), `${tag}: note missing`);
  check(!(await v3.locator('[data-testid=version-prompt] pre').isVisible()), `${tag}: prompt not collapsed`);
  await v3.locator('[data-testid=version-prompt] summary').click();
  check(await v3.locator('pre:has-text("sage green matt paint")').isVisible(), `${tag}: prompt does not open`);
  check(/Failed/.test(await first.locator('[data-testid=client-version]').nth(4).textContent()), `${tag}: V5 failure not shown`);
  const over = await p.$eval('.client-panel', (e) => e.scrollWidth - e.clientWidth);
  check(over <= 1, `${tag}: panel scrolls sideways by ${over}px`);
  if (w === 1920) await p.screenshot({ path: ROOT + 'test-output/admin-36-history-timeline.png' });
  // big view of V3: before = V1 (V2 is a quick preview without a picture)
  await v3.locator('[data-testid=version-img]').click();
  await p.waitForSelector('[data-testid=lightbox]');
  const lb = await p.textContent('[data-testid=lightbox]');
  check(/before: V2 · after: V4/.test(lb), `${tag}: lightbox compares "${lb.slice(0, 120)}"`);
  check(await p.locator('[data-testid=lb-slider]').isVisible(), `${tag}: no slider`);
  await p.fill('[data-testid=lb-range]', '20');
  check(/inset\(0(px)? 0(px)? 0(px)? 20%\)/.test(await p.$eval('.cb-after', (e) => e.style.clipPath)), `${tag}: slider does not move`);
  const box = await p.locator('[data-testid=lb-slider]').boundingBox();
  check(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= w + 1 && box.y + box.height <= h + 1, `${tag}: slider off screen ${JSON.stringify(box)}`);
  if (w === 1920) await p.screenshot({ path: ROOT + 'test-output/admin-36-history-slider.png' });
  await p.click('[data-testid=lb-mode-side]');
  check((await p.locator('[data-testid=lb-side] img').count()) === 2, `${tag}: side by side`);
  if (w === 1024) await p.screenshot({ path: ROOT + 'test-output/admin-36-history-side-1024.png' });
  // V1 of the room: before = the room photo
  await p.keyboard.press('ArrowLeft');
  check(/after: V2/.test(await p.textContent('[data-testid=lightbox]')), `${tag}: ← to V2`);
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  check(!(await p.locator('[data-testid=lightbox]').count()) && (await p.locator('[data-testid=client-panel]').count()) === 1, `${tag}: Esc should close only the big view`);
  await ctx.close();
}
await b.close();
console.log(problems.length ? `${problems.length} problems:\n✗ ${problems.join('\n✗ ')}` : 'admin-history: all passed');
if (problems.length) process.exitCode = 1;
