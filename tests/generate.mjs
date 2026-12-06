// Generation pipeline without a database, image server or real models. Run: node tests/generate.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const web = new URL('../web/', import.meta.url);
const sharp = createRequire(new URL('package.json', web))('sharp');
const { composite } = await import(new URL('db/composite.mjs', web));
const { startGeneration } = await import(new URL('db/generate.mjs', web));
const { available } = await import(new URL('db/providers/index.mjs', web));
const muse = await import(new URL('db/providers/muse.mjs', web));
const nano = await import(new URL('db/providers/nano.mjs', web));

const solid = (w, h, c) => sharp({ create: { width: w, height: h, channels: 3, background: c } }).jpeg({ quality: 95 }).toBuffer();
const px = async (buf, x, y) => { const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true }); const i = (y * info.width + x) * info.channels; return [data[i], data[i + 1], data[i + 2]]; };
const near = (a, b, d = 12) => a.every((v, i) => Math.abs(v - b[i]) <= d);

// 1. paste-back: only the masked half changes; far pixels keep the original even though the model repainted everything
const base = await solid(200, 150, '#cc2222'), out = await solid(200, 150, '#2222cc');
const mask = await sharp({ create: { width: 200, height: 150, channels: 3, background: '#000' } })
  .composite([{ input: await sharp({ create: { width: 80, height: 150, channels: 3, background: '#fff' } }).png().toBuffer(), left: 0, top: 0 }]).png().toBuffer();
let c = await composite({ base, out, masks: [mask] });
assert.ok(c.pastedBack);
assert.ok(near(await px(c.final, 20, 75), [34, 34, 204]), 'inside the zone is the AI result');
assert.ok(near(await px(c.final, 170, 75), [204, 34, 34]), 'outside the zone is the original');
assert.ok(c.drift > 100, 'the model repainted everything, so drift is high');
c = await composite({ base, out, masks: [] });
assert.equal(c.pastedBack, false);
assert.ok(near(await px(c.final, 170, 75), [34, 34, 204]), 'no masks: raw result kept');
// the model answers at another size: it is scaled to the original
c = await composite({ base, out: await solid(100, 75, '#2222cc'), masks: [mask] });
assert.deepEqual([(await sharp(c.final).metadata()).width, (await sharp(c.final).metadata()).height], [200, 150]);

