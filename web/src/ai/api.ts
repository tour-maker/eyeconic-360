// Calls to the AI endpoints (server: api/rooms.ts, api/generate.ts, api/history.ts, api/catalogue.ts).
export interface Zone { id: string; zone: string; label: string | null; bbox: number[] | null }
export interface Gen { id: string; roomId: string; version: number; status: 'queued' | 'running' | 'done' | 'failed'; provider: string; providerUsed: string | null; fellBack: boolean; resultUrl: string | null; pastedBack: boolean | null; error: string | null }
export interface Room { id: string; source: 'demo' | 'upload'; demoRoom: string | null; roomType: string | null; width: number; height: number; createdAt: string; workUrl: string; originalUrl: string; zones: Zone[]; token?: string; generations?: Gen[] }
export interface Colour { id: string; name: string; hex: string; image: string | null }
export interface Variant { id: string; name: string; subName: string | null; image: string | null; colours: Colour[] }
export interface TypeOpt { slug: string; name: string; variants: Variant[] }
export interface Provider { id: string; name: string; default: boolean }
export interface Pick { zoneId: string; variantId: string; colourId?: string; summary: string }

export const ROOM_TYPES: [string, string][] = [['living_room', 'Living room'], ['bedroom', 'Bedroom'], ['kitchen', 'Kitchen'], ['bathroom', 'Bathroom'], ['dining_room', 'Dining room'], ['balcony', 'Balcony'], ['other', 'Other']];

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try { res = await fetch(url, init); } catch { throw new Error('No connection. Please check your internet and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data as T;
}
const json = (body: unknown, token?: string): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { 'x-room-token': token } : {}) }, body: JSON.stringify(body) });
const auth = (token: string): RequestInit => ({ headers: { 'x-room-token': token } });

export const demoRooms = () => call<{ id: string; name: string }[]>('/studio/rooms/index.json');
export const startDemo = (leadId: string, demoRoom: string) => call<{ token: string; room: Room }>('/api/rooms/demo', json({ leadId, demoRoom }));
export function upload(leadId: string, file: Blob, name: string) {
  const f = new FormData();
  f.set('leadId', leadId);
  f.set('file', file, name);
  return call<{ token: string; room: Room; needsTag: boolean }>('/api/rooms', { method: 'POST', body: f });
}
export const getRoom = (id: string, token: string) => call<{ room: Room }>(`/api/rooms/${id}`, auth(token));
export const setTag = (id: string, token: string, roomType: string) => call<{ room: Room }>(`/api/rooms/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'x-room-token': token }, body: JSON.stringify({ roomType }) });
export const history = (phone: string, email: string) => call<{ rooms: Room[] }>('/api/history', json({ phone, email }));
export const options = (zone: string) => call<{ types: TypeOpt[] }>(`/api/catalogue/options?zone=${encodeURIComponent(zone)}`);
export const providers = () => call<{ providers: Provider[] }>('/api/generate/providers');
export const generate = (roomId: string, token: string, picks: Pick[], customText: string, provider: string) =>
  call<{ generation: Gen }>('/api/generate', json({ roomId, selections: picks.map(({ zoneId, variantId, colourId }) => ({ zoneId, variantId, colourId })), customText, provider }, token));
export const generation = (id: string, token: string) => call<{ generation: Gen }>(`/api/generate/${id}`, auth(token));
export const generations = (roomId: string, token: string) => call<{ generations: Gen[] }>(`/api/generate?roomId=${roomId}`, auth(token));
