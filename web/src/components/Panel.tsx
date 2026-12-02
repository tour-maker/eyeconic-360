// Object panel: name, current choice, tabs (Options / Finish / Custom), content.
// Right column on desktop, bottom sheet on tablets in portrait and phones.
import { useEffect, useMemo, useRef, useState } from 'react';
import { loadPatch, type RoomAssets } from '../loader';
import { useStore } from '../store';
import type { Catalogue, Choice, Finish, Product, RoomObject } from '../types';

interface Props { assets: RoomAssets; catalogue: Catalogue }

// five visitor-facing groups; lacquer reads as a painted finish
const GROUPS: [string, string[]][] = [
  ['Paint', ['paint', 'lacquer']],
  ['Wood', ['wood']],
  ['Stone', ['stone']],
  ['Fabric', ['fabric']],
  ['Metal', ['metal']],
];

export function describe(choice: Choice | undefined, catalogue: Catalogue): string {
  if (!choice) return 'Original';
  const fin = (id?: string) => catalogue.finishes.find((f) => f.id === id)?.name;
  if (choice.kind === 'product') {
    const p = catalogue.products.find((x) => x.id === choice.product);
    return [p?.name ?? choice.product, choice.finish ? fin(choice.finish) : null].filter(Boolean).join(' in ');
  }
  if (choice.kind === 'finish') return fin(choice.finish) ?? choice.finish;
  return 'AI preview';
}

/** Crop of the room with this option in place (real patch thumbnail). */
function OptionThumb({ assets, obj, patch }: { assets: RoomAssets; obj: RoomObject; patch: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    loadPatch(assets, patch).then((img) => {
      const c = ref.current;
      if (!live || !c) return;
      const [x, y, w, h] = obj.bbox;
      // crop to the card's 16:10 shape around the object, with some room around it
      const aspect = c.width / c.height;
      let cw = Math.max(w * 1.25, (h * 1.25) * aspect), ch = cw / aspect;
      const [RW, RH] = assets.room.size;
      if (cw > RW) { cw = RW; ch = cw / aspect; }
      if (ch > RH) { ch = RH; cw = ch * aspect; }
      const sx = Math.min(RW - cw, Math.max(0, x + w / 2 - cw / 2));
      const sy = Math.min(RH - ch, Math.max(0, y + h / 2 - ch / 2));
      const k = c.width / cw;
      const tmp = document.createElement('canvas');
      tmp.width = img.width;
      tmp.height = img.height;
      tmp.getContext('2d')!.putImageData(img, 0, 0);
      const ctx = c.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(assets.base, sx, sy, cw, ch, 0, 0, c.width, c.height);
      ctx.drawImage(tmp, (x - sx) * k, (y - sy) * k, w * k, h * k);
      setReady(true);
    });
    return () => { live = false; };
  }, [assets, obj, patch]);
  return <canvas ref={ref} width={640} height={400} className={`thumb${ready ? ' ready' : ''}`} />;
}

