// Find the objects and surfaces in an uploaded room photo and turn each into a zone with a mask, like the demo rooms have.
// Uses Gemini's segmentation (a vision model returns, per object, a box and a small probability-map PNG). Key: GEMINI_KEY, model ZONE_MODEL.
// parseDetections() is pure and tested; the network call (detect) is not tested against the real API yet.
import sharp from 'sharp';

/** Names the catalogue knows (type slugs) plus the three surfaces. The model must pick from these. */
export const ZONE_TYPES = ['wall', 'floor', 'ceiling', 'sofa', 'armchair', 'coffee-table', 'dining-table', 'bed', 'bedside-table', 'wardrobe', 'tv-unit',
  'curtains', 'blinds', 'carpet', 'chandelier', 'pendant', 'ceiling-fan', 'ac', 'kitchen-cabinets', 'countertop', 'fridge', 'bar-stool',
  'wc', 'wash-basin', 'shower', 'wall-art', 'indoor-plant'];
export const SURFACES = ['wall', 'floor', 'ceiling'];            // several pieces are merged into one zone
const MAX_ZONES = 14;
const MIN_AREA = 0.004;                                            // ignore masks under 0.4 % of the photo

const pretty = (z) => z.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Gemini's text -> an array of {label, box_2d, mask}; tolerates ```json fences and stray text. */
export function parseJson(text) {
  const t = String(text ?? '').replace(/```(?:json)?/g, '').trim();
  const s = t.indexOf('['), e = t.lastIndexOf(']');
  if (s < 0 || e < s) return [];
  try { const v = JSON.parse(t.slice(s, e + 1)); return Array.isArray(v) ? v : []; } catch { return []; }
}

/** One detection -> a full-size 0/255 mask (Buffer, 1 channel raw) and its box in photo pixels, or null. */
async function toMask(d, w, h) {
  const b = d?.box_2d;
  if (!Array.isArray(b) || b.length !== 4 || typeof d.mask !== 'string') return null;
  const [y0, x0, y1, x1] = b.map((n) => Math.max(0, Math.min(1000, Number(n))));
  const X0 = Math.round((x0 / 1000) * w), Y0 = Math.round((y0 / 1000) * h), X1 = Math.round((x1 / 1000) * w), Y1 = Math.round((y1 / 1000) * h);
  const bw = X1 - X0, bh = Y1 - Y0;
  if (!(bw > 4 && bh > 4)) return null;
  let png;
  try { png = Buffer.from(d.mask.replace(/^data:image\/\w+;base64,/, ''), 'base64'); } catch { return null; }
  let small;
  try { small = await sharp(png).resize(bw, bh, { fit: 'fill' }).removeAlpha().extractChannel(0).raw().toBuffer(); } catch { return null; }
  const full = Buffer.alloc(w * h);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (small[y * bw + x] > 127) full[(Y0 + y) * w + X0 + x] = 255;
  return { full, box: [X0, Y0, bw, bh] };
}

const area = (m) => { let n = 0; for (let i = 0; i < m.length; i++) if (m[i]) n++; return n; };
const png = (m, w, h) => sharp(m, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer();
const boxOf = (m, w, h) => {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
};

/**
 * detections: the model's list. Returns zones [{ id, zone, label, bbox, mask (PNG Buffer), source:'auto' }].
 * Surfaces of the same kind are merged (walls are often several pieces); furniture instances stay separate ("Sofa", "Sofa 2").
 */
export async function parseDetections(detections, w, h) {
  const found = [];
  for (const d of detections) {
    const zone = String(d?.label ?? '').toLowerCase().trim().replace(/\s+/g, '-');
    if (!ZONE_TYPES.includes(zone)) continue;
    const m = await toMask(d, w, h);
    if (m && area(m.full) / (w * h) >= MIN_AREA) found.push({ zone, ...m });
  }
  const zones = [];
  for (const s of SURFACES) {
    const parts = found.filter((f) => f.zone === s);
    if (!parts.length) continue;
    const u = Buffer.alloc(w * h);
    for (const p of parts) for (let i = 0; i < u.length; i++) if (p.full[i]) u[i] = 255;
    zones.push({ zone: s, label: pretty(s), full: u });
  }
  const count = {};
  for (const f of found.filter((x) => !SURFACES.includes(x.zone)).sort((a, b) => area(b.full) - area(a.full))) {
    const n = (count[f.zone] = (count[f.zone] ?? 0) + 1);
    zones.push({ zone: f.zone, label: n === 1 ? pretty(f.zone) : `${pretty(f.zone)} ${n}`, full: f.full });
  }
  const out = [];
  for (const [i, z] of zones.slice(0, MAX_ZONES).entries()) {
    const bbox = boxOf(z.full, w, h);
    if (bbox) out.push({ id: `auto-${i + 1}`, zone: z.zone, label: z.label, bbox, mask: await png(z.full, w, h), source: 'auto' });
  }
  return out;
}

const PROMPT = `Give the segmentation masks for the main surfaces and furniture of this room photo. Output a JSON list where each entry has "box_2d" (the 2D bounding box [y0, x0, y1, x1] normalized to 0-1000), "mask" (the segmentation mask) and "label". Use ONLY these labels: ${ZONE_TYPES.join(', ')}. Include the walls, the floor and the ceiling when visible, and every separate piece of furniture or fitting that matches a label. Do not label anything else.`;

export async function detect(work, w, h, doFetch = fetch) {
  const key = process.env.GEMINI_KEY;
  if (!key) throw Object.assign(new Error('Finding the parts of your room is not set up yet.'), { status: 503 });
  const res = await doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${process.env.ZONE_MODEL || 'gemini-2.5-flash'}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ parts: [{ text: PROMPT }, { inline_data: { mime_type: 'image/jpeg', data: work.toString('base64') } }] }],
      generationConfig: { temperature: 0.2, thinkingConfig: { thinkingBudget: 0 }, responseMimeType: 'application/json' },
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`zone detection HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const text = (await res.json())?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  return parseDetections(parseJson(text), w, h);
}
