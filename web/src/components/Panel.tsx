// Object panel, step by step: Type -> Variant -> Finish / Fabric / Material -> Colour, with picture tiles at every step.
// Desktop: in the right column. Tablet: right drawer in landscape, bottom sheet in portrait. Phone: bottom sheet
// (peek / half / full). It stays mounted, so rotating keeps the open object, the step and the scroll.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SmallImg } from './SmallImg';
import { choiceThumb, describe, fieldText, groupName, optionsFor, previewSrc, readyOptions, shortChoice, slotChanges, suggestionsFor, typePreview, variantPreview, visitorFields, type StudioData } from '../data';
import { loadPatch, type RoomAssets } from '../loader';
import { useStore, type Step4 } from '../store';
import type { Choice, Colour, DataType, RoomObject, SlotChoice, Variant, VariantOption } from '../types';
import { cropBackground, cropImgStyle } from '../crop';
import { LineIcon } from './CategoryBar';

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

/** Drag handle for the bottom sheet. Drag up or down one step; a tap steps up, then back. */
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

const Check = () => (
  <span className="tile-check" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="14" height="14"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
  </span>
);

/** Picture tile: full image, name on a glass label, a thin red ring and a check when chosen. */
function Tile({ active, onClick, testid, label, className = '', image, under }: { active: boolean; onClick(): void; testid: string; label: string; className?: string; image: ReactNode; under?: ReactNode }) {
  return (
    <button className={`tile ${className}${active ? ' active' : ''}`} aria-pressed={active} onClick={onClick} data-testid={testid}>
      <span className="tile-img">{image}<span className="tile-label card-name">{label}</span>{active && <Check />}</span>
      {under}
    </button>
  );
}

export function Panel({ assets, data }: Props) {
  const room = { ...assets.room, objects: data.objectsOf(assets.room) };
  const selectedId = useStore((s) => s.selectedId);
  const chooser = useStore((s) => s.chooser);
  const select = useStore((s) => s.select);
  const roomChoices = useStore((s) => s.choices[room.id]);
  const drawnAll = useStore((s) => s.drawn[room.id]);
  const choices = roomChoices ?? {};
  const drawn = drawnAll ?? [];
  const obj = room.objects.find((o) => o.id === selectedId);
  const area = drawn.find((d) => d.id === selectedId);
  const open = !!(obj || area || chooser);
  const snap = useStore((s) => s.snap);
  const setSnap = useStore((s) => s.setSnap);

  const handle = <SheetHandle snap={snap} setSnap={setSnap} onClose={() => select(null)} />;
  let body: ReactNode = null;
  if (obj || area) body = <Steps key={(obj?.id ?? area!.id)} assets={assets} data={data} obj={obj} areaId={area?.id} areaLabel={area?.label} current={(selectedId && choices[selectedId]) || {}} roomChoices={choices} />;
  else if (chooser) body = <Chooser data={data} roomId={room.id} objects={room.objects.filter((o) => data.categoryOf(room.id, o.id)?.id === chooser)} choices={choices} catId={chooser} />;

  return (
    <aside className="panel glass" data-testid="panel" data-open={open} data-state={obj || area ? 'object' : chooser ? 'chooser' : 'empty'} data-snap={snap} aria-hidden={!open} ref={(el) => { if (el) el.toggleAttribute('inert', !open); }}>
      {handle}
      {body}
    </aside>
  );
}

