// Object panel: header + Options / Finish / Custom tabs (right side on desktop, bottom sheet on tablets).
import { useEffect, useMemo, useRef, useState } from 'react';
import { loadPatch, type RoomAssets } from '../loader';
import { useStore } from '../store';
import type { Catalogue, Choice, Finish, Product, RoomObject } from '../types';
import { maskForDrawn } from './Stage';

interface Props { assets: RoomAssets; catalogue: Catalogue }

const GROUP_NAMES: Record<string, string> = { paint: 'Paint', wood: 'Wood', stone: 'Stone and tile', fabric: 'Fabric', metal: 'Metal', lacquer: 'Lacquer' };

export function describe(choice: Choice | undefined, catalogue: Catalogue): string {
  if (!choice) return 'Original';
  const fin = (id?: string) => catalogue.finishes.find((f) => f.id === id)?.name;
  if (choice.kind === 'product') {
    const p = catalogue.products.find((x) => x.id === choice.product);
    return [p?.name ?? choice.product, choice.finish ? fin(choice.finish) : fin(p?.finish)].filter(Boolean).join(', ');
  }
  if (choice.kind === 'finish') return fin(choice.finish) ?? choice.finish;
  return 'AI preview';
}

/** Crop of the room with this option in place (real patch thumbnail). */
function OptionThumb({ assets, obj, patch }: { assets: RoomAssets; obj: RoomObject; patch: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    loadPatch(assets, patch).then((img) => {
      if (!live || !ref.current) return;
      const [x, y, w, h] = obj.bbox;
      const pad = Math.max(w, h) * 0.12;
      const sx = Math.max(0, x - pad), sy = Math.max(0, y - pad);
      const sw = Math.min(assets.room.size[0] - sx, w + pad * 2), sh = Math.min(assets.room.size[1] - sy, h + pad * 2);
      const c = ref.current;
      const k = Math.min(c.width / sw, c.height / sh);
      const ctx = c.getContext('2d')!;
      const tmp = document.createElement('canvas');
      tmp.width = img.width;
      tmp.height = img.height;
      tmp.getContext('2d')!.putImageData(img, 0, 0);
      ctx.fillStyle = '#1d1712';
      ctx.fillRect(0, 0, c.width, c.height);
      const ox = (c.width - sw * k) / 2, oy = (c.height - sh * k) / 2;
      ctx.drawImage(assets.photo, sx, sy, sw, sh, ox, oy, sw * k, sh * k);
      ctx.drawImage(tmp, ox + (x - sx) * k, oy + (y - sy) * k, w * k, h * k);
    });
    return () => { live = false; };
  }, [assets, obj, patch]);
  return <canvas ref={ref} width={192} height={144} className="thumb" />;
}

function Swatch({ finish, active, onClick }: { finish: Finish; active: boolean; onClick: () => void }) {
  return (
    <button className={`swatch${active ? ' active' : ''}`} onClick={onClick} title={finish.name} data-testid={`finish-${finish.id}`}>
      <span className="chip" style={{ background: finish.hex }} />
      <span className="name">{finish.name}</span>
    </button>
  );
}

