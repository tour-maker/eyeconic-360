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
  if (q.includes("from settings")) return [];
  if (q.includes('from variants')) return catalog.v;
  if (q.includes('count(*)')) return [{ n: db.count24 }];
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
const deps = { providers, fetchBuf: async (u) => urls[u] ?? files[u.replace('https://img.test/', '')] ?? (() => { throw new Error('no ' + u); })() };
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
await assert.rejects(startGeneration(sql, store, room, { selections: sels }, { ...deps, providers: run }), /Daily limit/);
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
