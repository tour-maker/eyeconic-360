// Room pipeline (read only): Meet's AI engine as a node graph on the shared admin canvas (Canvas.tsx / Card.tsx, React
// Flow: zoom, pan, fit). Pick an example at the top: the server (api/_roomPipeline.ts) builds it with his own functions
// and every node fills with its real value. Click a node for the full text, settings and the file + function it comes
// from. The Final prompt shows his exact prompt, coloured by the node each part came from. Test run shows the request
// and never sends it. No model is called from this view.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Edge } from '@xyflow/react';
import type { Catalogue, Dataset, Room } from '../types';
import { buildData } from '../data';
import { themeItems } from '../themeItems';
import type { Budget } from '../../db/restyle.mjs';
import { Canvas } from './Canvas';
import type { CardNode } from './Card';

type Block = { label: string; text: string };
type About = { id: string; title: string; source: string; settings: Record<string, unknown>; blocks: Block[] };
type Info = { rooms: { id: string; name: string }[]; themes: { id: string; name: string }[]; budgets: Record<string, string>; budgetNames: Record<string, string>; sizes: string[]; nodes: About[] };
type Value = { title?: string; summary: string; text: string; image?: string | null; place?: number | null; settings: Record<string, unknown> };
type Span = { start: number; end: number; node: string; label: string };
type Preview = {
  prompt: string; roomType: string; editsSource: string; photo: string; check: boolean;
  refs: { key: string; url: string; place: number; for: string }[];
  values: Record<string, Value>; products: string[]; spans: Span[];
  request?: Record<string, unknown> & { note: string };
};

