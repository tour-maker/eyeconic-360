// Room pipeline (read only): Meet's AI engine as a row of boxes. Every text and setting comes from the server
// (api/_roomPipeline.ts imports his modules). Preview prompt builds the exact prompt; Test run shows the request but
// never sends it. No model is called from this view.
import { useEffect, useState } from 'react';
import type { Catalogue, Dataset, Room } from '../types';
import { buildData } from '../data';
import { themeItems } from '../themeItems';
import type { Budget } from '../../db/restyle.mjs';

type Block = { label: string; text: string };
type Node = { id: string; title: string; source: string; settings: Record<string, unknown>; blocks: Block[] };
type Info = { rooms: { id: string; name: string }[]; themes: { id: string; name: string }[]; budgets: Record<string, string>; budgetNames: Record<string, string>; sizes: string[]; nodes: Node[] };
type Preview = {
  prompt: string; roomType: string; editsSource: string; photo: string; check: boolean; customText: string | null;
  edits: { label: string; mode: string; typeName: string; variantName: string; colourName: string | null }[];
  refs: { key: string; url: string; place: number; for: string }[];
  cache: { key: string; ref: string; file: string } | null; layerKeys: string[];
  request?: Record<string, unknown> & { note: string };
};

async function call<T>(action: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/admin/${action}`, { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data as T;
}

export function RoomPipelineView({ dataset, notify }: { dataset: Dataset; notify(t: string, ok?: boolean): void }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [room, setRoom] = useState('living-01');
  const [theme, setTheme] = useState('modern');
  const [budget, setBudget] = useState<Budget>('luxury');
  const [size, setSize] = useState('Medium');
  const [withProducts, setWithProducts] = useState(true);
  const [custom, setCustom] = useState('');
  const [out, setOut] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { call<Info>('room-pipeline').then(setInfo).catch((e) => notify(e.message)); }, [notify]);

  // the catalogue products the studio would send with this theme (src/themeItems.ts + the mapping in Studio applyTheme)
  async function selections() {
    const sels: unknown[] = theme ? [{ restyle: { theme, budget, size } }] : [];
    if (!withProducts && theme) return sels;
    const [cat, r] = await Promise.all([
      fetch('/studio/catalogue/catalogue.json').then((x) => x.json() as Promise<Catalogue>),
      fetch(`/studio/rooms/${room}/room.json`).then((x) => x.json() as Promise<Room>),
    ]);
    const data = buildData(cat, dataset);
    const name = info?.rooms.find((x) => x.id === room)?.name ?? r.name;
    const items = themeItems(data, r, name, theme || 'modern', budget);
    return [...sels, ...items.map((i) => {
      const col = i.colour ? data.colours.get(i.colour) : undefined;
      return { area: { label: data.types.get(i.type)?.name ?? i.slot, whole: true }, type: i.type, variant: i.variant, colour: i.colour, colourName: col?.name, hex: col?.hex, surfaceName: i.surface ? data.surfaces.get(i.surface)?.name : undefined };
    })];
  }
  async function run(test: boolean) {
    setBusy(true);
    try { setOut(await call<Preview>('room-pipeline-preview', { room, selections: await selections(), customText: custom, test })); }
    catch (e) { notify((e as Error).message); }
    finally { setBusy(false); }
  }

  if (!info) return <div className="view center">Loading</div>;
  const node = info.nodes.find((n) => n.id === open);
  return (
    <div className="view rp" data-testid="room-pipeline">
      <div className="rp-main">
        <p className="hint rp-note" data-testid="rp-note">Read only: this is how the AI engine works today. Editing nodes comes later, after Meet agrees.</p>
        <div className="rp-canvas" data-testid="rp-canvas">
          {info.nodes.map((n, i) => (
            <div key={n.id} className="rp-step">
              {i > 0 && <svg className="rp-arrow" width="28" height="16" aria-hidden="true"><path d="M0 8h22M16 2l7 6-7 6" fill="none" stroke="currentColor" strokeWidth="2" /></svg>}
              <button className={`rp-node${open === n.id ? ' active' : ''}`} data-testid={`rp-node-${n.id}`} onClick={() => setOpen(open === n.id ? null : n.id)}>
                <span className="rp-num">{i + 1}</span><strong>{n.title}</strong><small>{n.source}</small>
              </button>
            </div>
          ))}
        </div>

        <section className="rp-preview">
          <h3>Preview prompt</h3>
          <div className="rp-form">
            <label>Demo area<select value={room} onChange={(e) => setRoom(e.target.value)} data-testid="rp-room">{info.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
            <label>Theme<select value={theme} onChange={(e) => setTheme(e.target.value)} data-testid="rp-theme"><option value="">None (changes only)</option>{info.themes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            <label>Budget<select value={budget} onChange={(e) => setBudget(e.target.value as Budget)} data-testid="rp-budget">{Object.keys(info.budgets).map((b) => <option key={b} value={b}>{info.budgetNames[b] ?? b}</option>)}</select></label>
            <label>Size<select value={size} onChange={(e) => setSize(e.target.value)}>{info.sizes.map((s) => <option key={s}>{s}</option>)}</select></label>
            <label className="rp-check"><input type="checkbox" checked={withProducts} onChange={(e) => setWithProducts(e.target.checked)} data-testid="rp-products" />Catalogue products</label>
            {!theme && <label>Client text<input value={custom} maxLength={300} onChange={(e) => setCustom(e.target.value)} /></label>}
            <button className="abtn primary" disabled={busy} onClick={() => run(false)} data-testid="rp-preview">Preview prompt</button>
            <button className="abtn" disabled={busy} onClick={() => run(true)} data-testid="rp-test">Test run</button>
          </div>
          {out && (
            <div className="rp-out" data-testid="rp-out">
              {out.request && <p className="rp-notsent" data-testid="rp-notsent">Test run: {out.request.note}</p>}
              <p className="hint">Room type {out.roomType} · products from {out.editsSource} · check {out.check ? 'on' : 'off (theme picture)'}{out.cache ? ` · cache ${out.cache.key}` : ' · not cached'}</p>
              <div className="rp-refs" data-testid="rp-refs">
                <figure><img src={out.photo} alt="" /><figcaption>1 · room photo</figcaption></figure>
                {out.refs.map((r) => <figure key={r.key} data-testid="rp-ref"><img src={r.url} alt="" /><figcaption>{r.place} · {r.for}</figcaption></figure>)}
              </div>
              <pre className="rp-prompt" data-testid="rp-prompt">{out.prompt}</pre>
              {out.request && <pre className="rp-prompt" data-testid="rp-request">{JSON.stringify(out.request, null, 2)}</pre>}
            </div>
          )}
        </section>
      </div>

      {node && (
        <aside className="rp-side" data-testid="rp-side">
          <div className="rp-side-head"><h3>{node.title}</h3><button className="abtn" onClick={() => setOpen(null)} aria-label="Close">✕</button></div>
          <p className="hint">From {node.source}</p>
          <pre className="rp-settings" data-testid="rp-settings">{JSON.stringify(node.settings, null, 2)}</pre>
          {node.blocks.map((b, i) => <details key={i} open={i === 0}><summary>{b.label}</summary><pre className="rp-prompt">{b.text}</pre></details>)}
        </aside>
      )}
    </div>
  );
}
