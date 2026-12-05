// Zone detection parsing without the network. Run: node tests/zones.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const web = new URL('../web/', import.meta.url);
const sharp = createRequire(new URL('package.json', web))('sharp');
const { parseJson, parseDetections, detect } = await import(new URL('db/zones.mjs', web));

const W = 400, H = 300;
// a model "mask" is a PNG covering only its box; here: fully white
const maskPng = async (w, h) => 'data:image/png;base64,' + (await sharp({ create: { width: w, height: h, channels: 3, background: '#fff' } }).png().toBuffer()).toString('base64');
// box_2d is [y0, x0, y1, x1] in 0-1000
const det = async (label, [y0, x0, y1, x1]) => ({ label, box_2d: [y0, x0, y1, x1], mask: await maskPng(Math.round((x1 - x0) * W / 1000), Math.round((y1 - y0) * H / 1000)) });

assert.deepEqual(parseJson('```json\n[{"label":"sofa"}]\n```'), [{ label: 'sofa' }]);
assert.deepEqual(parseJson('nothing here'), []);
assert.deepEqual(parseJson('[bad json'), []);

const zones = await parseDetections([
  await det('wall', [0, 0, 600, 500]), await det('wall', [0, 500, 600, 1000]),     // two wall pieces -> one zone
  await det('floor', [700, 0, 1000, 1000]),
  await det('Sofa', [400, 100, 800, 500]), await det('sofa', [450, 600, 700, 800]), // two sofas, bigger first
  await det('spaceship', [0, 0, 500, 500]),                                         // not in the list: dropped
  await det('armchair', [0, 0, 5, 5]),                                              // too small: dropped
  { label: 'bed' },                                                                  // no box/mask: dropped
], W, H);

assert.deepEqual(zones.map((z) => z.label), ['Wall', 'Floor', 'Sofa', 'Sofa 2']);
assert.deepEqual(zones.map((z) => z.zone), ['wall', 'floor', 'sofa', 'sofa']);
const wall = zones[0];
assert.deepEqual(wall.bbox, [0, 0, W, 180], 'the two wall pieces are merged and cover the full width');
const { data, info } = await sharp(wall.mask).raw().toBuffer({ resolveWithObject: true });
assert.equal(info.width, W); assert.equal(info.height, H);
assert.equal(data[(50 * W + 10) * info.channels], 255, 'inside the wall is white');
assert.equal(data[(250 * W + 10) * info.channels], 0, 'the floor area is not wall');
assert.ok(zones.every((z) => z.source === 'auto' && /^auto-\d+$/.test(z.id)));

// detect(): fake network reply, and the no-key refusal
delete process.env.GEMINI_KEY;
await assert.rejects(detect(Buffer.from('x'), W, H), /not set up/);
process.env.GEMINI_KEY = 'k';
let sent;
const fakeFetch = async (url, init) => { sent = JSON.parse(init.body); return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify([await det('floor', [700, 0, 1000, 1000])]) }] } }] }); };
const got = await detect(Buffer.from('x'), W, H, fakeFetch);
assert.deepEqual(got.map((z) => z.label), ['Floor']);
assert.match(sent.contents[0].parts[0].text, /wall, floor, ceiling/);
await assert.rejects(detect(Buffer.from('x'), W, H, async () => new Response('no', { status: 500 })), /HTTP 500/);
console.log('zones: all checks passed');
