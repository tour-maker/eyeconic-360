// Object panel: name and current choice, then 3 ready options, Type, Finish and Colour.
// Right column on desktop, right drawer on tablets in landscape, bottom sheet with a drag handle on
// tablets in portrait and phones.
import { useEffect, useRef, useState } from 'react';
import { describe, fieldText, fieldsOf, groupName, optionsFor, previewSrc, readyOptions, typePreview, variantPreview, type StudioData } from '../data';
import { loadPatch, type RoomAssets } from '../loader';
import { useStore } from '../store';
import type { Choice, DataType, Palette, RoomObject, Variant } from '../types';
import { cropBackground, cropImgStyle } from '../crop';

interface Props { assets: RoomAssets; data: StudioData }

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
      let cw = Math.max(w * 1.25, h * 1.25 * aspect), ch = cw / aspect;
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

export type Snap = 'peek' | 'half' | 'full';
const ORDER: Snap[] = ['peek', 'half', 'full'];

/** Drag handle for the bottom sheet (peek / half / full). Drag up or down to move one step; a tap steps up, then back.
 *  Taps are handled on click (which lands on the handle itself), so the sheet moving can't pass the tap on to a card. */
function SheetHandle({ snap, setSnap, onClose }: { snap: Snap; setSnap(s: Snap): void; onClose(): void }) {
  const start = useRef<number | null>(null);
  const dragged = useRef(false);
  const i = ORDER.indexOf(snap);
  return (
    <button
      className="sheet-handle"
      aria-label={snap === 'full' ? 'Make the panel smaller' : 'Make the panel bigger'}
      data-testid="sheet-handle"
      onPointerDown={(e) => { start.current = e.clientY; dragged.current = false; }}
      onPointerMove={(e) => { if (start.current !== null && Math.abs(e.clientY - start.current) > 12) dragged.current = true; }}
      onPointerUp={(e) => {
        const s0 = start.current;
        start.current = null;
        if (s0 === null || !dragged.current) return;
        const dy = e.clientY - s0;
        if (dy < -32) setSnap(ORDER[Math.min(2, i + 1)]);
        else if (dy > 32) (i === 0 ? onClose() : setSnap(ORDER[i - 1]));
      }}
      onClick={() => {
        if (dragged.current) { dragged.current = false; return; }
        setSnap(snap === 'full' ? 'half' : ORDER[i + 1]);
      }}
    >
      <span />
    </button>
  );
}

