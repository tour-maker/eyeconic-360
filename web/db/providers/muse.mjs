// Meta Muse Image: POST https://api.meta.ai/v1/images/edits (JSON, base64). The room photo first, then up to 9 references.
// Request shape taken from the test environment (run_tests.py call_muse). Key: META_MUSE.
// Only 1024x768 is proven there; the portrait and square sizes below are untested guesses (override with MUSE_SIZE_*).
import sharp from 'sharp';
import { dataUrl, sleep } from './util.mjs';

// Several keys, rotated when one is rate limited. Put them in META_MUSE separated by commas (or spaces/new lines),
// and/or in META_MUSE_1, META_MUSE_2 ... Calls are spread round-robin; a key that answers 429/503/402 rests until its Retry-After
// (default 60 s) while the others carry on. Only when every key is resting does the call wait for the soonest one.
export const museKeys = () => {
  const v = [process.env.META_MUSE, ...Array.from({ length: 20 }, (_, i) => process.env[`META_MUSE_${i + 1}`])];
  return [...new Set(v.flatMap((x) => String(x || '').split(/[\s,;]+/)).filter(Boolean))];
};
const restUntil = new Map(); // key -> ms timestamp
let rr = 0;
const LIMITED = new Set([429, 503, 402]);
const REJECTED = new Set([401, 403]); // a dead/revoked key: skip it for an hour instead of failing the call

async function postRotating(url, makeInit, rounds = 4) {
  for (let round = 0; ; round++) {
    const keys = museKeys();
    if (!keys.length) throw new Error('muse: no key set (META_MUSE)');
    const now = Date.now();
    const order = keys.map((k, i) => keys[(rr + i) % keys.length]).filter((k) => (restUntil.get(k) || 0) <= now);
    let lastRes = null;
    for (const key of order) {
      const res = await fetch(url, { ...makeInit(key), signal: AbortSignal.timeout(300_000) });
      if (REJECTED.has(res.status)) {
        restUntil.set(key, Date.now() + 3600_000);
        console.warn(`muse: key ${keys.indexOf(key) + 1}/${keys.length} rejected (HTTP ${res.status}), skipping it for an hour`);
        lastRes = res;
        continue;
      }
      if (!LIMITED.has(res.status)) {
        rr = (keys.indexOf(key) + 1) % keys.length; // next call starts on the next key
        if (!res.ok) throw new Error(`muse HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
        return res;
      }
      const ra = Number(res.headers.get('retry-after'));
      restUntil.set(key, Date.now() + (Number.isFinite(ra) && ra > 0 ? Math.min(ra, 600) : 60) * 1000);
      console.warn(`muse: key ${keys.indexOf(key) + 1}/${keys.length} limited (HTTP ${res.status}), trying the next`);
      lastRes = res;
    }
    if (round >= rounds - 1) throw new Error(`muse HTTP ${lastRes?.status ?? 429}: every key is rate limited or rejected`);
    const soonest = Math.min(...keys.map((k) => restUntil.get(k) || 0));
    await sleep(Math.min(60_000, Math.max(1000, soonest - Date.now())));
  }
}

export const sizeFor = (w, h) => {
  const r = w / h;
  if (r >= 1.15) return process.env.MUSE_SIZE_LANDSCAPE || '1024x768';
  if (r <= 0.87) return process.env.MUSE_SIZE_PORTRAIT || '768x1024';
  return process.env.MUSE_SIZE_SQUARE || '1024x1024';
};

/** Pad the photo with black bars to the canvas shape the model will draw on, so it is never stretched or re-framed. */
async function padToCanvas(room, size) {
  const [tw, th] = size.split('x').map(Number), tr = tw / th;
  const buf = await sharp(room).rotate().toBuffer();
  const { width: w, height: h } = await sharp(buf).metadata();
  const r = w / h;
  if (Math.abs(r - tr) / tr < 0.06) return { buf, crop: null };
  const pw = r < tr ? Math.round(h * tr) : w, ph = r < tr ? h : Math.round(w / tr);
  const left = Math.floor((pw - w) / 2), top = Math.floor((ph - h) / 2);
  const padded = await sharp(buf).extend({ left, right: pw - w - left, top, bottom: ph - h - top, background: '#000000' }).jpeg({ quality: 92 }).toBuffer();
  return { buf: padded, crop: { pw, ph, left, top, w, h } };
}

/** The model redraws the bars thinner or thicker than we sent them (it stretches the room a little), so cutting at
 *  the sent position trims the room and every edit looks more zoomed. Find where the bars really are in its picture.
 *  `before`/`after` are the sent bar thicknesses on the two ends, in this picture's pixels. */
async function findContent(raw, axis, before, after) {
  const { data, info } = await sharp(raw).removeAlpha().greyscale().raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H, channels: C } = info;
  const len = axis === 'y' ? H : W, span = axis === 'y' ? W : H;
  const black = (i) => {
    let lit = 0;
    for (let j = 0; j < span; j++) if (data[(axis === 'y' ? i * W + j : j * W + i) * C] > 16) lit++;
    return lit <= span * 0.01;
  };
  // trust what is found only near the sent size: no bar at all, or a huge one (a dark room), keeps the sent position
  const bar = (sent, at) => {
    let n = 0;
    while (n < sent * 1.5 && black(at(n))) n++;
    return (n >= sent * 0.3 && n < sent * 1.5 ? n : Math.round(sent)) + 2; // +2: the soft edge between bar and room
  };
  const start = bar(before, (n) => n), end = bar(after, (n) => len - 1 - n);
  return { start, size: len - start - end };
}

export async function edit({ room, refs, prompt, width, height }) {
  const size = sizeFor(width, height);
  const { buf: canvas, crop } = await padToCanvas(room, size);
  const note = crop ? ' NOTE: the first image has pure black bars on its sides/top/bottom. They are NOT part of the room: keep them pure black, do not paint into them, and do not stretch or zoom the room to fill them.' : '';
  const body = {
    model: process.env.MUSE_MODEL || 'muse-image-1.0', prompt: prompt + (note ? `

${note.trim()}` : ''), n: 1, response_format: 'b64_json',
    size, output_format: 'png',
    images: [{ image_url: await dataUrl(canvas, 1536) }, ...(await Promise.all(refs.map(async (r) => ({ image_url: await dataUrl(r, 1536) }))))],
  };
  const payload = JSON.stringify(body);
  const res = await postRotating('https://api.meta.ai/v1/images/edits', (key) => ({
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: payload,
  }));
  const d = (await res.json())?.data?.[0];
  if (!d) throw new Error('muse returned no image');
  const raw = d.b64_json ? Buffer.from(d.b64_json, 'base64') : Buffer.from(await (await fetch(d.url, { signal: AbortSignal.timeout(120_000) })).arrayBuffer());
  const meta = await sharp(raw).metadata(); // really an image?
  if (!crop) return { image: raw, model: body.model };
  const kx = meta.width / crop.pw, ky = meta.height / crop.ph;
  let left = 0, top = 0, cw = meta.width, ch = meta.height;
  if (crop.ph > crop.h) ({ start: top, size: ch } = await findContent(raw, 'y', crop.top * ky, (crop.ph - crop.h - crop.top) * ky));
  else ({ start: left, size: cw } = await findContent(raw, 'x', crop.left * kx, (crop.pw - crop.w - crop.left) * kx));
  // back to the photo's own shape, which undoes the model's stretch
  const image = await sharp(raw).extract({ left, top, width: cw, height: ch })
    .resize(Math.round(crop.w * kx), Math.round(crop.h * ky), { fit: 'fill' }).png().toBuffer();
  return { image, model: body.model };
}
