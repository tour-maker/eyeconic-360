// CLIENT HOME: a person signed in with the role 'client' (auth.ts isClient) skips the staff home and the visitor details
// form. They are their own visitor: the lead is made silently from their Google name + email (no phone; the server's
// /api/lead accepts that only for the signed-in client's own email). Their History (Start screen) is their own earlier
// work, from GET /api/auth/history: the server picks the leads, rooms and designs tagged with their own user id
// (staff_user_id, the same column that scopes a staff member's My history). Nothing here changes staff behaviour.
import { cachedHistory, isClient, loadHistory, useAuth, type StaffUser } from './auth';
import { historyLoading } from './historyStatus';
import { keepLead, type Lead } from './lead';
import { setCustomAssets } from './loader';
import { useStore } from './store';

// DISABLED: client-phone — was (a client's own lead had no phone):
// export const ownLead = (l: Lead | null, u: StaffUser | null) => !!l && !!u && !l.phone && l.email === u.email.trim().toLowerCase();
/** A lead that is the client themself: their email, and their phone from admin > Staff (or none if not set). */
export const ownLead = (l: Lead | null, u: StaffUser | null) => !!l && !!u && l.email === u.email.trim().toLowerCase() && (!l.phone || l.phone === (u.phone ?? ''));

/** The client's visit: reuse their own lead on this tab, else start one from their name + email (any other visitor kept on
 *  this tab, e.g. from a staff member who used it before, is cleared first). */
export function ensureClientLead() {
  const u = useAuth.getState().user;
  if (!isClient(u)) return;
  const s = useStore.getState();
  if (ownLead(s.lead, u)) {
    // CLIENT PHONE: a phone added in admin after this lead was made is put on it (their lead + WhatsApp share)
    if (u!.phone && s.lead!.phone !== u!.phone) { const l = { ...s.lead!, phone: u!.phone, updatedAt: new Date().toISOString() }; keepLead(l); useStore.getState().setLead(l); }
    if (s.screen === 'details') s.go('how'); return;
  }
  if (s.lead) { s.newVisitor(); setCustomAssets(null); }
  const email = u!.email.trim().toLowerCase();
  const name = (u!.name || '').trim().length >= 2 ? u!.name.trim().slice(0, 80) : (email.split('@')[0] || 'Client').slice(0, 80);
  const now = new Date().toISOString();
  // DISABLED: client-phone — was: phone: '' (no phone). CLIENT PHONE: their phone from admin > Staff, else none
  const l: Lead = { id: useStore.getState().visitorId, name, phone: u!.phone ?? '', email, consent: true, createdAt: now, updatedAt: now, room: '', choices: [] };
  keepLead(l);   // sent to /api/lead (with the session cookie), so uploads find their visitor
  useStore.getState().setLead(l);
}

/** Their earlier work, every visit of theirs flattened into the Start screen's History (rooms + quick-preview designs). */
function showHistory() {
  const u = useAuth.getState().user, s = useStore.getState();
  if (!isClient(u) || !ownLead(s.lead, u)) return;
  const visitors = useAuth.getState().history;
  // HISTORY AFTER REFRESH: never empty a list already on screen (an empty answer, a failed request)
  if (!visitors.length && (s.earlier.length || s.earlierDesigns.length)) return;
  useStore.setState({ earlier: visitors.flatMap((v) => v.rooms), earlierDesigns: visitors.flatMap((v) => v.designs) });
}
// DISABLED: history-after-refresh (was; the card said "No earlier work yet" until the server answered)
// export async function loadClientHistory() {
//   await loadHistory();   // offline: the copy kept on this device for this same email (auth.ts)
//   showHistory();
// }
// HISTORY AFTER REFRESH: their copy kept on this device (same email only) shows at once, the card says it is loading until
// the first answer, and an error / empty answer keeps the copy (auth.ts loadHistory).
export async function loadClientHistory() {
  const u = useAuth.getState().user, l = useStore.getState().lead;
  if (!isClient(u) || !ownLead(l, u)) { historyLoading(l?.id, false); return; }
  const kept = cachedHistory(u!.email);
  const s = useStore.getState();
  if (kept.length && !s.earlier.length && !s.earlierDesigns.length) { useAuth.setState({ history: kept }); showHistory(); }
  historyLoading(l!.id, true);
  try { await loadHistory(); showHistory(); }   // offline: the copy kept on this device for this same email (auth.ts)
  finally { historyLoading(l!.id, false); }
}