export function Panel({ assets, data }: Props) {
  const room = { ...assets.room, objects: data.objectsOf(assets.room) };
  const [tab, setTab] = useState<'options' | 'custom'>('options');
  const selectedId = useStore((s) => s.selectedId);
  const select = useStore((s) => s.select);
  const setChoice = useStore((s) => s.setChoice);
  const roomChoices = useStore((s) => s.choices[room.id]);
  const drawnAll = useStore((s) => s.drawn[room.id]);
  const category = useStore((s) => s.category);
  const choices = roomChoices ?? {};
  const drawn = drawnAll ?? [];
  const [snap, setSnap] = useState<Snap>('half');
  useEffect(() => { setSnap('half'); setTab('options'); }, [selectedId]);
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => { bodyRef.current?.scrollTo(0, 0); }, [selectedId]);

  const obj = room.objects.find((o) => o.id === selectedId);
  const area = drawn.find((d) => d.id === selectedId);
  const current: Choice = (selectedId && choices[selectedId]) || {};
  const handle = <SheetHandle snap={snap} setSnap={setSnap} onClose={() => select(null)} />;

  if (!obj && !area) {
    const n = room.objects.length;
    const custom = room.id === 'custom';
    return (
      <aside className="panel" data-testid="panel" data-state="empty" data-snap={snap}>
        {handle}
        <div className="panel-head fade" key="empty">
          <p className="eyebrow">{custom ? 'Your own image' : `${n} objects to change`}</p>
          <h2>{room.name}</h2>
          <p className="meta">{custom ? 'Draw around anything to change it.' : 'Tap a pin on the photo to start.'}</p>
          {custom && (
            <>
              <button className="btn primary panel-cta" onClick={() => useStore.getState().setDrawMode(true)} data-testid="panel-start-drawing">Start drawing</button>
              <p className="meta">Your file stays on this device.</p>
            </>
          )}
        </div>
        <div className="panel-body" ref={bodyRef}>
          <ul className="object-list">
            {room.objects.map((o) => {
              const dim = !!category && data.categoryOf(room.id, o.id)?.id !== category;
              return (
                <li key={o.id} className={dim ? 'dim' : ''}>
                  <button onClick={() => select(o.id)} className={choices[o.id] ? 'changed' : ''}>
                    <span className="dot-mini" />
                    <span className="name">{o.label}</span>
                    <span className="meta">{describe(choices[o.id], data, data.typeOf(room.id, o.id)?.id)}</span>
                  </button>
                </li>
              );
            })}
            {drawn.map((d) => (
              <li key={d.id}>
                <button onClick={() => select(d.id)} className={choices[d.id] ? 'changed' : ''}>
                  <span className="dot-mini" />
                  <span className="name">{d.label}</span>
                  <span className="meta">{describe(choices[d.id], data)}</span>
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
  const own = obj ? data.typeOf(room.id, obj.id) : undefined;
  const types = obj ? data.typesFor(room.id, obj.id) : [];
  const type = data.types.get(current.type ?? '') ?? own;
  const crop = type && data.categoryOfType.get(type.id);
  const cat = obj ? data.categoryOf(room.id, obj.id) : undefined;
  const options = obj ? readyOptions(obj) : [];
  const offered = type ? optionsFor(type, current.variant) : null;
  const surfaces = offered?.options ?? (data.dataset.optionGroups.find((g) => g.id === 'finish')?.options ?? []);
  const group = type ? groupName(data.dataset, type.optionGroup) : 'Finish';
  const palettes: Palette[] = offered
    ? [{ id: type!.id, name: type!.name, colours: offered.colours }]
    : (['paint', 'wood', 'stone', 'fabric', 'metal'].map((p) => data.dataset.palettes.find((x) => x.id === p)).filter(Boolean) as Palette[]);

  const update = (next: Choice, what: string) => setChoice(id, next, `${id}:${what}`);
  const toggle = <K extends keyof Choice>(key: K, value: string) =>
    update({ ...current, [key]: current[key] === value ? undefined : value }, value);

  return (
    <aside className="panel" data-testid="panel" data-state="object" data-snap={snap}>
      {handle}
      <div className="panel-head fade" key={id}>
        <button className="icon-btn close" onClick={() => select(null)} aria-label="Close">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
        </button>
        <p className="eyebrow">{type ? (cat?.name === type.name ? type.name : `${cat?.name} · ${type.name}`) : 'Drawn area'}</p>
        <h2>{label}</h2>
        <p className="meta now" data-testid="current-choice">{describe(current, data, own?.id)}</p>
      </div>
      <div className="panel-body fade" key={`${id}-body`} ref={bodyRef}>
        <div className="seg tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'options'} className={tab === 'options' ? 'active' : ''} onClick={() => setTab('options')} data-testid="tab-options">Our options</button>
          <button role="tab" aria-selected={tab === 'custom'} className={tab === 'custom' ? 'active' : ''} onClick={() => setTab('custom')} data-testid="tab-custom">Custom</button>
        </div>
        {tab === 'custom' && <CustomTab key={id} current={current} update={update} />}
        {tab === 'options' && <>
        {obj && (
          <section className="block">
            <h3 className="eyebrow">Ready options</h3>
            {options.length ? (
              <div className="cards">
                {options.map((opt) => {
                  const p = data.catalogue.products.find((x) => x.id === opt.product);
                  if (!p) return null;
                  const active = current.product === p.id;
                  return (
                    <button
                      key={p.id}
                      className={`card${active ? ' active' : ''}`}
                      onClick={() => update({ ...current, product: active ? undefined : p.id, colour: undefined }, p.id)}
                      data-testid={`option-${p.id}`}
                      aria-pressed={active}
                    >
                      <OptionThumb assets={assets} obj={obj} patch={opt.patch} />
                      <span className="card-text">
                        <span className="card-name">{p.name}</span>
                        <span className="meta">{p.size} · {data.colours.get(p.finish)?.name}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="meta">Our team is preparing options for this.</p>
            )}
          </section>
        )}
        {type && (
          <section className="block">
            <h3 className="eyebrow">Type</h3>
            {types.length > 1 ? (
              <div className="type-chips" role="group" aria-label="Type">
                {types.map((t) => (
                  <button key={t.id} className={`type-chip${t.id === type.id ? ' active' : ''}`} aria-pressed={t.id === type.id} data-testid={`type-${t.id}`}
                    onClick={() => t.id !== type.id && update({ ...current, type: t.id === own!.id ? undefined : t.id, variant: undefined, surface: undefined, colour: undefined }, `type-${t.id}`)}>
                    <Preview {...typePreview(t, data.libraryOf, 120)} category={data.categoryOfType.get(t.id)} /><span>{t.name}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="type-head" data-testid="type-head">
                <Preview {...typePreview(type, data.libraryOf, 160)} category={crop} />
                <span><span className="card-name">{type.name}</span><span className="meta">{type.variants.length} {type.variants.length === 1 ? 'variant' : 'variants'}</span></span>
              </div>
            )}
          </section>
        )}
        {type && type.variants.length > 0 && (
          <section className="block">
            <h3 className="eyebrow">Variant</h3>
            <div className="variant-tiles" role="group" aria-label="Variant">
              {type.variants.map((v) => (
                <button key={v.id} className={`variant-tile${current.variant === v.id ? ' active' : ''}`} aria-pressed={current.variant === v.id} onClick={() => toggle('variant', v.id)} data-testid={`variant-${v.id}`}>
                  <Preview {...variantPreview(type, v, data.libraryOf, undefined, 200)} category={crop} />
                  <span className="card-name">{v.name}</span>
                  <span className="meta">{v.spec.startsWith(`${v.name} · `) ? v.spec.slice(v.name.length + 3) : v.spec}</span>
                  <Specs type={type} v={v} />
                </button>
              ))}
            </div>
            <p className="meta note">The photo shows your finish and colour. Type and variant are saved with your design.</p>
          </section>
        )}
        {surfaces.length > 0 && (
          <section className="block">
            <h3 className="eyebrow">{group}</h3>
            <div className="chips" role="group" aria-label={group}>
              {surfaces.map((f) => (
                <button key={f.id} className={`chip-btn${current.surface === f.id ? ' active' : ''}`} aria-pressed={current.surface === f.id} onClick={() => toggle('surface', f.id)} data-testid={`surface-${f.id}`}>
                  {f.name}
                </button>
              ))}
            </div>
          </section>
        )}
        <section className="block">
          <h3 className="eyebrow">Colour</h3>
          {current.product && <p className="meta note">Colours apply to your chosen option.</p>}
          {palettes.map((p) => (
            <div key={p.id} className="palette">
              {palettes.length > 1 && <p className="meta palette-name">{p.name}</p>}
              <div className="swatches">
                {p.colours.map((c) => (
                  <button key={c.id} className={`swatch${current.colour === c.id ? ' active' : ''}`} onClick={() => toggle('colour', c.id)} data-testid={`colour-${c.id}`} aria-pressed={current.colour === c.id}>
                    <span className="chip" style={c.preview && !c.previewPlaceholder ? cropBackground(previewSrc(c.preview), crop, 1, c.hex) : { background: c.hex }} />
                    <span className="meta">{c.name}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>
        </>}
        {choices[id] && (
          <div className="row-actions">
            <button className="text-btn" onClick={() => update({}, 'original')} data-testid="show-original">Show original</button>
          </div>
        )}
      </div>
    </aside>
  );
}

/** Square preview image; drawn placeholders carry a small mark. */
/** Square preview; real images show the part that matters for the category, drawn placeholders carry a small mark. */
function Preview({ src, placeholder, category }: { src: string; placeholder: boolean; category?: string }) {
  return (
    <span className={`preview${placeholder ? ' placeholder' : ''}`}>
      <img src={src} alt="" style={placeholder ? undefined : cropImgStyle(category, 1)} />
    </span>
  );
}

/** Admin fields marked "show to visitors". */
function Specs({ type, v }: { type: DataType; v: Variant }) {
  const rows = fieldsOf(type, v).filter((f) => f.show).map((f) => [f.label, fieldText(f, v.fields[f.id])] as const).filter(([, t]) => t);
  if (!rows.length) return null;
  return <span className="specs" data-testid="specs">{rows.map(([l, t]) => <span key={l}><span className="meta">{l}</span> {t}</span>)}</span>;
}

/** Custom tab: the request is saved with the design; making the image comes later. The photo stays on the device. */
function CustomTab({ current, update }: { current: Choice; update(c: Choice, what: string): void }) {
  const [text, setText] = useState(current.note ?? '');
  const [url, setUrl] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return (
    <section className="block custom-tab" data-testid="custom-tab">
      <p className="soon-tag">AI preview coming soon</p>
      <label className="ff"><span>Describe what you want</span>
        <textarea rows={4} maxLength={300} value={text} placeholder="A curved sofa in sage boucle with brass legs" onChange={(e) => setText(e.target.value)} data-testid="custom-text" />
      </label>
      <button className="btn" onClick={() => file.current?.click()}>{current.refName ? 'Change reference photo' : 'Add a reference photo'}</button>
      <input ref={file} type="file" hidden accept="image/*" data-testid="custom-ref" onChange={(e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        if (f.size > 20 * 1024 * 1024 || !f.type.startsWith('image/')) return useStore.getState().notify('Please choose an image under 20 MB.');
        setUrl(URL.createObjectURL(f));
        update({ ...current, refName: f.name.slice(0, 80) }, 'custom-ref');
      }} />
      {url && <img className="ref-thumb" src={url} alt="Your reference" />}
      {current.refName && <p className="meta">{current.refName} · your photo stays on this device.</p>}
      <button className="btn primary" disabled={(text.trim() || undefined) === current.note} onClick={() => { update({ ...current, note: text.trim() || undefined }, 'custom-note'); useStore.getState().notify('Saved with your design'); }} data-testid="custom-save">Save request</button>
      <p className="meta">Our designer sees your request with your design. The photo does not change yet.</p>
    </section>
  );
}
