// Meta Muse Image: POST https://api.meta.ai/v1/images/edits (JSON, base64). The room photo first, then up to 9 references.
// Request shape taken from the test environment (run_tests.py call_muse). Key: META_MUSE.
// Only 1024x768 is proven there; the portrait and square sizes below are untested guesses (override with MUSE_SIZE_*).
import sharp from 'sharp';
import { dataUrl, post } from './util.mjs';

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
  const res = await post('https://api.meta.ai/v1/images/edits', {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.META_MUSE}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, { label: 'muse' });
  const d = (await res.json())?.data?.[0];
  if (!d) throw new Error('muse returned no image');
  const raw = d.b64_json ? Buffer.from(d.b64_json, 'base64') : Buffer.from(await (await fetch(d.url, { signal: AbortSignal.timeout(120_000) })).arrayBuffer());
  const meta = await sharp(raw).metadata(); // really an image?
  if (!crop) return { image: raw, model: body.model };
  const k = meta.width / crop.pw, l = Math.round(crop.left * k), t = Math.round(crop.top * (meta.height / crop.ph));
  const image = await sharp(raw).extract({ left: l, top: t, width: Math.min(meta.width - l, Math.round(crop.w * k)), height: Math.min(meta.height - t, Math.round(crop.h * (meta.height / crop.ph))) }).png().toBuffer();
  return { image, model: body.model };
}