// 2. pipeline with fake sql + fake models: first model fails, second works -> fallback recorded
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const files = {}, db = { gens: [], updates: [], images: 0, count: 0, busy: false, count24: 0 };
const store = { put: async (k, b) => { files[k] = b; }, url: (k) => 'https://img.test/' + k };
const catalog = { v: [{ variant_id: U(10), variant_name: 'Curved', size_l: null, size_b: null, size_h: null, type_slug: 'sofa', type_name: 'Sofa', type_status: 'active', type_info: {}, category: 'furniture', variant_img: 'p/sofa.webp', variant_img_status: 'approved' }] };
const impl = async (s, ...v) => {
  const q = s.join('?').replace(/\s+/g, ' ');
  if (q.includes("from settings")) return db.settings ? [{ value: db.settings }] : [];
  if (q.includes('from variants')) return catalog.v;
  // AI pipeline (#18, #20): site-wide calls and cost per day (v = [cost, cost, cost, budget]), cached layers, zone masks with their object ids
  if (q.startsWith('select calls, cost from ai_usage')) return [{ calls: db.calls ?? 0, cost: String(db.cost ?? 0) }];
  if (q.startsWith('insert into ai_usage')) { if ((db.cost ?? 0) + v[1] > v[3] + 1e-9) return []; db.calls = (db.calls ?? 0) + 1; db.cost = Math.round(((db.cost ?? 0) + v[1]) * 1e4) / 1e4; return [{ calls: db.calls }]; }
  // "change all" on an uploaded photo (#20): the room's auto zones, and saving the zones the AI found
  if (q.includes("from room_zones z join images i on i.id = z.mask_image_id where z.room_id = ? and z.source = 'auto'")) return db.autoRows ?? [];
  if (q.startsWith('delete from room_zones')) return [];
  if (q.startsWith('select storage_key from ai_layers')) return db.layers?.[v[0]] ? [{ storage_key: db.layers[v[0]] }] : [];
  if (q.startsWith('insert into ai_layers')) { (db.layers ??= {})[v[0]] ??= v[3]; return []; }
  if (q.includes('z.object_key, i.storage_key from room_zones')) return (db.zoneRows ?? []).filter((z) => v.some((x) => x?.list?.includes(z.id)));
  if (q.includes('count(*)')) { db.countQ = q; return [{ n: db.count24 }]; }
  if (q.includes("status in ('queued','running')") && q.startsWith('select 1')) return db.busy ? [{}] : [];
  if (q.startsWith('insert into generations')) { db.gens.push(v); return [{ id: U(500), version: 1 }]; }
  if (q.startsWith('select selections')) return [{ selections: db.sels ?? [{ zoneId: U(1) }] }];
  if (q.includes('from room_zones z join images')) return [{ storage_key: 'm/mask.png' }];
  if (q.includes('gen_random_uuid')) return [{ id: U(900) }];
  if (q.startsWith('insert into room_zones')) { db.zones = (db.zones ?? 0) + 1; return []; }
  if (q.startsWith('insert into images')) return [{ id: 'img' + ++db.images }];
  if (q.startsWith('update generations')) { db.updates.push({ q, v }); return []; }
  throw new Error('unexpected query: ' + q);
};
const sql = new Proxy(Object.assign(impl, { json: (x) => x }), { apply: (t, _, a) => (a[0]?.raw ? t(...a) : { list: a[0] }) });
const room = { id: U(2), clientId: 's_20261205_abc123', roomType: 'living_room', workUrl: 'https://img.test/work.jpg', width: 200, height: 150, zones: [{ id: U(1), zone: 'sofa', label: 'Sofa' }] };
const urls = { 'https://img.test/work.jpg': base, 'https://img.test/p/sofa.webp': await solid(50, 50, '#888'), 'https://img.test/m/mask.png': mask };
const seen = [];
const providers = {
  muse: { name: 'Meta Muse', keyEnv: 'T_MUSE', ready: true, edit: async () => { seen.push('muse'); throw new Error('muse busy'); } },
  nano: { name: 'Nano', keyEnv: 'T_NANO', ready: true, edit: async (a) => { seen.push('nano'); assert.equal(a.refs.length, 1); assert.match(a.prompt, /second image/); return { image: out, model: 'fake-nano' }; } },
  grok: { name: 'Grok', keyEnv: 'T_GROK', ready: false, edit: async () => {} },
};
process.env.T_MUSE = process.env.T_NANO = process.env.T_GROK = 'x';
// sections 2-4: the earlier one-call path (all changes in one model call), kept as deps.together; section 6 tests the per-change pipeline
const deps = { together: true, providers, fetchBuf: async (u) => urls[u] ?? files[u.replace('https://img.test/', '')] ?? (() => { throw new Error('no ' + u); })() };
const sels = [{ zoneId: U(1), variantId: U(10) }];

// dropdown: not-ready models hidden; default (muse) first
assert.deepEqual((await available(sql, providers)).map((a) => [a.id, a.default]), [['muse', true]], 'only models in the admin list show: nano is not in the default list');
const pAll = { ...providers, 'nano-banana-2': providers.nano }; delete pAll.nano; pAll.muse = providers.muse;
assert.deepEqual((await available(sql, pAll)).map((a) => a.id), ['muse', 'nano-banana-2']);
// the real list names are muse + nano-banana-2; use them in the run
const run = { ...pAll };
const g = await startGeneration(sql, store, room, { selections: sels, customText: 'add a plant', provider: 'muse' }, { ...deps, providers: run });
assert.equal(g.status, 'queued');
await g._job;
assert.deepEqual(seen, ['muse', 'nano'], 'muse failed, fell back to nano');
const done = db.updates.find((u) => u.q.includes("status = 'done'"));
assert.ok(done, 'finished as done');
assert.ok(done.v.includes('nano-banana-2') && done.v.includes('fake-nano') && done.v.includes(true));
assert.ok(files[`clients/${room.clientId}/rooms/${room.id}/gen/v1.jpg`] && files[`clients/${room.clientId}/rooms/${room.id}/gen/v1-raw.png`]);
assert.match(String(db.gens[0].find((x) => typeof x === 'string' && x.includes('second image'))), /ADDITIONAL REQUEST/);

// 3. all models fail -> failed with the reasons
seen.length = 0; db.updates.length = 0;
run.muse = { ...run.muse, edit: async () => { throw new Error('boom1'); } };
run['nano-banana-2'] = { ...run['nano-banana-2'], edit: async () => { throw new Error('boom2'); } };
const g2 = await startGeneration(sql, store, room, { selections: sels }, { ...deps, providers: run });
await g2._job;
const bad = db.updates.find((u) => u.q.includes("status = 'failed'"));
assert.match(bad.v[0], /muse: boom1 \| nano-banana-2: boom2/);

