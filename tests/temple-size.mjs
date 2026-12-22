// A temple is drawn at its real size (often bigger than the outline round the old, smaller one) and pasted back well past the
// outline; other products keep the old "same footprint" rule. No database.   Run: node tests/temple-size.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const web = new URL('../web/', import.meta.url);
const sharp = createRequire(new URL('package.json', web))('sharp');
const { buildPrompt } = await import(new URL('db/prompt.mjs', web));
const { composite, scaleBox, cleanMask } = await import(new URL('db/composite.mjs', web));

const temple = { zoneId: 'z1', label: 'Drawn area 1', category: 'temples', typeSlug: 'own-temples', typeName: 'Corian temple', variantName: 'Mor pank', mode: 'product', refKey: 'previews/designo/x.webp', markKey: 'm.jpg' };
const sofa = { ...temple, category: 'furniture', typeName: 'Sofa' };
const t = buildPrompt({ edits: [temple] }).prompt, s = buildPrompt({ edits: [sofa] }).prompt;
assert.match(t, /REAL, natural size/); assert.match(t, /space for the new temple/); assert.doesNotMatch(t, /do not make it bigger or smaller/);
assert.match(s, /do not make it bigger or smaller/); assert.doesNotMatch(s, /REAL, natural size/);

// no outline drawn: the temple is swapped for the mandir already there, else placed on a free wall, at real size
const nm = buildPrompt({ edits: [{ ...temple, markKey: undefined, label: 'Corian temple (every one in the room)' }] }).prompt;
assert.match(nm, /already has a home temple \(mandir\), replace it completely/); assert.match(nm, /REAL, natural size/); assert.match(nm, /never crop/);
// paste-back: grey photo, white "AI picture", a small 20x20 outline in the middle of 200x200
const W = 200, base = await sharp({ create: { width: W, height: W, channels: 3, background: '#808080' } }).jpeg().toBuffer();
const out = await sharp({ create: { width: W, height: W, channels: 3, background: '#ffffff' } }).png().toBuffer();
const mask = await sharp({ create: { width: W, height: W, channels: 3, background: '#000' } }).composite([{ input: await sharp({ create: { width: 20, height: 20, channels: 3, background: '#fff' } }).png().toBuffer(), left: 90, top: 90 }]).png().toBuffer();
const px = async (img, x, y) => (await sharp(img).removeAlpha().raw().toBuffer())[(y * W + x) * 3];
const plain = (await composite({ base, out, masks: [mask] })).final, big = (await composite({ base, out, masks: [mask], expand: 0.6 })).final;
assert.ok(await px(plain, 100, 100) > 240, 'inside the outline is the AI picture');
assert.ok(Math.abs(await px(plain, 80, 100) - 128) < 6, 'plain: just outside the outline stays the photo');
assert.ok(await px(big, 86, 100) > 200, 'expanded: left of the outline is the AI picture');
assert.ok(await px(big, 100, 86) > 200, 'expanded: above the outline is the AI picture');
assert.ok(Math.abs(await px(big, 10, 10) - 128) < 6, 'expanded: far away stays the photo');
assert.ok(Math.abs(await px(big, 100, 160) - 128) < 6, 'expanded: well below stays the photo');
// scaleBox: a 20x20 outline becomes a 40x40 box around the same centre (a bit more upwards), inside the picture
const sb = await scaleBox(mask, W, 2 * W / 2, 2);
assert.deepEqual(sb.bbox.slice(2), [40, 40]);
assert.ok(sb.bbox[0] <= 90 && sb.bbox[0] + 40 >= 110 && sb.bbox[1] <= 90 && sb.bbox[1] + 40 >= 110, 'the new box still covers the old outline: ' + sb.bbox);
const edge = await scaleBox(await sharp({ create: { width: W, height: W, channels: 3, background: '#000' } }).composite([{ input: await sharp({ create: { width: 20, height: 20, channels: 3, background: '#fff' } }).png().toBuffer(), left: 0, top: 0 }]).png().toBuffer(), W, W, 3);
assert.ok(edge.bbox[0] >= 0 && edge.bbox[1] >= 0 && edge.bbox[0] + edge.bbox[2] <= W, 'stays inside the picture');
console.log('PASS temple-size');