export function Panel({ assets, catalogue }: Props) {
  const { room } = assets;
  const selectedId = useStore((s) => s.selectedId);
  const tab = useStore((s) => s.tab);
  const setTab = useStore((s) => s.setTab);
  const select = useStore((s) => s.select);
  const setChoice = useStore((s) => s.setChoice);
  const choices = useStore((s) => s.choices[room.id]) ?? {};
  const drawn = useStore((s) => s.drawn[room.id]) ?? [];
  const setDrawMode = useStore((s) => s.setDrawMode);
  const [more, setMore] = useState(false);
  const [tag, setTag] = useState<string | null>(null);
  useEffect(() => { setMore(false); setTag(null); }, [selectedId]);

  const obj = room.objects.find((o) => o.id === selectedId);
  const area = drawn.find((d) => d.id === selectedId);
  const type = obj ? catalogue.objectTypes[obj.type] : undefined;
  const category = catalogue.categories.find((c) => c.id === type?.category);
  const current = selectedId ? choices[selectedId] : undefined;

  const finishes = useMemo(() => {
    const ids = type ? type.finishes : catalogue.finishes.map((f) => f.id);
    return ids.map((id) => catalogue.finishes.find((f) => f.id === id)).filter(Boolean) as Finish[];
  }, [type, catalogue]);
  const groups = useMemo(() => {
    const g = new Map<string, Finish[]>();
    finishes.forEach((f) => g.set(f.group, [...(g.get(f.group) ?? []), f]));
    return [...g.entries()];
  }, [finishes]);

  if (!obj && !area) {
    return (
      <aside className="panel" data-testid="panel">
        <div className="panel-head">
          <div className="eyebrow">{room.name}</div>
          <h2>Choose something to change</h2>
          <p className="muted">Tap a gold dot on the photo, or draw around anything.</p>
        </div>
        <div className="object-list">
          {room.objects.map((o) => (
            <button key={o.id} onClick={() => select(o.id)} className={choices[o.id] ? 'changed' : ''}>
              <span>{o.label}</span>
              <small>{describe(choices[o.id], catalogue)}</small>
            </button>
          ))}
          {drawn.map((d) => (
            <button key={d.id} onClick={() => select(d.id, 'finish')} className={choices[d.id] ? 'changed' : ''}>
              <span>{d.label}</span>
              <small>{describe(choices[d.id], catalogue)}</small>
            </button>
          ))}
          <button className="ghost" onClick={() => setDrawMode(true)}>+ Draw around something else</button>
        </div>
      </aside>
    );
  }

  const id = (obj?.id ?? area?.id)!;
  const label = obj?.label ?? area!.label;
  const products: Product[] = obj ? catalogue.products.filter((p) => p.type === obj.type) : [];
  const roomOptions = obj?.options ?? [];
  const optionFor = (pid: string) => roomOptions.find((o) => o.product === pid);
  const allTags = [...new Set(products.flatMap((p) => p.tags))];
  const activeFinish = current && 'finish' in current ? current.finish : undefined;
  const mask = obj ? assets.masks.get(obj.id) : area ? maskForDrawn(assets, area.id, area.polygon) : null;

  const pickProduct = (p: Product) => setChoice(id, { kind: 'product', product: p.id }, `${id}:${p.id}`);
  const pickFinish = (f: Finish) =>
    setChoice(
      id,
      current?.kind === 'product' ? { kind: 'product', product: current.product, finish: f.id } : { kind: 'finish', finish: f.id },
      `${id}:${f.id}`,
    );
  const tabs: ['options' | 'finish' | 'custom', string][] = obj
    ? [['options', 'Options'], ['finish', 'Finish'], ['custom', 'Custom']]
    : [['finish', 'Finish'], ['custom', 'Custom']];

  return (
    <aside className="panel" data-testid="panel">
      <div className="panel-head">
        <button className="close" onClick={() => select(null)} aria-label="Close">×</button>
        <div className="eyebrow">{category?.name ?? 'Your selection'}</div>
        <h2>{label}</h2>
        <p className="muted" data-testid="current-choice">Now: {describe(current, catalogue)}</p>
      </div>
      <div className="tabs" role="tablist">
        {tabs.map(([t, name]) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)} data-testid={`tab-${t}`}>
            {name}
          </button>
        ))}
      </div>
      <div className="panel-body">
        {tab === 'options' && obj && (
          <>
            <div className="section-title">Options for this room</div>
            <div className="cards">
              {roomOptions.map((opt) => {
                const p = catalogue.products.find((x) => x.id === opt.product);
                if (!p) return null;
                const active = current?.kind === 'product' && current.product === p.id;
                const fin = catalogue.finishes.find((f) => f.id === p.finish);
                return (
                  <button key={p.id} className={`card${active ? ' active' : ''}`} onClick={() => pickProduct(p)} data-testid={`option-${p.id}`}>
                    <OptionThumb assets={assets} obj={obj} patch={opt.patch} />
                    <span className="card-text">
                      <strong>{p.name}</strong>
                      <small>{p.size} · {fin?.name}</small>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="row-actions">
              <button className="link" onClick={() => setMore((m) => !m)}>{more ? 'Hide catalogue' : 'More from catalogue ›'}</button>
              {current && <button className="link" onClick={() => setChoice(id, undefined, `${id}:original`)}>Show original</button>}
            </div>
            {more && (
              <div className="more">
                <div className="filters">
                  <button className={!tag ? 'active' : ''} onClick={() => setTag(null)}>All</button>
                  {allTags.map((t) => (
                    <button key={t} className={tag === t ? 'active' : ''} onClick={() => setTag(t)}>{t}</button>
                  ))}
                </div>
                {products.filter((p) => !tag || p.tags.includes(tag)).map((p) => {
                  const ready = !!optionFor(p.id);
                  return (
                    <div key={p.id} className="more-row">
                      <span className="chip" style={{ background: catalogue.finishes.find((f) => f.id === p.finish)?.hex }} />
                      <span className="more-text"><strong>{p.name}</strong><small>{p.size} · {p.tags.join(', ')}</small></span>
                      {ready ? <button onClick={() => pickProduct(p)}>Show</button> : <span className="ask">Ask our team</span>}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
        {tab === 'finish' && (
          <>
            {current?.kind === 'product' && (
              <p className="muted small">The finish is applied to your chosen {describe({ kind: 'product', product: current.product }, catalogue).split(',')[0]}.</p>
            )}
            {groups.map(([g, list]) => (
              <div key={g} className="finish-group">
                <div className="section-title">{GROUP_NAMES[g] ?? g}</div>
                <div className="swatches">
                  {list.map((f) => <Swatch key={f.id} finish={f} active={activeFinish === f.id} onClick={() => pickFinish(f)} />)}
                </div>
              </div>
            ))}
            {activeFinish && (
              <button
                className="link"
                onClick={() =>
                  setChoice(id, current?.kind === 'product' ? { kind: 'product', product: current.product } : undefined, `${id}:no-finish`)
                }
              >
                Remove colour
              </button>
            )}
          </>
        )}
        {tab === 'custom' && <CustomBox roomId={room.id} objectId={id} label={label} hasMask={!!mask} />}
      </div>
    </aside>
  );
}

function CustomBox({ roomId, objectId, label }: { roomId: string; objectId: string; label: string; hasMask: boolean }) {
  const [prompt, setPrompt] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const generate = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const res = await fetch('./api/custom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, target: { objectId }, input: { prompt, refImage: file ? file.name : null } }),
      });
      const body = await res.json().catch(() => ({}));
      setStatus(res.ok ? 'Your AI preview is being made…' : body.detail ?? 'Custom needs internet. Everything else keeps working.');
    } catch {
      setStatus('Custom needs internet. Everything else keeps working.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="custom">
      <div className="section-title">Describe your {label.toLowerCase()}</div>
      <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="e.g. a wooden ceiling fan with a warm light" rows={3} />
      <label className="upload">
        <input type="file" accept="image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        {file ? `Photo: ${file.name}` : 'Or upload a photo of what you like'}
      </label>
      <button className="primary wide" disabled={busy || (!prompt.trim() && !file)} onClick={generate} data-testid="generate">
        {busy ? 'Sending…' : 'Generate (needs internet)'}
      </button>
      {status && <p className="notice" data-testid="custom-status">{status}</p>}
      <p className="muted small">Results are labelled “AI preview”. Our team can confirm the real product.</p>
    </div>
  );
}
