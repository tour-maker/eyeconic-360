// After an AI preview: did each requested change really happen? One Gemini vision call (original + result), yes/no per change.
// Used by generate.mjs to redo the preview once with the missed changes stressed (BUG-REPORT #24). Any error: null (no retry).
import sharp from 'sharp';

const small = async (img) => (await sharp(img).resize(768, 768, { fit: 'inside' }).jpeg({ quality: 80 }).toBuffer()).toString('base64');

/** items: [{ i, text }] e.g. { i: 0, text: 'Floor: Wooden flooring · Solid wood · Matt · Natural oak' }. Returns [{ i, done }] or null. */
export async function checkChanges(base, result, items, doFetch = fetch) {
  const key = process.env.GEMINI_KEY;
  if (!key || !items.length) return null;
  const list = items.map((x) => `${x.i}. ${x.text}`).join('\n');
  const prompt = `Image 1 is the original room photo. Image 2 is the same room after an edit.
For each requested change below, answer whether it is CLEARLY visible in image 2 compared with image 1 (the right part now looks like the requested material/colour/item). A change that is barely different, only partly done, or missing is "done": false.
Requested changes:
${list}
Answer only JSON: [{"i": <number>, "done": true|false}] with one entry per change.`;
  try {
    const res = await doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${process.env.VERIFY_MODEL || process.env.ZONE_MODEL || 'gemini-3.5-flash-lite'}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: await small(base) } }, { inline_data: { mime_type: 'image/jpeg', data: await small(result) } }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json' },
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) return null;
    const text = (await res.json())?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    const out = JSON.parse(text.replace(/^```(json)?|```$/g, '').trim());
    if (!Array.isArray(out)) return null;
    return items.map((x) => ({ i: x.i, done: out.find((o) => Number(o?.i) === x.i)?.done !== false }));   // not answered: counted as done (no retry)
  } catch { return null; }
}

/** The prompt again, with the missed changes stressed at the top. */
export const stressPrompt = (prompt, missed) => `MOST IMPORTANT: the previous attempt did NOT make these changes. Make each of them clearly and fully visible this time, over the WHOLE area:
${missed.map((t) => `- ${t}`).join('\n')}

${prompt}`;
