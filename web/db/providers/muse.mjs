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

export async function edit({ room, refs, prompt, width, height }) {
  const body = {
    model: process.env.MUSE_MODEL || 'muse-image-1.0', prompt, n: 1, response_format: 'b64_json',
    size: sizeFor(width, height), output_format: 'png',
    images: [{ image_url: await dataUrl(room, 1536) }, ...(await Promise.all(refs.map(async (r) => ({ image_url: await dataUrl(r, 1536) }))))],
  };
  const res = await post('https://api.meta.ai/v1/images/edits', {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.META_MUSE}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, { label: 'muse' });
  const d = (await res.json())?.data?.[0];
  if (!d) throw new Error('muse returned no image');
  const raw = d.b64_json ? Buffer.from(d.b64_json, 'base64') : Buffer.from(await (await fetch(d.url, { signal: AbortSignal.timeout(120_000) })).arrayBuffer());
  await sharp(raw).metadata(); // really an image?
  return { image: raw, model: body.model };
}