/** A category with more than one object: which one? */
function Chooser({ data, roomId, objects, choices, catId }: { data: StudioData; roomId: string; objects: RoomObject[]; choices: Record<string, Choice>; catId: string }) {
  const select = useStore((s) => s.select);
  const cat = data.dataset.categories.find((c) => c.id === catId);
  return (
    <div className="panel-inner fade" key={catId}>
      <header className="panel-head">
        <p className="eyebrow">{objects.length} in this room</p>
        <h2>{cat?.name ?? 'Choose'}</h2>
        <button className="icon-btn close" onClick={() => select(null)} aria-label="Close"><X /></button>
      </header>
      <div className="panel-body">
        <ul className="object-list">
          {objects.map((o) => (
            <li key={o.id}>
              <button onClick={() => select(o.id)} className={choices[o.id] ? 'changed' : ''} data-testid={`choose-${o.id}`}>
                <span className="obj-icon"><LineIcon name={cat?.icon ?? 'all'} size={18} /></span>
                <span className="name">{o.label}</span>
                <span className="meta">{describe(choices[o.id], data, data.typeOf(roomId, o.id)?.id)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const X = () => <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;

function Steps({ assets, data, obj, areaId, areaLabel, current, roomChoices }: { assets: RoomAssets; data: StudioData; obj?: RoomObject; areaId?: string; areaLabel?: string; current: Choice; roomChoices: Record<string, Choice> }) {
  const room = assets.room;
  const id = (obj?.id ?? areaId)!;
  const select = useStore((s) => s.select);
  const setChoice = useStore((s) => s.setChoice);
  const setStep = useStore((s) => s.setStep);
  const saved = useStore((s) => s.steps[id]);
  const [tab, setTab] = useState<'options' | 'custom'>('options');
  const bodyRef = useRef<HTMLDivElement>(null);
  // Rotating the device resizes the sheet; keep the list where the visitor left it.
  useEffect(() => {
    const el = bodyRef.current; if (!el) return;
    let last = el.scrollTop; let resizing = 0;
    const onScroll = () => { if (!resizing) last = el.scrollTop; };
    const onResize = () => { window.clearTimeout(resizing); resizing = window.setTimeout(() => { el.scrollTop = last; resizing = 0; }, 120); };
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    return () => { el.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onResize); window.clearTimeout(resizing); };
  }, []);

  const own = obj ? data.typeOf(room.id, obj.id) : undefined;
  const types = obj ? data.typesFor(room.id, obj.id) : [];
  const type = data.types.get(current.type ?? '') ?? own;
  const crop = type && data.categoryOfType.get(type.id);
  const cat = obj ? data.categoryOf(room.id, obj.id) : undefined;
  const looks = obj ? readyOptions(obj) : [];
  const offered = type ? optionsFor(type, current.variant) : null;
  const libFinish = data.dataset.optionGroups.find((g) => g.id === 'finish')?.options ?? [];
  const surfaces: VariantOption[] = offered ? offered.options : libFinish.map((o) => ({ id: o.id, name: o.name, hex: o.hex }));
  const group = type ? groupName(data.dataset, type.optionGroup) || 'Finish' : 'Finish';
  const colours: Colour[] = offered ? offered.colours : ['paint', 'wood', 'stone', 'fabric', 'metal'].flatMap((p) => data.dataset.palettes.find((x) => x.id === p)?.colours ?? []);

  const steps: { id: Step4; name: string; done: boolean }[] = [];
  if (type) steps.push({ id: 'type', name: 'Type', done: !!(current.type || current.product) });
  if (type && type.variants.length) steps.push({ id: 'variant', name: 'Variant', done: !!current.variant });
  if (surfaces.length && type?.optionGroup !== 'none') steps.push({ id: 'finish', name: group, done: !!current.surface });
  steps.push({ id: 'colour', name: 'Colour', done: !!current.colour });
  const step = steps.find((s) => s.id === saved)?.id ?? steps[0].id;
  const at = steps.findIndex((s) => s.id === step);
  const go = (s: Step4) => { setStep(id, s); bodyRef.current?.scrollTo({ top: 0 }); };
  const next = () => at < steps.length - 1 && go(steps[at + 1].id);

  const update = (c: Choice, what: string) => setChoice(id, c, `${id}:${what}`);
  /** choose (and move on), or tap again to undo the choice */
  const choose = <K extends keyof Choice>(key: K, value: string, extra: Partial<Choice> = {}) => {
    const off = current[key] === value;
    update({ ...current, ...extra, [key]: off ? undefined : value }, value);
    if (!off) next();
  };

  return (
    <div className="panel-inner fade" key={id}>
      <header className="panel-head">
        <p className="eyebrow">{type ? (cat?.name === type.name ? type.name : `${cat?.name} · ${type.name}`) : 'Drawn area'}</p>
        <h2>{obj?.label ?? areaLabel}</h2>
        <p className="meta now" data-testid="current-choice">{describe(current, data, own?.id)}</p>
        <button className="icon-btn close" onClick={() => select(null)} aria-label="Close"><X /></button>
        <div className="seg tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'options'} className={tab === 'options' ? 'active' : ''} onClick={() => setTab('options')} data-testid="tab-options">Our options</button>
          <button role="tab" aria-selected={tab === 'custom'} className={tab === 'custom' ? 'active' : ''} onClick={() => setTab('custom')} data-testid="tab-custom">Custom</button>
        </div>
        {tab === 'options' && (
          <nav className="stepbar" aria-label="Steps">
            {steps.map((s, i) => (
              <button key={s.id} className={`${s.id === step ? 'now' : ''}${s.done ? ' done' : ''}`} aria-current={s.id === step ? 'step' : undefined} onClick={() => go(s.id)} data-testid={`step-${s.id}`}>
                <span className="n">{s.done ? <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg> : i + 1}</span>{s.name}
              </button>
            ))}
          </nav>
        )}
      </header>
      <div className="panel-body" ref={bodyRef} data-step={step}>
        {tab === 'custom' && <CustomTab key={id} current={current} update={update} />}
        {tab === 'options' && step === 'type' && type && (
          <div className="step fade" key="type">
            {obj && looks.length > 0 && (
              <section className="block">
                <h3 className="eyebrow">Ready-made looks</h3>
                <div className="looks">
                  {looks.map((opt) => {
                    const p = data.catalogue.products.find((x) => x.id === opt.product);
                    if (!p) return null;
                    const active = current.product === p.id;
                    return <Tile key={p.id} className="card look" active={active} testid={`option-${p.id}`} label={p.name} onClick={() => update({ ...current, product: active ? undefined : p.id, colour: undefined }, p.id)}
                      image={<OptionThumb assets={assets} obj={obj} patch={opt.patch} />} under={<span className="meta tile-sub">{p.size} · {data.colours.get(p.finish)?.name}</span>} />;
                  })}
                </div>
              </section>
            )}
            <section className="block">
              <h3 className="eyebrow">Type</h3>
              <div className="tiles">
                {types.map((t) => (
                  <Tile key={t.id} className="type-chip" active={t.id === type.id && (types.length === 1 || !!current.type || t.id === own?.id)} testid={`type-${t.id}`} label={t.name}
                    onClick={() => { if (t.id !== type.id) update({ ...current, type: t.id === own!.id ? undefined : t.id, variant: undefined, surface: undefined, colour: undefined }, `type-${t.id}`); next(); }}
                    image={<Preview {...typePreview(t, data.libraryOf, 240)} category={data.categoryOfType.get(t.id)} />} />
                ))}
              </div>
            </section>
          </div>
        )}
        {tab === 'options' && step === 'variant' && type && (
          <div className="step fade" key="variant">
            <div className="tiles variant-tiles" role="group" aria-label="Variant">
              {type.variants.map((v) => (
                <Tile key={v.id} className="variant-tile" active={current.variant === v.id} testid={`variant-${v.id}`} label={v.name} onClick={() => choose('variant', v.id)}
                  image={<Preview {...variantPreview(type, v, data.libraryOf, undefined, 240)} category={crop} />}
                  under={<><span className="meta tile-sub">{v.spec.startsWith(`${v.name} · `) ? v.spec.slice(v.name.length + 3) : v.spec}</span><Specs type={type} v={v} /></>} />
              ))}
            </div>
            <p className="meta note">The photo shows finish and colour. Type and variant are saved with your design.</p>
          </div>
        )}
        {tab === 'options' && step === 'finish' && (
          <div className="step fade" key="finish">
            <div className="tiles" role="group" aria-label={group}>
              {surfaces.map((f) => (
                <Tile key={f.id} className="finish-tile" active={current.surface === f.id} testid={`surface-${f.id}`} label={f.name} onClick={() => choose('surface', f.id)}
                  image={f.preview && !f.previewPlaceholder ? <span className="flat" style={cropBackground(previewSrc(f.preview), crop, 1, f.hex)} /> : <span className={`flat sheen-${f.id}`} style={{ backgroundColor: f.hex }} />} />
              ))}
            </div>
          </div>
        )}
        {tab === 'options' && step === 'colour' && (
          <div className="step fade" key="colour">
            {current.product && <p className="meta note">Colours apply to your chosen look.</p>}
            <div className="swatches">
              {colours.map((c) => (
                <button key={c.id} className={`swatch tile${current.colour === c.id ? ' active' : ''}`} onClick={() => choose('colour', c.id)} data-testid={`colour-${c.id}`} aria-pressed={current.colour === c.id}>
                  <span className="tile-img">
                    <span className="chip" style={c.preview && !c.previewPlaceholder ? cropBackground(previewSrc(c.preview), crop, 1, c.hex) : { background: c.hex }} />
                    <span className="tile-label meta">{c.name}</span>
                    {current.colour === c.id && <Check />}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <footer className="panel-foot">
        {obj && tab === 'options' && <GoesWith assets={assets} data={data} objectId={obj.id} current={current} roomChoices={roomChoices} />}
        {Object.keys(current).length > 0 ? <button className="text-btn" onClick={() => update({}, 'original')} data-testid="show-original">Original</button> : <span />}
        <span className="foot-end">
          <button className="pill" onClick={() => (tab === 'options' && at > 0 ? go(steps[at - 1].id) : select(null))} data-testid="step-back">Back</button>
          <button className="pill primary" onClick={() => select(null)} data-testid="panel-done">Done</button>
        </span>
      </footer>
    </div>
  );
}

/** Square preview; real images show the part that matters for the category, drawn placeholders carry a small mark. */
function Preview({ src, placeholder, category }: { src: string; placeholder: boolean; category?: string }) {
  return (
    <span className={`preview${placeholder ? ' placeholder' : ''}`}>
      <SmallImg src={src} size={120} alt="" style={placeholder ? undefined : cropImgStyle(category, 1)} />
    </span>
  );
}

/** Admin fields marked "show to visitors". Never a price: prices are for the team only. */
function Specs({ type, v }: { type: DataType; v: Variant }) {
  const rows = visitorFields(type, v).map((f) => [f.label, fieldText(f, v.fields[f.id])] as const).filter(([, t]) => t);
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

/** "Goes well with": up to 2 matching choices for other parts of the room (rules set per variant or colour in the admin). */
function GoesWith({ assets, data, objectId, current, roomChoices }: { assets: RoomAssets; data: StudioData; objectId: string; current: Choice; roomChoices: Record<string, Choice> }) {
  const room = { ...assets.room, objects: data.objectsOf(assets.room) };
  const list = suggestionsFor(data, room, objectId, current, roomChoices);
  if (!list.length) return null;
  const apply = (sc: SlotChoice) => {
    const short = shortChoice({ type: sc.type, variant: sc.variant, surface: sc.surface, colour: sc.colour }, data);
    useStore.getState().applyMany(slotChanges(data, room, [sc]), `goes:${sc.slot}`, `${data.slotName(sc.slot)} → ${short}`);
  };
  return (
    <div className="goes" data-testid="goes-with">
      <span className="eyebrow">Goes well with</span>
      <div className="goes-list">
        {list.map((sc) => {
          const c: Choice = { type: sc.type, variant: sc.variant, surface: sc.surface, colour: sc.colour };
          const pic = choiceThumb(c, data);
          return (
            <button key={sc.slot} className="goes-item" onClick={() => apply(sc)} data-testid={`goes-${sc.slot}`}>
              <span className="goes-pic">{pic.src ? <SmallImg src={pic.src} size={48} alt="" /> : <i style={pic.hex ? { background: pic.hex } : undefined} />}</span>
              <span className="goes-text"><b>{data.slotName(sc.slot)}</b><span>{shortChoice(c, data)}</span></span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