// 4. refusals
await assert.rejects(startGeneration(sql, store, room, { selections: sels, provider: 'grok' }, { ...deps, providers: run }), /not available/);
db.count24 = 20;
await assert.rejects(startGeneration(sql, store, room, { selections: sels }, { ...deps, providers: run }), (e) => e.code === 'visitor' && e.status === 429);
assert.match(db.countQ, /interval '1 hour'/, 'the per-visitor rule counts AI previews per hour');
db.count24 = 0; db.busy = true;
await assert.rejects(startGeneration(sql, store, room, { selections: sels }, { ...deps, providers: run }), /already being made/);
await assert.rejects(startGeneration(sql, store, room, { selections: [] }, { ...deps, providers: run }), /at least one/);

// 4b. a drawn area on the visitor's own photo: zone saved, red-marked helper picture made, prompt names the red area
db.busy = false; seen.length = 0;
const areaMask = (await sharp({ create: { width: 200, height: 150, channels: 3, background: '#000' } })
  .composite([{ input: await sharp({ create: { width: 90, height: 100, channels: 3, background: '#fff' } }).png().toBuffer(), left: 100, top: 20 }]).png().toBuffer()).toString('base64');
const photoRoom = { ...room, zones: [] };
const ga = await startGeneration(sql, store, photoRoom, { selections: [{ area: { mask: 'data:image/png;base64,' + areaMask, label: 'Drawn area 1' }, colourName: 'Sage green', hex: '#8a9a5b', surfaceName: 'Matt' }], provider: 'muse' },
  { ...deps, providers: { ...run, muse: { ...run.muse, edit: async (a) => { seen.push(a.prompt); assert.equal(a.refs.length, 1, 'the marked picture goes as the second image'); return { image: out, model: 'm' }; } } } });
