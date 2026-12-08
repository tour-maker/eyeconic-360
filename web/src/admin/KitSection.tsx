// Client panel: the client's design kit PDFs (kept with the lead by the visitor's Finish sheet or made here), and
// "Make design kit" from the designs synced from the visitor's device (with the AI pictures of the timeline).
import { useEffect, useState } from 'react';
import { deviceDesigns } from '../sync';
import type { Choice } from '../types';
import type { DrawnArea } from '../store';
import { api, type ClientDesign, type ClientRoom, type KitInfo } from './api';
import type { Client } from './LeadsView';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

export function KitSection({ client, rooms, designs }: { client: Client; rooms: ClientRoom[] | null; designs: ClientDesign[] }) {
  const ids = client.visits.map((v) => v.id);
  const [kits, setKits] = useState<KitInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const load = () => api.kits(ids).then((r) => setKits(r.kits ?? [])).catch(() => setKits([]));
  useEffect(() => { setKits(null); setMsg(''); void load(); }, [client.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // newest copy of every room: the server's, and this device's queue (file mode keeps designs only on the device)
  const mine = new Map<string, { roomKey: string; roomName: string; updatedAt: string; data: Record<string, any>; clientId: string }>();
  for (const d of [...designs, ...deviceDesigns().filter((e) => ids.includes(e.leadId)).map((e) => ({ clientId: e.leadId, roomKey: e.roomKey, roomName: e.roomName, updatedAt: e.updatedAt, data: e.data }))])
    if (!mine.has(d.roomKey) || mine.get(d.roomKey)!.updatedAt < d.updatedAt) mine.set(d.roomKey, d as never);
  const list = [...mine.values()].filter((d) => Object.keys(d.data?.choices ?? {}).length);

  async function make() {
    setBusy(true); setMsg('');
    try {
      const [{ buildKit, renderCandidates, roomLook }, { budgetText, sizeText, showroomName, downloadKit, storeKit }, { loadRoomJson, loadStudioData }, { encodeDesign, publicOrigin }, { roomSizeLine }, { tierName }] =
        await Promise.all([import('../kit/kit'), import('../kit/share'), import('../loader'), import('../link'), import('../roomSize'), import('../tier')]);
      const data = await loadStudioData();
      const latest = client.visits[0] as typeof client.visits[number] & { budget?: unknown };
      // the budget and room sizes the visitor gave (any visit, newest first), so the cover never shows "—"
      const budgetRaw = client.visits.map((v) => (v as { budget?: unknown }).budget).find(Boolean);
      const sizes = client.visits.flatMap((v) => (v as { sizes?: string[] }).sizes ?? []);
      const sizeFor = (name: string, roomKey: string, saved: unknown) => {
        const own = sizes.find((x) => x.toLowerCase().startsWith(`${name.toLowerCase()}:`));
        if (own) return own.slice(own.indexOf(':') + 1).trim();
        const t = sizeText(saved);
        if (/\d/.test(t)) return t;
        const tier = /small/i.test(t) ? 'Small' : /large/i.test(t) ? 'Large' : 'Medium';
        return roomSizeLine(roomKey, name, tier);
      };
      const input = await Promise.all(list.map(async (d) => {
        const choices = (d.data.choices ?? {}) as Record<string, Choice>, drawn = (d.data.drawn ?? []) as DrawnArea[];
        const room = await loadRoomJson(d.roomKey).catch(() => undefined);
        const cr = rooms?.find((r) => r.roomKey === d.roomKey);
        // each synced version with the AI picture made for it (only a picture of exactly these choices is shown as the render)
        const aiUrl = (ai?: string) => { const n = ai ? Number(ai.replace(/^ai/, '')) : NaN; return (cr?.versions ?? []).find((v) => v.kind === 'ai' && v.aiVersion === n && v.imageUrl)?.imageUrl; };
        // the saved request of each AI picture (what was sent with it), for versions saved before they kept it themselves
        const aiReq = (ai?: string) => { const n = ai ? Number(ai.replace(/^ai/, '')) : NaN; return (cr?.versions ?? []).find((v) => v.kind === 'ai' && v.aiVersion === n)?.changes; };
        type Saved = { label?: string; choices?: Record<string, Choice>; ai?: string; from?: string; base?: number; changed?: Record<string, Choice | null>; sent?: unknown[] };
        const versions = ((d.data.versions ?? []) as Saved[]).map((v) => ({ label: v.label, base: v.base, choices: v.choices ?? {}, src: aiUrl(v.ai ?? v.from), changed: v.changed,
          sent: v.sent as never, request: aiReq(v.ai) }));
        const name = d.roomName || room?.name || 'Room';
        return {
          id: d.roomKey, name, room, choices, drawn, size: sizeFor(name, d.roomKey, d.data.roomSize ?? d.data.size), versions,
          look: roomLook(data, room, choices, (d.data.versions as { label?: string }[] | undefined)?.[0]?.label),
          renders: await renderCandidates(data, d.roomKey, room, choices, drawn, versions, room ? undefined : cr?.workUrl),
        };
      }));
      const first = input.find((r) => r.room);
      const path = first ? await encodeDesign(first.id, Object.fromEntries(input.map((r) => [r.id, r.choices])), data).catch(() => '') : '';
      const kit = await buildKit({ data, showroom: showroomName(data), visitor: client.name, budget: tierName(budgetRaw as string) || budgetText(budgetRaw ?? latest?.budget), rooms: input,
        link: path && path !== '/' ? `${publicOrigin()}${path}${path.includes('?') ? '&' : '?'}s=1` : undefined });
      ((window as any).__agneya ??= {}).kit = kit;   // read by tests/kit-accuracy.mjs
      downloadKit(kit);
      const kept = await storeKit(ids[0], kit);
      setMsg(kept ? `Design kit made (${kit.pages} pages) and kept with the client.` : `Design kit made (${kit.pages} pages) and downloaded. This server keeps no copy.`);
      void load();
    } catch (e) { setMsg(`Could not make the design kit: ${(e as Error).message}`); }
    finally { setBusy(false); }
  }

  return (
    <section data-testid="client-kits">
      <h4>Design kit</h4>
      {kits?.length ? <ul className="kit-list">{kits.map((k) => (
        <li key={k.id}><a href={k.url} target="_blank" rel="noopener noreferrer" data-testid="kit-open">Open design kit</a>
          <span className="hint"> · {when(k.createdAt)}{k.pages ? ` · ${k.pages} pages` : ''}{k.rooms ? ` · ${k.rooms}` : ''} · {Math.max(1, Math.round(k.size / 1024))} KB</span></li>
      ))}</ul> : <p className="hint">{kits ? 'No design kit kept for this client yet.' : 'Loading…'}</p>}
      <p style={{ marginTop: 8 }}>
        <button className="abtn" disabled={busy || !list.length} onClick={() => void make()} data-testid="kit-admin-make" title={list.length ? undefined : 'No synced designs for this client'}>
          {busy ? 'Making the design kit…' : 'Make design kit (PDF)'}
        </button>
        {!list.length && <span className="hint"> No designs synced from the visitor’s device yet.</span>}
      </p>
      {msg && <p className="hint" data-testid="kit-admin-msg">{msg}</p>}
    </section>
  );
}
