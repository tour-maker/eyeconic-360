// Nano Banana 2 (Gemini image model) through the Gemini API. Key: GEMINI_KEY. Model: NANO_MODEL (default gemini-3.1-flash-image,
// the id used in the test environment). Room photo first, each reference labelled so the model knows which is which.
import sharp from 'sharp';
import { ORD, post, shrink } from './util.mjs';

const RATIOS = { '1:1': 1, '3:2': 3 / 2, '2:3': 2 / 3, '4:3': 4 / 3, '3:4': 3 / 4, '4:5': 4 / 5, '5:4': 5 / 4, '9:16': 9 / 16, '16:9': 16 / 9, '21:9': 21 / 9 };
export const ratioFor = (w, h) => Object.entries(RATIOS).sort((a, b) => Math.abs(a[1] - w / h) - Math.abs(b[1] - w / h))[0][0];
const part = async (buf) => ({ inline_data: { mime_type: 'image/jpeg', data: (await shrink(buf, 2048)).toString('base64') } });

export async function edit({ room, refs, prompt, width, height }) {
  const model = process.env.NANO_MODEL || 'gemini-3.1-flash-image';
  const parts = [{ text: prompt }, { text: 'FIRST IMAGE - ORIGINAL ROOM PHOTO (edit this, keep everything else identical):' }, await part(room)];
  for (let i = 0; i < refs.length; i++) parts.push({ text: `${ORD[i + 1].toUpperCase()} IMAGE - REFERENCE (copy this exactly, ignore its background):` }, await part(refs[i]));
  const res = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', headers: { 'x-goog-api-key': process.env.GEMINI_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: ratioFor(width, height), imageSize: '1K' } } }),
  }, { label: 'nano-banana' });
  const out = await res.json();
  const img = out?.candidates?.[0]?.content?.parts?.find((p) => (p.inlineData ?? p.inline_data)?.data);
  if (!img) throw new Error('nano-banana returned no image: ' + JSON.stringify(out?.promptFeedback ?? out?.candidates?.[0]?.finishReason ?? '').slice(0, 200));
  const raw = Buffer.from((img.inlineData ?? img.inline_data).data, 'base64');
  await sharp(raw).metadata();
  return { image: raw, model };
}