export function Panel({ assets, catalogue }: Props) {
  const { room } = assets;
  const selectedId = useStore((s) => s.selectedId);
  const tab = useStore((s) => s.tab);
  const setTab = useStore((s) => s.setTab);
  const select = useStore((s) => s.select);
  const setChoice = useStore((s) => s.setChoice);
  const roomChoices = useStore((s) => s.choices[room.id]);
  const drawnAll = useStore((s) => s.drawn[room.id]);
  const choices = roomChoices ?? {};
  const drawn = drawnAll ?? [];
  const [more, setMore] = useState(false);
  const [tag, setTag] = useState<string | null>(null);
  useEffect(() => { setMore(false); setTag(null); }, [selectedId]);

  const obj = room.objects.find((o) => o.id === selectedId);
  const area = drawn.find((d) => d.id === selectedId);
  const type = obj ? catalogue.objectTypes[obj.type] : undefined;
  const current = selectedId ? choices[selectedId] : undefined;

  const groups = useMemo(() => {
    const ids = type ? type.finishes : catalogue.finishes.map((f) => f.id);
    const list = ids.map((id) => catalogue.finishes.find((f) => f.id === id)).filter(Boolean) as Finish[];
    return GROUPS.map(([name, keys]) => [name, list.filter((f) => keys.includes(f.group))] as const).filter(([, l]) => l.length);
  }, [type, catalogue]);

  if (!obj && !area) {
    return (
      <aside className="panel" data-testid="panel">
        <div className="panel-head fade" key="empty">
          <h2>{room.name}</h2>
          <p className="meta">Tap a gold dot to start.</p>
        </div>
        <div className="panel-body">
          <ul className="object-list">
            {room.objects.map((o) => (
              <li key={o.id}>
                <button onClick={() => select(o.id)} className={choices[o.id] ? 'changed' : ''}>
                  <span className="dot-mini" />
                  <span className="name">{o.label}</span>
                  <span className="meta">{describe(choices[o.id], catalogue)}</span>
                </button>
              </li>
            ))}
            {drawn.map((d) => (
              <li key={d.id}>
                <button onClick={() => select(d.id, 'finish')} className={choices[d.id] ? 'changed' : ''}>
                  <span className="dot-mini" />
                  <span className="name">{d.label}</span>
                  <span className="meta">{describe(choices[d.id], catalogue)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    );
  }

  const id = (obj?.id ?? area?.id)!;
  const label = obj?.label ?? area!.label;
  const products: Product[] = obj ? catalogue.products.filter((p) => p.type === obj.type) : [];
  const roomOptions = obj?.options ?? [];
  const allTags = [...new Set(products.flatMap((p) => p.tags))];
  const activeFinish = current && 'finish' in current ? current.finish : undefined;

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
      <div className="panel-head fade" key={id}>
        <button className="icon-btn close" onClick={() => select(null)} aria-label="Close">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
        </button>
        <h2>{label}</h2>
        <p className="meta" data-testid="current-choice">Now: {describe(current, catalogue)}</p>
      </div>
      <div className="tabs" role="tablist">
        {tabs.map(([t, name]) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)} data-testid={`tab-${t}`}>
            {name}
          </button>
        ))}
      </div>
      <div className="panel-body fade" key={`${id}-${tab}`}>
        {tab === 'options' && obj && (
          <>
            <div className="cards">
              {roomOptions.map((opt) => {
                const p = catalogue.products.find((x) => x.id === opt.product);
                if (!p) return null;
                const active = current?.kind === 'product' && current.product === p.id;
                const fin = catalogue.finishes.find((f) => f.id === p.finish);
                return (
                  <button key={p.id} className={`card${active ? ' active' : ''}`} onClick={() => pickProduct(p)} data-testid={`option-${p.id}`} aria-pressed={active}>
                    <OptionThumb assets={assets} obj={obj} patch={opt.patch} />
                    <span className="card-text">
                      <span className="name">{p.name}</span>
                      <span className="meta">{p.size} · {fin?.name}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="row-actions">
              <button className="text-btn" onClick={() => setMore((m) => !m)} aria-expanded={more}>{more ? 'Hide catalogue' : 'More from catalogue'}</button>
              {current && <button className="text-btn" onClick={() => setChoice(id, undefined, `${id}:original`)}>Show original</button>}
            </div>
            {more && (
              <div className="more">
                <div className="filters">
                  <button className={!tag ? 'active' : ''} onClick={() => setTag(null)}>All</button>
                  {allTags.map((t) => (
                    <button key={t} className={tag === t ? 'active' : ''} onClick={() => setTag(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
                  ))}
                </div>
                <ul className="more-list">
                  {products.filter((p) => !tag || p.tags.includes(tag)).map((p) => {
                    const ready = roomOptions.some((o) => o.product === p.id);
                    return (
                      <li key={p.id}>
                        <span className="chip" style={{ background: catalogue.finishes.find((f) => f.id === p.finish)?.hex }} />
                        <span className="more-text"><span className="name">{p.name}</span><span className="meta">{p.size}</span></span>
                        {ready ? <button className="pill" onClick={() => pickProduct(p)}>Show</button> : <span className="meta">Ask our team</span>}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </>
        )}
        {tab === 'finish' && (
          <>
            {current?.kind === 'product' && (
              <p className="meta note">Colours apply to your chosen {catalogue.products.find((p) => p.id === current.product)?.name}.</p>
            )}
            {groups.map(([g, list]) => (
              <section key={g} className="finish-group">
                <h3>{g}</h3>
                <div className="swatches">
                  {list.map((f) => (
                    <button key={f.id} className={`swatch${activeFinish === f.id ? ' active' : ''}`} onClick={() => pickFinish(f)} data-testid={`finish-${f.id}`} aria-pressed={activeFinish === f.id}>
                      <span className="chip" style={{ background: f.hex }} />
                      <span className="meta">{f.name}</span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
            {activeFinish && (
              <button
                className="text-btn"
                onClick={() => setChoice(id, current?.kind === 'product' ? { kind: 'product', product: current.product } : undefined, `${id}:no-finish`)}
              >
                Remove colour
              </button>
            )}
          </>
        )}
        {tab === 'custom' && (
          <div className="coming-soon" data-testid="custom-soon">
            <h3>Coming soon at the expo</h3>
            <p className="meta">Describe anything, or show us a photo, and see it in this room. Visit the Agneya stand to try it.</p>
          </div>
        )}
      </div>
    </aside>
  );
}
