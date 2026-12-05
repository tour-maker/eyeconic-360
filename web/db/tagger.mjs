// Guess the room type from the work copy with a small Gemini vision call. Returns a ROOM_TYPES value or null.
// Needs GEMINI_KEY (same name as the test environment); without it, or on any failure, returns null and the client picks.
import { ROOM_TYPES } from './rooms.mjs';

export async function tagRoom(work) {
  const key = process.env.GEMINI_KEY;
  if (!key) return null;
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${process.env.TAG_MODEL || 'gemini-2.5-flash'}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ parts: [
          { text: `Which room is this? Answer with exactly one of: ${ROOM_TYPES.join(', ')}.` },
          { inline_data: { mime_type: 'image/jpeg', data: work.toString('base64') } },
        ] }],
        generationConfig: { temperature: 0, maxOutputTokens: 20, thinkingConfig: { thinkingBudget: 0 } },
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const out = await res.json();
    const t = String(out?.candidates?.[0]?.content?.parts?.[0]?.text ?? '').trim().toLowerCase().replace(/[^a-z_]/g, '');
    return ROOM_TYPES.includes(t) ? t : null;
  } catch { return null; }
}