// node colours: the card strip and the prompt highlight of that node's text
const COLOUR: Record<string, string> = {
  theme: '#B48CFF', budget: '#F2A541', roomtype: '#4CC9F0', photo: '#5B8DEF', product: '#86BA3A', edit: '#FF7A66',
  builder: '#A3A9B6', prompt: '#E9E9EC', model: '#36C5A0', check: '#F7D154', retry: '#F28C9B', cache: '#7FB3FF', output: '#C9D16B',
};
const kindOf = (id: string) => (id.startsWith('product-') ? 'product' : id);
const colourOf = (id: string) => COLOUR[kindOf(id)] ?? '#888';
const BEFORE = ['theme', 'budget', 'roomtype', 'photo'];
const AFTER = ['edit', 'builder', 'prompt', 'model', 'check', 'retry', 'cache', 'output'];
const W = 230, GAP = 70, PH = 92, H = 150;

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
  const [fit, setFit] = useState(0);

  useEffect(() => { call<Info>('room-pipeline').then(setInfo).catch((e) => notify(e.message)); }, [notify]);

  // the catalogue products the studio would send with this theme (src/themeItems.ts + the mapping in Studio applyTheme)
  const selections = useCallback(async () => {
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
  }, [theme, budget, size, withProducts, room, dataset, info]);

  const run = useCallback(async (test: boolean) => {
    setBusy(true);
    try {
      const p = await call<Preview>('room-pipeline-preview', { room, selections: await selections(), customText: custom, test });
      setOut(p);
      if (test) setOpen('test');
      else setFit((k) => k + 1);
    } catch (e) { notify((e as Error).message); }
    finally { setBusy(false); }
  }, [room, selections, custom, notify]);

  // every change of the example rebuilds the graph (a short wait while typing client text)
  useEffect(() => {
    if (!info) return;
    const t = window.setTimeout(() => { void run(false); }, custom ? 400 : 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info, room, theme, budget, size, withProducts, custom]);

  const about = useCallback((id: string) => info?.nodes.find((n) => n.id === kindOf(id)), [info]);

  const { nodes, edges, ids } = useMemo(() => {
    const nodes: CardNode[] = [], edges: Edge[] = [];
    if (!info || !out) return { nodes, edges, ids: [] as { id: string }[] };
    const prods = out.products;
    const prodH = prods.length * (PH + 14) - 14;
    // two rows read left to right: inputs -> prompt builder, then final prompt -> output
    const mid = Math.max(prodH, 260) / 2;
    // the wrap line (prompt builder -> final prompt) runs halfway between the rows: keep it below the product column
    const row2 = Math.max(mid * 2 + 140, mid * 3 - 20);
    let x = 0, step = 0;
    const card = (id: string, y: number, h: number) => {
      const a = about(id)!, v = out.values[id];
      const product = id.startsWith('product-');
      nodes.push({
        id, type: 'card', position: { x, y },
        data: {
          strip: colourOf(id), kind: product ? 'rpprod' : 'rp', key: id, height: product ? h : undefined, name: a.title,
          badge: product ? `${step} · PRODUCT${v?.place ? ` · IMAGE ${v.place}` : ''}` : `${step} · ${a.title.toUpperCase()}`,
          title: product ? (v?.title ?? 'Product') : a.title,
          subtitle: v?.summary,
          thumb: product || id === 'photo' ? (v?.image ? <img src={v.image} alt="" data-testid={product ? 'rp-product-img' : 'rp-photo-img'} /> : <div className="thumb-wait" />) : undefined,
          inputs: id !== 'theme', outputs: id !== 'output',
          body: <div className="rp-val" data-testid={`rp-node-${id}`}>{product ? null : snippet(id, v, out)}</div>,
        },
      });
    };
    const chain: string[] = [];
    const height = (id: string) => (id === 'photo' ? 220 : id === 'prompt' ? 260 : H);
    for (const id of BEFORE) { step++; card(id, mid - height(id) / 2, height(id)); chain.push(id); x += W + GAP; }
    if (prods.length) {
      step++;
      prods.forEach((id, i) => { card(id, mid - prodH / 2 + i * (PH + 14), PH); });
      x += W + GAP;
    }
    for (const id of AFTER) {
      step++;
      if (id === 'prompt') x = 0;
      const y = AFTER.indexOf(id) >= AFTER.indexOf('prompt') ? row2 + (260 - height(id)) / 2 : mid - height(id) / 2;
      card(id, y, height(id)); chain.push(id); x += W + GAP;
    }
    const link = (a: string, b: string, colour?: string) => edges.push({ id: `${a}->${b}`, source: a, target: b, type: b === 'prompt' ? 'smoothstep' : undefined, style: colour ? { stroke: colour, strokeWidth: 1.5, opacity: 0.7 } : undefined });
    for (let i = 0; i < chain.length - 1; i++) {
      if (chain[i] === 'photo' && prods.length) { prods.forEach((p) => { link('photo', p, COLOUR.product); link(p, 'edit', COLOUR.product); }); continue; }
      link(chain[i], chain[i + 1]);
    }
    // a narrow screen (tablet) opens on the inputs (rules, photo, products) at a readable size; pan along, or fit to see all
    const open = window.innerWidth < 1200 ? nodes.filter((n) => BEFORE.includes(n.id) || n.id.startsWith('product-')) : nodes;
    return { nodes, edges, ids: open.map((n) => ({ id: n.id })) };
  }, [info, out, about]);

  if (!info) return <div className="view center">Loading</div>;
  const a = open && open !== 'test' ? about(open) : null;
  const v = open && out ? out.values[open] : null;
  const roomName = info.rooms.find((r) => r.id === room)?.name ?? room;

  return (
    <div className="view rp" data-testid="room-pipeline">
      <div className="rp-bar" data-testid="rp-bar">
        <label>Demo area<select value={room} onChange={(e) => setRoom(e.target.value)} data-testid="rp-room">{info.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        <label>Theme<select value={theme} onChange={(e) => setTheme(e.target.value)} data-testid="rp-theme"><option value="">None (changes only)</option>{info.themes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label>Budget<select value={budget} onChange={(e) => setBudget(e.target.value as Budget)} data-testid="rp-budget">{Object.keys(info.budgets).map((b) => <option key={b} value={b}>{info.budgetNames[b] ?? b}</option>)}</select></label>
        <label>Size<select value={size} onChange={(e) => setSize(e.target.value)} data-testid="rp-size">{info.sizes.map((s) => <option key={s}>{s}</option>)}</select></label>
        <label className="rp-check"><input type="checkbox" checked={withProducts} onChange={(e) => setWithProducts(e.target.checked)} data-testid="rp-products" />Catalogue products</label>
        {!theme && <label className="rp-text">Client text<input value={custom} maxLength={300} placeholder="optional" onChange={(e) => setCustom(e.target.value)} data-testid="rp-custom" /></label>}
        <button className="abtn" disabled={busy || !out} onClick={() => run(true)} data-testid="rp-test">Test run</button>
        <span className="rp-busy" aria-live="polite">{busy ? 'Building…' : out ? `${roomName} · ${out.products.length} products` : ''}</span>
        <p className="hint rp-note" data-testid="rp-note">Read only. Editing nodes comes later, after Meet agrees.</p>
      </div>

      <div className="rp-body">
        {out ? (
          <Canvas nodes={nodes} edges={edges} first={ids} testId="rp-canvas" onNodeClick={(id) => setOpen(id)} onPaneClick={() => setOpen(null)} focus={{ key: fit, ids: ids.map((n) => n.id) }} />
        ) : <div className="view center">Building the example</div>}

        {open === 'test' && out?.request && (
          <aside className="rp-side" data-testid="rp-side">
            <div className="rp-side-head"><h3>Test run</h3><button className="abtn small" onClick={() => setOpen(null)} aria-label="Close">✕</button></div>
            <p className="rp-notsent" data-testid="rp-notsent">Test run: {out.request.note}. Nothing was sent to a model.</p>
            <p className="hint">The request startGeneration would hand to the first model (db/generate.mjs · runJob()).</p>
            <pre className="rp-pre rp-final" data-testid="rp-request">{JSON.stringify(out.request, null, 2)}</pre>
          </aside>
        )}

        {a && out && (
          <aside className="rp-side" data-testid="rp-side">
            <div className="rp-side-head">
              <h3 style={{ ['--strip' as string]: colourOf(open!) }}><span className="rp-dot" />{v?.title ?? a.title}</h3>
              <button className="abtn small" onClick={() => setOpen(null)} aria-label="Close">✕</button>
            </div>
            <p className="rp-source" data-testid="rp-source">From <code>{a.source}</code></p>
            {v?.image && <img className="rp-side-img" src={v.image} alt="" />}
            {open === 'prompt' ? <PromptView out={out} about={about} onPick={setOpen} /> : (
              <>
                <h4>This example</h4>
                <p className="rp-sum">{v?.summary}</p>
                {v?.text && <pre className="rp-pre" data-testid="rp-value">{v.text}</pre>}
                <PromptBits out={out} id={open!} />
              </>
            )}
            <h4>Settings</h4>
            <pre className="rp-pre" data-testid="rp-settings">{JSON.stringify({ ...(v?.settings ?? {}), ...a.settings }, null, 2)}</pre>
            {a.blocks.length > 0 && <h4>In Meet's code</h4>}
            {a.blocks.map((b, i) => <details key={i}><summary>{b.label}</summary><pre className="rp-pre">{b.text}</pre></details>)}
          </aside>
        )}
      </div>
    </div>
  );
}

/** Short value on the card itself. */
function snippet(id: string, v: Value | undefined, out: Preview) {
  if (!v) return null;
  if (id === 'prompt') {
    const parts = [...new Set(out.spans.map((s) => kindOf(s.node)))];
    return (
      <>
        <div className="rp-snip mono">{out.prompt.slice(0, 220)}…</div>
        <div className="rp-legend-mini">{parts.map((k) => <span key={k} style={{ background: COLOUR[k] }} title={k} />)}</div>
      </>
    );
  }
  if (id === 'photo') return null;
  return v.text ? <div className="rp-snip">{v.text}</div> : null;
}

/** Where this node's text sits in the final prompt (the located spans). */
function PromptBits({ out, id }: { out: Preview; id: string }) {
  const mine = out.spans.filter((s) => s.node === id);
  if (!mine.length) return null;
  return (
    <>
      <h4>In the final prompt</h4>
      {mine.slice(0, 6).map((s, i) => <pre key={i} className="rp-pre rp-hl" style={{ ['--hl' as string]: colourOf(id) }}><small>{s.label} · chars {s.start}-{s.end}</small>{'\n'}{out.prompt.slice(s.start, s.end)}</pre>)}
      {mine.length > 6 && <p className="hint">and {mine.length - 6} more</p>}
    </>
  );
}

/** The exact prompt, each located part coloured by its node. */
function PromptView({ out, about, onPick }: { out: Preview; about(id: string): About | undefined; onPick(id: string): void }) {
  const pieces: { text: string; span?: Span }[] = [];
  let at = 0;
  for (const s of out.spans) {
    if (s.start > at) pieces.push({ text: out.prompt.slice(at, s.start) });
    pieces.push({ text: out.prompt.slice(s.start, s.end), span: s });
    at = s.end;
  }
  if (at < out.prompt.length) pieces.push({ text: out.prompt.slice(at) });
  const legend = [...new Map(out.spans.map((s) => [kindOf(s.node), s])).values()];
  return (
    <>
      <h4>Exact prompt ({out.prompt.length} characters)</h4>
      <div className="rp-legend" data-testid="rp-legend">
        {legend.map((s) => <button key={s.node} className="rp-chip" style={{ ['--hl' as string]: colourOf(s.node) }} onClick={() => onPick(s.node)}>{about(s.node)?.title ?? s.node}</button>)}
        <span className="rp-chip plain">plain = Prompt builder template</span>
      </div>
      <pre className="rp-pre rp-final" data-testid="rp-prompt">
        {pieces.map((p, i) => p.span
          ? <mark key={i} data-testid="rp-span" data-node={p.span.node} title={`${about(p.span.node)?.title ?? p.span.node} · ${p.span.label}`} style={{ ['--hl' as string]: colourOf(p.span.node) }}>{p.text}</mark>
          : <span key={i}>{p.text}</span>)}
      </pre>
      <h4>Images sent with it</h4>
      <div className="rp-refs" data-testid="rp-refs">
        <figure><img src={out.photo} alt="" /><figcaption>1 · room photo</figcaption></figure>
        {out.refs.map((r) => <figure key={r.key} data-testid="rp-ref"><img src={r.url} alt="" /><figcaption>{r.place} · {r.for}</figcaption></figure>)}
      </div>
    </>
  );
}
