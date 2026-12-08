// The visitor's design kit: gather their rooms from the store, make the PDF (kit/kit.ts), keep a copy with the lead
// (POST /api/kit; skipped quietly when the server has no store), share it on WhatsApp or download it.
import { isEmpty, type StudioData } from '../data';
import { loadRoom, loadRoomJson } from '../loader';
import { useStore } from '../store';
import { roomSizeLine } from '../roomSize';
import { tierName } from '../tier';
import { publicUrl } from '../link';
import { buildKit, DEFAULT_SHOWROOM, renderCandidates, roomLook, type Kit, type KitRoomInput, type KitVersionInput } from './kit';

type S = ReturnType<typeof useStore.getState>;
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** Room size, in whatever shape the room size picker stores it: "12 × 14 ft", {label}, {ft:[l,w], m:[l,w]}, {l, w, unit} … ('' when none). */
export function sizeText(v: unknown): string {
  if (!v) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v !== 'object') return '';
  const o = v as Record<string, any>;
  const pair = (a: unknown, unit: string) => (Array.isArray(a) && a.length >= 2 ? `${a[0]} × ${a[1]} ${unit}` : a && typeof a === 'object' && ('l' in a || 'L' in a) ? `${(a as any).l ?? (a as any).L} × ${(a as any).w ?? (a as any).W} ${unit}` : '');
  const ft = pair(o.ft ?? o.feet, 'ft'), m = pair(o.m ?? o.metres ?? o.meters, 'm');
  const dims = ft && m ? `${ft} (${m})` : ft || m || (o.l != null && o.w != null ? `${o.l} × ${o.w}${o.unit ? ` ${o.unit}` : ''}` : o.length != null && o.width != null ? `${o.length} × ${o.width}${o.unit ? ` ${o.unit}` : ''}` : '');
  const tier = str(o.label ?? o.name ?? o.size ?? o.tier);
  return [tier, dims].filter(Boolean).join(' · ') || str(o.text);
}
/** Budget tier (Value / Premium / Luxury), from the visitor or the lead; '' when none. */
export function budgetText(v: unknown): string {
  if (!v) return '';
  if (typeof v === 'object') return str((v as any).label ?? (v as any).name ?? (v as any).tier);
  const s = str(v);
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}
/** The showroom's name when the dataset's brand settings set one (a secondary line in the kit), else ''. */
export function showroomName(data: StudioData, _s?: unknown): string {
  const d = data.dataset as any;
  return str(d?.showroom?.name) || str(d?.brand?.showroom) || DEFAULT_SHOWROOM;
}
/** "Large · 14' x 20' (4.3 x 6.1 m)": the size the visitor picked for the room (Medium when not picked). */
const roomSizeOf = (s: S, roomId: string) => {
  const name = s.rooms.find((r) => r.id === roomId)?.name ?? '';
  return roomSizeLine(roomId, name, s.roomSizes?.[roomId] ?? 'Medium');
};

/** The room's saved versions (oldest first) with the URL of the AI picture made for each, when there is one, what each
 *  changed and the products sent with its picture (saved with it; else the picture's saved request from the server). */
function versionPictures(s: S, roomId: string): KitVersionInput[] {
  const done = (s.ai[roomId] ?? []).filter((g) => g.status === 'done' && g.resultUrl);
  return (s.versions[roomId] ?? []).map((v) => {
    const g = v.ai ? done.find((x) => `ai${x.version}` === v.ai) : undefined;   // its own picture (not the one it was edited from)
    const shown = g ?? (v.from ? done.find((x) => `ai${x.version}` === v.from) : undefined);
    // compared = the options compared when this version was kept (added to Version by the compare UI; read defensively)
    return { label: v.label, base: v.base, choices: v.choices, src: shown?.resultUrl, changed: v.changed, sent: v.sent as KitVersionInput['sent'], request: g?.changes,
      compared: (v as { compared?: unknown }).compared as KitVersionInput['compared'] };
  });
}

/** Every room this visitor designed (the open one first if nothing else), with its look and the render for its choices. */
export async function visitorRooms(data: StudioData, currentRoomId: string): Promise<KitRoomInput[]> {
  const s = useStore.getState();
  const ids = s.rooms.map((r) => r.id).filter((id) => Object.values(s.choices[id] ?? {}).some((c) => !isEmpty(c)));
  for (const id of Object.keys(s.choices)) if (!ids.includes(id) && Object.values(s.choices[id]).some((c) => !isEmpty(c))) ids.push(id);
  if (!ids.includes(currentRoomId)) ids.unshift(currentRoomId);
  return Promise.all(ids.map(async (id) => {
    const room = await loadRoomJson(id).catch(() => undefined);
    const choices = s.choices[id] ?? {}, drawn = s.drawn[id] ?? [];
    const versions = s.versions[id] ?? [], pictures = versionPictures(s, id);
    // the visitor's own photo (kept in this tab) or the demo room's photo
    const photo = id.startsWith('custom') ? await loadRoom(id).then((a) => a.photo.src).catch(() => undefined) : undefined;
    return {
      id, name: s.rooms.find((r) => r.id === id)?.name ?? room?.name ?? 'Room', room, choices, drawn, size: roomSizeOf(s, id),
      look: roomLook(data, room, choices, versions[0]?.label, id === s.roomId ? s.look : null),
      renders: await renderCandidates(data, id, room, choices, drawn, pictures),
      photo, versions: pictures,
    };
  }));
}

/** Make the visitor's kit. */
export async function visitorKit(data: StudioData, currentRoomId: string, link?: string): Promise<Kit> {
  const s = useStore.getState();
  return buildKit({
    data, showroom: showroomName(data, s), visitor: s.lead?.name ?? '', link: link || undefined,
    budget: tierName(s.budget ?? (s.lead as any)?.budget) || tierName((s.lead as any)?.budget) || budgetText((s.lead as any)?.budget),
    rooms: await visitorRooms(data, currentRoomId),
  });
}

/** Keep the kit with the lead. Returns where it can be opened, or null when the server keeps no copy (no store, offline). */
export async function storeKit(leadId: string, kit: Kit): Promise<{ id: string; url: string } | null> {
  try {
    const res = await fetch(`/api/kit?leadId=${encodeURIComponent(leadId)}&pages=${kit.pages}&rooms=${encodeURIComponent(kit.rooms.map((r) => r.name).join(', ').slice(0, 200))}`,
      { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: kit.blob, signal: AbortSignal.timeout(60_000) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.stored || typeof out.url !== 'string') return null;
    return { id: String(out.id), url: new URL(out.url, location.origin).href };
  } catch { return null; }
}

export function downloadKit(kit: Kit) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(kit.blob);
  a.download = kit.fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** WhatsApp: the PDF itself through the phone's share sheet where it can take files, else a wa.me message with the
 *  kit's link (and the PDF downloaded, to attach by hand). Returns how it was sent. */
export async function shareKit(kit: Kit, o: { phone?: string; first?: string; url?: string | null; designLink?: string }): Promise<'shared' | 'link' | 'cancelled'> {
  const text = `Hi ${o.first || 'there'}, here is your design kit${o.url ? `: ${o.url}` : '.'}${o.designLink ? `\nYour design: ${publicUrl(o.designLink)}` : ''}`;
  const file = new File([kit.blob], kit.fileName, { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Design kit', text }); return 'shared'; }
    catch (e) { if ((e as Error).name === 'AbortError') return 'cancelled'; }
  }
  if (!o.url) downloadKit(kit);
  window.open(`https://wa.me/${o.phone ? `91${o.phone}` : ''}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  return 'link';
}
