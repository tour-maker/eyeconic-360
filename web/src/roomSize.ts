// Small / Medium / Large: a typical floor size per kind of room, in feet (shown with metres). One table, used by the
// room screen, "Your designs", the share text, the lead (admin) and the size + theme screen.

export type RoomSize = 'Small' | 'Medium' | 'Large';
export const SIZES: RoomSize[] = ['Small', 'Medium', 'Large'];
export type SizeKind = 'living' | 'bedroom' | 'master' | 'kitchen' | 'bathroom' | 'office' | 'balcony' | 'dining' | 'other';

/** feet, width x length */
export const ROOM_SIZES: Record<SizeKind, Record<RoomSize, [number, number]>> = {
  living:   { Small: [10, 12], Medium: [12, 16], Large: [14, 20] },
  bedroom:  { Small: [10, 10], Medium: [12, 14], Large: [14, 16] },
  master:   { Small: [12, 12], Medium: [14, 16], Large: [16, 18] },
  kitchen:  { Small: [8, 10],  Medium: [10, 12], Large: [12, 14] },
  bathroom: { Small: [5, 7],   Medium: [6, 8],   Large: [8, 10] },
  office:   { Small: [10, 10], Medium: [12, 14], Large: [14, 18] },
  balcony:  { Small: [4, 8],   Medium: [5, 10],  Large: [6, 14] },
  dining:   { Small: [8, 10],  Medium: [10, 12], Large: [12, 14] },
  other:    { Small: [10, 10], Medium: [12, 12], Large: [14, 14] },
};

/** The kind of room from its name ("Master bedroom 2", "Guest bedroom", "Hall") or its demo id (living-01). */
export function sizeKindOf(roomId: string, name = ''): SizeKind {
  const t = `${name} ${/^custom/.test(roomId) ? '' : roomId}`.toLowerCase();
  if (/master/.test(t)) return 'master';
  if (/bed/.test(t)) return 'bedroom';
  if (/living|hall|lounge|drawing|family/.test(t)) return 'living';
  if (/kitchen|pantry/.test(t)) return 'kitchen';
  if (/bath|toilet|wash|powder/.test(t)) return 'bathroom';
  if (/office|study|work/.test(t)) return 'office';
  if (/balcony|terrace|deck|verandah|veranda/.test(t)) return 'balcony';
  if (/dining/.test(t)) return 'dining';
  return 'other';
}

const m = (ft: number) => (ft * 0.3048).toFixed(1);
/** "12' x 16' (3.7 x 4.9 m)" */
export function sizeText(kind: SizeKind, size: RoomSize): string {
  const [w, l] = ROOM_SIZES[kind][size];
  return `${w}' x ${l}' (${m(w)} x ${m(l)} m)`;
}
/** "Medium · 12' x 16' (3.7 x 4.9 m)" for a room */
export const roomSizeLine = (roomId: string, name: string, size: RoomSize = 'Medium') => `${size} · ${sizeText(sizeKindOf(roomId, name), size)}`;
