// History offline: the last /api/history answer for a visitor (phone + email), kept on this device so Start → History
// still lists the earlier rooms, their AI pictures and the compared options with no internet. Room keys (tokens) are
// never kept (they open the room on the server, which needs the internet anyway). At most 5 visitors, newest first.
import type { AiRoom, EarlierDesign } from './aiClient';

const KEY = 'eye_earlier_cache', MAX = 5;
interface Entry { who: string; at: string; rooms: AiRoom[]; /** the quick-preview designs (absent in copies kept before) */ designs?: EarlierDesign[] }
const who = (phone: string, email: string) => `${String(phone).replace(/\D/g, '').slice(-10)}|${String(email).trim().toLowerCase()}`;
const read = (): Entry[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

export function cacheEarlier(phone: string, email: string, rooms: AiRoom[], designs?: EarlierDesign[]) {
  if (!phone || !email) return;
  const k = who(phone, email);
  const clean = (Array.isArray(rooms) ? rooms : []).map((r) => ({ ...r, token: '' }));
  // designs not given (StaffHome's My history): keep the ones already kept for this visitor
  const keptDesigns = designs ?? read().find((e) => e.who === k)?.designs ?? [];
  // was: const list = [{ who: k, at: new Date().toISOString(), rooms: clean }, ...read().filter((e) => e.who !== k)].slice(0, MAX);
  const list = [{ who: k, at: new Date().toISOString(), rooms: clean, designs: keptDesigns }, ...read().filter((e) => e.who !== k)].slice(0, MAX);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* full or blocked: History needs the internet then */ }
}

/** The kept answer for this visitor, or [] (never another visitor's). */
export function cachedEarlier(phone?: string, email?: string): AiRoom[] {
  if (!phone || !email) return [];
  const k = who(phone, email);
  return read().find((e) => e.who === k)?.rooms ?? [];
}

/** The kept quick-preview designs for this visitor, or []. */
export function cachedDesigns(phone?: string, email?: string): EarlierDesign[] {
  if (!phone || !email) return [];
  const k = who(phone, email);
  const d = read().find((e) => e.who === k)?.designs;
  return Array.isArray(d) ? d : [];
}