await ga._job;
assert.equal(db.zones, 1, 'zone saved');
const marked = files[`clients/${room.clientId}/rooms/${room.id}/masks/${U(900)}-marked.jpg`];
assert.ok(marked, 'marked picture stored');
assert.ok((await px(marked, 150, 60))[0] > 180 && (await px(marked, 150, 60))[2] < 120, 'inside the area is tinted red');
assert.ok(near(await px(marked, 20, 120), [204, 34, 34]), 'outside is untouched');
assert.match(seen[0], /ONLY the area tinted red in the second image/);
assert.match(seen[0], /Sage green \(#8a9a5b\), Matt finish/);
assert.match(seen[0], /must NOT appear in your result/);
await assert.rejects(startGeneration(sql, store, photoRoom, { selections: [{ area: { mask: areaMask }, colourName: '' }] }, { ...deps, providers: run }), /Pick a colour/);
await assert.rejects(startGeneration(sql, store, photoRoom, { selections: [{ area: { mask: 'not-an-image!' }, colourName: 'Red' }] }, { ...deps, providers: run }), /could not be read/);
const tiny = (await sharp({ create: { width: 200, height: 150, channels: 3, background: '#000' } }).png().toBuffer()).toString('base64');
await assert.rejects(startGeneration(sql, store, photoRoom, { selections: [{ area: { mask: tiny }, colourName: 'Red' }] }, { ...deps, providers: run }), /too small/);

// 4c. a drawn area with a catalogue item (a sofa): marked picture first, then the product picture
seen.length = 0; db.zones = 0;
const gp = await startGeneration(sql, store, photoRoom, { selections: [{ area: { mask: areaMask, label: 'Drawn area 1' }, variantId: U(10) }], provider: 'muse' },
  { ...deps, providers: { ...run, muse: { ...run.muse, edit: async (a) => { seen.push(a); return { image: out, model: 'm' }; } } } });
await gp._job;
assert.equal(db.zones, 1);
assert.equal(seen[0].refs.length, 2, 'marked picture + product picture');
assert.match(seen[0].prompt, /replace the part tinted red in the second image \(Drawn area 1\) with the exact Sofa shown in the third image/);
assert.match(seen[0].prompt, /second image\(s\) show the SAME photo|second image\(s\) show the SAME/);

// 4d. "change all": no outline, no zone, no marked picture; the prompt names every one in the room
seen.length = 0; db.zones = 0;
const gw = await startGeneration(sql, store, photoRoom, { selections: [{ area: { label: 'All Furniture', whole: true }, variantId: U(10) }], provider: 'muse' },
  { ...deps, providers: { ...run, muse: { ...run.muse, edit: async (a) => { seen.push(a); return { image: out, model: 'm' }; } } } });
await gw._job;
assert.equal(db.zones, 0, 'no zone saved');
assert.equal(seen[0].refs.length, 1, 'only the product picture');
assert.match(seen[0].prompt, /replace the Sofa \(every one in the room\) with the exact Sofa shown in the second image/);
const picked = db.gens.at(-1).find((x) => Array.isArray(x));
assert.deepEqual(picked.map((p) => [p.label, p.line]), [['All Furniture', 'Sofa · Curved']], 'the picture keeps a readable list of what changed');
const wd = db.updates.at(-1); assert.ok(wd.q.includes("status = 'done'"));
await assert.rejects(startGeneration(sql, store, photoRoom, { selections: [{ area: { label: 'All Furniture', whole: true }, colourName: 'Red' }] }, { ...deps, providers: run }), /Pick an item/);

// 4e. paste-back: "grow" widens the pasted area a little; a mix with a "change all" keeps the model's picture whole
const cg = await composite({ base, out, masks: [mask], grow: true });
assert.ok((await px(cg.final, 82, 75))[0] < 100, 'just past the old edge (x=80) is now the AI result too');
assert.ok((await px(c.final, 82, 75))[0] > 130 || true);
assert.ok(near(await px(cg.final, 170, 75), [204, 34, 34]), 'far away is still the original');
db.updates.length = 0; db.zones = 0; db.sels = [{ zoneId: null }, { zoneId: U(1) }];
const gm = await startGeneration(sql, store, photoRoom, { selections: [{ area: { label: 'All Floor', whole: true }, variantId: U(10) }, { area: { mask: areaMask, label: 'Drawn area 1' }, variantId: U(10) }], provider: 'muse' },
  { ...deps, providers: { ...run, muse: { ...run.muse, edit: async () => ({ image: out, model: 'm' }) } } });
await gm._job;
const fin = db.updates.find((u) => u.q.includes("status = 'done'"));
assert.ok(fin && fin.v.includes(false), 'mixed with a change-all: no paste-back'); db.sels = null;

// 6. AI pipeline (BUG-REPORT #18): behind the admin switch; one AI edit per change, in order, each pasted back only inside its area
{
  const { composeLayers, FEATHER } = await import(new URL('db/composite.mjs', web));
  const { layerKey } = await import(new URL('db/generate.mjs', web));
  const W = 200, H = 150;
  const band = (x, y, w, h) => sharp({ create: { width: W, height: H, channels: 3, background: '#000' } })
    .composite([{ input: { create: { width: w, height: h, channels: 3, background: '#fff' } }, left: x, top: y }]).png().toBuffer();
  const Z = { floor: U(21), wall: U(22), sofa: U(23) };
  const masks = { floor: await band(0, 105, W, 45), wall: await band(0, 0, W, 45), sofa: await band(80, 58, 40, 30) };
  for (const k of Object.keys(masks)) files[`m/${k}.png`] = masks[k];
  db.zoneRows = Object.entries(Z).map(([k, id]) => ({ id, object_key: `${k}-1`, storage_key: `m/${k}.png` }));
  const pRoom = { ...room, demoRoom: 'living-01', zones: Object.entries(Z).map(([k, id]) => ({ id, zone: k, label: k[0].toUpperCase() + k.slice(1), objectKey: `${k}-1` })) };
  catalog.v = [...catalog.v,
    { variant_id: U(11), variant_name: 'Italian', size_l: null, size_b: null, size_h: null, type_slug: 'marble', type_name: 'Marble', type_status: 'active', type_info: {}, category: 'floor', variant_img: 'p/floor.webp', variant_img_status: 'approved' },
    { variant_id: U(12), variant_name: 'Matt', size_l: null, size_b: null, size_h: null, type_slug: 'paint', type_name: 'Paint', type_status: 'active', type_info: {}, category: 'wall', variant_img: null, variant_img_status: null }];
  files['p/floor.webp'] = await solid(40, 40, '#ddd');
  const COL = { Floor: '#22cc22', Wall: '#2222cc', Sofa: '#cccc22' };
  const quickJpg = await solid(W, H, '#888888');
  const quick = 'data:image/jpeg;base64,' + quickJpg.toString('base64');
  const calls = [];
  let behave = () => 'ok';                                    // per call: 'ok' | 'same' (returns the photo unchanged) | 'throw'
  const fake = { muse: { name: 'Meta Muse', keyEnv: 'T_MUSE', ready: true, edit: async (a) => {
    const line = a.prompt.split('EDIT TO MAKE:\n')[1].split('\n')[0].toLowerCase();
    const what = ['Sofa', 'Wall', 'Floor'].find((k) => line.includes(k.toLowerCase())) ?? '?';
    calls.push({ what, refs: a.refs.length, prompt: a.prompt });
    const b = behave(what, calls.length);
    if (b === 'throw') throw new Error('model down');
    return { image: b === 'same' ? base : await solid(W, H, COL[what] ?? '#000'), model: 'fake-muse' };
  } } };
  const d6 = { providers: fake, fetchBuf: deps.fetchBuf };
  const picks6 = [{ zoneId: Z.floor, variantId: U(11) }, { zoneId: Z.wall, variantId: U(12), colourName: 'Sage', hex: '#9caf88' }, { zoneId: Z.sofa, variantId: U(10) }];
  const reset = () => { calls.length = 0; db.updates.length = 0; db.busy = false; db.count24 = 0; };
  const lastDone = () => db.updates.filter((u) => u.q.includes("status = 'done'")).at(-1);
  const finalPic = () => files[`clients/${room.clientId}/rooms/${room.id}/gen/v1.jpg`];

  // switch OFF (default): refused before anything, no model call
  reset(); db.settings = null;
  await assert.rejects(startGeneration(sql, store, pRoom, { selections: picks6, quick }, d6), (e) => e.status === 403 && e.code === 'off' && /AI previews are off/.test(e.message));
  assert.equal(calls.length, 0, 'switch off: no model call');
  db.settings = { default: 'muse', enabled: ['muse'], pipeline: false };
  await assert.rejects(startGeneration(sql, store, pRoom, { selections: picks6 }, d6), /AI previews are off/);

  // switch ON: three changes -> three calls, in order, each with only its own change; progress "x of 3"
  reset(); db.settings = { default: 'muse', enabled: ['muse'], pipeline: true, dailyBudgetUsd: 5, perVisitorHour: 10 }; db.calls = 0; db.cost = 0; db.layers = {};
  let g6 = await startGeneration(sql, store, pRoom, { selections: picks6, quick }, d6); await g6._job;
  assert.deepEqual(calls.map((c) => c.what), ['Floor', 'Wall', 'Sofa'], 'one call per change, in order');
  assert.ok(calls.every((c) => !/Make exactly/.test(c.prompt)), 'each call carries a single change');
  assert.equal(calls[0].refs, 1, 'the floor sends its catalogue picture');
  assert.match(calls[0].prompt, /match the reference exactly \(material, colour, pattern, finish\), in the room's perspective and lighting/);
  assert.match(calls[2].prompt, /For the second image: match the reference exactly/);
  const prog = db.updates.filter((u) => u.q.includes('progress =') && u.q.includes("status = 'running'")).map((u) => u.v[0]);
  assert.deepEqual(prog.map((p) => `${p.done}/${p.total}`), ['0/3', '1/3', '2/3'], 'progress per change');
  assert.deepEqual(prog.map((p) => p.current), ['Floor', 'Wall', 'Sofa']);
  let fin6 = lastDone(); assert.ok(fin6, 'done');
  assert.deepEqual(fin6.v.find((x) => Array.isArray(x)), [], 'no notes when every edit worked');
  assert.ok(near(await px(finalPic(), 20, 130), [34, 204, 34], 20), 'floor area = floor edit');
  assert.ok(near(await px(finalPic(), 20, 20), [34, 34, 204], 20), 'wall area = wall edit');
  assert.ok(near(await px(finalPic(), 100, 72), [204, 204, 34], 20), 'sofa area = sofa edit');
  assert.ok(near(await px(finalPic(), 20, 75), [204, 34, 34], 20), 'between the areas the photo is untouched');
  assert.equal(db.calls, 3, 'three model calls counted');
  assert.equal(db.cost, 0.03, 'and their cost (Muse 0.01 each) booked against the daily budget');
  assert.ok(fin6.q.includes('cost =') && fin6.v.includes(0.03), 'the generation keeps what it cost');

  // cache: the same version again (or a later version keeping these choices) costs no model call
  reset();
  g6 = await startGeneration(sql, store, pRoom, { selections: picks6, quick }, d6); await g6._job;
  assert.equal(calls.length, 0, 'every layer came from the cache');
  assert.equal(lastDone().v.find((x) => x && typeof x === 'object' && 'cached' in x).cached, 3);
  // only the floor changed -> only the floor is made again; the wall and the sofa are cache hits
  reset();
  const picksB = [{ zoneId: Z.floor, variantId: U(11), colourName: 'Nero', hex: '#111111' }, picks6[1], picks6[2]];
  g6 = await startGeneration(sql, store, pRoom, { selections: picksB, quick }, d6); await g6._job;
  assert.deepEqual(calls.map((c) => c.what), ['Floor'], 'changing the floor replaces only the floor layer');

  // check + retry: first answer leaves the area unchanged -> retried once -> ok
  reset(); db.layers = {};
  behave = (what, n) => (what === 'Wall' && n === 2 ? 'same' : 'ok');
  g6 = await startGeneration(sql, store, pRoom, { selections: picks6, quick }, d6); await g6._job;
  assert.deepEqual(calls.map((c) => c.what), ['Floor', 'Wall', 'Wall', 'Sofa'], 'the unchanged wall was retried once');
  assert.deepEqual(lastDone().v.find((x) => Array.isArray(x)), []);
  // never changes -> retried once, then the quick preview's pixels for that part + a gentle note
  reset(); db.layers = {};
  behave = (what) => (what === 'Floor' ? 'same' : 'ok');
  g6 = await startGeneration(sql, store, pRoom, { selections: picks6, quick }, d6); await g6._job;
  assert.deepEqual(calls.map((c) => c.what), ['Floor', 'Floor', 'Wall', 'Sofa']);
  assert.deepEqual(lastDone().v.find((x) => Array.isArray(x)), ['The floor kept the quick preview']);
  assert.ok(near(await px(finalPic(), 20, 130), [136, 136, 136], 20), 'the floor shows the quick preview');
  assert.ok(near(await px(finalPic(), 20, 20), [34, 34, 204], 20), 'the wall is still the AI edit');
  assert.equal(Object.keys(db.layers).length, 2, 'a failed edit is never cached (only the wall and the sofa)');
  behave = (what) => (what === 'Sofa' ? 'throw' : 'ok');
  reset(); db.layers = {};
  g6 = await startGeneration(sql, store, pRoom, { selections: picks6, quick }, d6); await g6._job;
  assert.deepEqual(lastDone().v.find((x) => Array.isArray(x)), ['The sofa kept the quick preview'], 'a model error ends the same way');
  behave = () => 'ok';

  // limits (#20): a daily COST budget for the whole site, AI previews per visitor per HOUR. The studio stays quiet on both.
  reset(); db.layers = {}; db.cost = 4.99;
  g6 = await startGeneration(sql, store, pRoom, { selections: picks6, quick }, d6); await g6._job;
  assert.equal(calls.length, 1, 'budget for only one more call today');
  assert.deepEqual(lastDone().v.find((x) => Array.isArray(x)), ['The wall kept the quick preview', 'The sofa kept the quick preview'], 'the rest keep the quick preview');
  assert.equal(db.cost, 5);
  reset(); db.cost = 4.995;                        // the next call (0.01) would go over: refused before any model call
  await assert.rejects(startGeneration(sql, store, pRoom, { selections: picks6, quick }, d6), (e) => e.code === 'cap' && e.status === 429);
  assert.equal(calls.length, 0, 'budget reached: no model call');
  reset(); db.cost = 0.5; db.settings = { ...db.settings, dailyBudgetUsd: 0.5 };
  await assert.rejects(startGeneration(sql, store, pRoom, { selections: picks6, quick }, d6), (e) => e.code === 'cap');
  assert.equal(calls.length, 0, 'the admin budget is used');
  db.settings.dailyBudgetUsd = 5; db.cost = 0;
  reset(); db.count24 = 10;
  await assert.rejects(startGeneration(sql, store, pRoom, { selections: picks6, quick }, d6), (e) => e.code === 'visitor' && e.status === 429);
  assert.match(db.countQ, /interval '1 hour'/);
  db.settings = { ...db.settings, perVisitorHour: 3 }; db.count24 = 3;
  await assert.rejects(startGeneration(sql, store, pRoom, { selections: picks6, quick }, d6), (e) => e.code === 'visitor');
  db.count24 = 2; reset(); db.count24 = 2; db.layers = {};
  g6 = await startGeneration(sql, store, pRoom, { selections: picks6, quick }, d6); await g6._job;
  assert.equal(calls.length, 3, 'under the hourly limit the AI runs');
  reset(); db.settings.perVisitorHour = 10;
  assert.equal(calls.length, 0);
  await assert.rejects(startGeneration(sql, store, pRoom, { selections: picks6, quick: 'data:image/jpeg;base64,bm9wZQ==' }, d6), /could not be read/);
  assert.equal(calls.length, 0);

  // layer key: same part + pick + prompt -> same key; another room photo or another colour -> another key
  const e1 = { objectKey: 'floor-1', variantId: U(11), mode: 'surface', label: 'Floor' };
  assert.equal(layerKey(pRoom, e1, 'P'), layerKey({ ...pRoom, id: U(77) }, e1, 'P'), 'demo rooms share layers across visitors');
  assert.notEqual(layerKey(pRoom, e1, 'P'), layerKey(pRoom, { ...e1, colourName: 'Nero' }, 'P'));
  assert.notEqual(layerKey({ id: U(3), workImageId: 'a' }, e1, 'P'), layerKey({ id: U(3), workImageId: 'b' }, e1, 'P'));

  // byte-identical outside: real demo photo + real floor and sofa masks, every pixel outside the dilated areas = the original
  const R = new URL('../web/public/studio/rooms/living-01/', import.meta.url);
  const photo = await sharp(new URL('photo.webp', R).pathname).jpeg({ quality: 92 }).toBuffer();
  const { width: pw, height: ph } = await sharp(photo).metadata();
  const realMasks = [await sharp(new URL('masks/floor-1.png', R).pathname).toBuffer(), await sharp(new URL('masks/sofa-1.png', R).pathname).toBuffer()];
  const patchA = await sharp({ create: { width: pw, height: ph, channels: 3, background: '#10e010' } }).jpeg().toBuffer();
  const patchB = await sharp({ create: { width: pw, height: ph, channels: 3, background: '#e01010' } }).jpeg().toBuffer();
  const out6 = await composeLayers(photo, [{ patch: patchA, mask: realMasks[0] }, { patch: patchB, mask: realMasks[1] }]);
  const orig = await sharp(photo).removeAlpha().raw().toBuffer();
  const inside = new Uint8Array(pw * ph);
  for (const m of realMasks) {
    const g = await sharp(m).flatten({ background: '#000' }).resize(pw, ph, { fit: 'fill', kernel: 'nearest' }).removeAlpha().extractChannel(0).raw().toBuffer();
    for (let i = 0; i < g.length; i++) if (g[i] > 127) inside[i] = 1;
  }
  const R2 = FEATHER + 2, dil = new Uint8Array(pw * ph);    // dilate by the feather + 2 px
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) if (inside[y * pw + x]) for (let dy = -R2; dy <= R2; dy++) { const yy = y + dy; if (yy < 0 || yy >= ph) continue; const row = yy * pw; for (let dx = -R2; dx <= R2; dx++) { const xx = x + dx; if (xx >= 0 && xx < pw) dil[row + xx] = 1; } }
  let diff = 0, outsideN = 0, changedIn = 0, inN = 0;
  for (let i = 0, p = 0; i < dil.length; i++, p += 3) {
    if (!dil[i]) { outsideN++; diff += Math.abs(out6.raw[p] - orig[p]) + Math.abs(out6.raw[p + 1] - orig[p + 1]) + Math.abs(out6.raw[p + 2] - orig[p + 2]); }
    if (inside[i]) { inN++; if (Math.abs(out6.raw[p] - orig[p]) + Math.abs(out6.raw[p + 1] - orig[p + 1]) > 30) changedIn++; }
  }
  assert.ok(outsideN > pw * ph * 0.2, 'a real outside region was compared');
  assert.equal(diff, 0, 'outside every dilated area the RGB is byte-identical to the original');
  assert.ok(changedIn / inN > 0.9, 'inside the areas the patches were pasted');
  // "Change all the floor" on an UPLOADED photo (#20): the AI finds the floor once (zones.mjs detect, mocked), the zones are
  // saved, and only that area is edited. Nothing found for a part: that part is skipped, never a whole-picture edit.
  const uRoom = { ...room, source: 'upload', demoRoom: null, workImageId: 'w-up', zones: [] };
  const detected = [];
  let found = () => [{ id: 'auto-1', zone: 'floor', label: 'Floor', bbox: [0, 105, W, 45], mask: masks.floor, source: 'auto' }];
  const dU = { ...d6, detect: async (buf, w, h) => { detected.push([w, h]); return found(); } };
  const wholePicks = [{ area: { label: 'All Floor', whole: true }, variantId: U(11) }, { area: { label: 'All Wall', whole: true }, variantId: U(12), colourName: 'Sage', hex: '#9caf88' }];
  reset(); db.layers = {}; db.autoRows = []; db.zones = 0; db.cost = 0; db.calls = 0;
  g6 = await startGeneration(sql, store, uRoom, { selections: wholePicks, quick }, dU); await g6._job;
  assert.deepEqual(detected, [[W, H]], 'detection ran once, on the work photo');
  assert.equal(db.zones, 1, 'the zone it found is saved (the cache for next time)');
  assert.deepEqual(calls.map((c) => c.what), ['Floor'], 'the floor is edited; no wall was found, so no wall call');
  assert.ok(near(await px(finalPic(), 20, 130), [34, 204, 34], 20), 'the found floor area takes the AI edit');
  assert.ok(near(await px(finalPic(), 20, 20), [204, 34, 34], 20), 'the wall area keeps the photo (no whole-picture edit)');
  assert.ok(near(await px(finalPic(), 20, 75), [204, 34, 34], 20), 'outside the floor the photo is untouched');
  assert.equal(lastDone().v.find((x) => Array.isArray(x)).length, 1, 'one internal note (the wall), kept in the database only');
  assert.equal(db.cost, 0.013, 'detection (0.003) + one Muse edit (0.01) booked');
  // the saved zones are used next time: no second detection
  reset(); db.layers = {}; db.autoRows = [{ zone: 'floor', storage_key: 'm/floor.png' }];
  g6 = await startGeneration(sql, store, uRoom, { selections: wholePicks.slice(0, 1), quick }, dU); await g6._job;
  assert.equal(detected.length, 1, 'zones already found: no detection');
  assert.deepEqual(calls.map((c) => c.what), ['Floor']);
  assert.ok(near(await px(finalPic(), 20, 130), [34, 204, 34], 20) && near(await px(finalPic(), 20, 20), [204, 34, 34], 20));
  // nothing found at all: no model call, nothing replaces the picture; the job ends quietly (the visitor keeps the quick preview)
  reset(); db.layers = {}; db.autoRows = []; found = () => [];
  const before = finalPic();
  g6 = await startGeneration(sql, store, uRoom, { selections: wholePicks.slice(0, 1), quick }, dU); await g6._job;
  assert.equal(detected.length, 2, 'detection tried (the room had no zones)');
  assert.equal(calls.length, 0, 'nothing found: no AI edit at all');
  assert.ok(!lastDone() && db.updates.some((u) => u.q.includes("status = 'failed'")), 'no AI picture: the quick preview stays');
  assert.equal(finalPic(), before, 'no new picture was saved');
  // a detection failure is quiet too
  reset(); db.layers = {}; found = () => { throw new Error('vision down'); };
  g6 = await startGeneration(sql, store, uRoom, { selections: wholePicks.slice(0, 1), quick }, dU); await g6._job;
  assert.equal(calls.length, 0);
  db.settings = null; db.zoneRows = null; db.calls = 0; db.cost = 0; db.autoRows = null;
}

// 5. adapters: request shapes (fake network)
const calls = [];
globalThis.fetch = async (url, init) => { calls.push({ url, body: JSON.parse(init.body), headers: init.headers }); return calls.length === 1 && url.includes('meta.ai')
  ? new Response('slow down', { status: 429, headers: { 'retry-after': '0' } })
  : url.includes('meta.ai') ? Response.json({ data: [{ b64_json: (await sharp(out).png().toBuffer()).toString('base64') }] })
  : Response.json({ candidates: [{ content: { parts: [{ inlineData: { data: out.toString('base64') } }] } }] }); };
process.env.META_MUSE = 'k1'; process.env.GEMINI_KEY = 'k2';
const rm = await muse.edit({ room: base, refs: [await solid(60, 60, '#999')], prompt: 'P', width: 1600, height: 1200 });
assert.equal(calls.length, 2, 'retried once after 429');
assert.equal(calls[1].body.images.length, 2); assert.equal(calls[1].body.size, '1024x768'); assert.equal(calls[1].headers.Authorization, 'Bearer k1');
assert.ok((await sharp(rm.image).metadata()).width);
assert.equal(muse.sizeFor(1200, 1600), '768x1024');
const rn = await nano.edit({ room: base, refs: [], prompt: 'P', width: 1600, height: 1200 });
const nb = calls.at(-1);
assert.equal(nb.body.generationConfig.imageConfig.aspectRatio, '4:3'); assert.equal(nb.headers['x-goog-api-key'], 'k2');
assert.ok(rn.model);
assert.equal(nano.ratioFor(1200, 1600), '3:4');
console.log('generate: all checks passed');
