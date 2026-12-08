// Side-panel forms for a Type, a Variant and its Material & colour lists: image, AI prompt, fields, options, colours.
import { GoesWithEdit } from './Looks';
import { useEffect, useState } from 'react';
import { cropImgStyle } from '../crop';
import { fieldsOf, fillPrompt, groupName, groupOptions, promptOf, typePreview, variantPreview, previewSrc } from '../data';
import type { Colour, Dataset, DataType, Field, FieldKind, FieldValue, OptionGroupId, Variant, VariantOption } from '../types';
import { everyType, findType, findVariant, PreviewEdit, newVariant, plural, slug, statusTag, unique, usedBy, withShowroomFields, SHOWROOM_FIELDS, type FormProps, type Mutate } from './DatasetView';
import { targetKey, type Target } from './previews';
import { defaultTier, isTier, TIERS, tierName } from '../tier';

const KINDS: [FieldKind, string][] = [['text', 'Text'], ['number', 'Number'], ['dimensions', 'Dimensions'], ['select', 'Select'], ['yesno', 'Yes / no'], ['price', 'Price (₹)']];

/** AI prompt of one level: its own text, or the inherited one. */
export function PromptEdit({ d, level, t, v, c, set }: { d: Dataset; level: 'Type' | 'Variant' | 'Colour'; t: DataType; v?: Variant; c?: Colour; set(text: string | undefined): void }) {
  const own = level === 'Type' ? t.prompt : level === 'Variant' ? v?.prompt : c?.prompt;
  const parent = level === 'Type' ? promptOf(d) : level === 'Variant' ? promptOf(d, t) : promptOf(d, t, v);
  return (
    <fieldset data-testid={`prompt-${level.toLowerCase()}`}>
      <legend>AI prompt</legend>
      <p className="hint" data-testid="prompt-source">{own ? `Own prompt (overrides ${parent.from})` : `Inherited from ${parent.from}`}</p>
      <textarea rows={4} value={own ?? ''} placeholder={parent.text} onChange={(e) => set(e.target.value || undefined)} aria-label={`${level} AI prompt`} data-testid="prompt-text" />
      <div className="row">
        {own ? <button className="abtn small" onClick={() => set(undefined)} data-testid="prompt-inherit">Use inherited</button>
          : <button className="abtn small" onClick={() => set(parent.text)} data-testid="prompt-override">Override</button>}
      </div>
      <p className="hint">{'{type} {variant} {finish} {colour} are filled in.'} Result: <em data-testid="prompt-result">{fillPrompt(d, t, v, c)}</em></p>
    </fieldset>
  );
}

/** Field definitions (a type's template, or one variant's own fields). */
function FieldDefs({ list, taken, title, set }: { list: Field[]; taken: string[]; title: string; set(l: Field[]): void }) {
  const [name, setName] = useState('');
  const add = () => {
    const label = name.trim();
    if (!label) return;
    set([...list, { id: unique(slug(label), new Set([...taken, ...list.map((f) => f.id)])), label, kind: 'text', show: false }]);
    setName('');
  };
  const edit = (i: number, p: Partial<Field>) => set(list.map((f, j) => (j === i ? { ...f, ...p } : f)));
  return (
    <fieldset data-testid="field-defs">
      <legend>{title} · {list.length}</legend>
      {list.map((f, i) => (
        <div className="field-def" key={f.id} data-testid={`fielddef-${f.id}`}>
          <div className="list-row">
            <input value={f.label} onChange={(e) => edit(i, { label: e.target.value })} aria-label="Field name" />
            <select value={f.kind} aria-label="Field kind" onChange={(e) => {
              const kind = e.target.value as FieldKind;
              edit(i, { kind, unit: kind === 'dimensions' ? 'cm' : kind === 'number' ? f.unit : undefined, axes: kind === 'dimensions' ? ['L', 'W', 'H'] : undefined, options: kind === 'select' ? f.options ?? ['Option 1'] : undefined });
            }}>
              {KINDS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
            </select>
            <button className="abtn small" onClick={() => confirm(`Remove the field ${f.label}? Values already entered stay in the data.`) && set(list.filter((_, j) => j !== i))} aria-label={`Remove ${f.label}`}>×</button>
          </div>
          <div className="list-row small">
            {f.kind === 'number' && <input value={f.unit ?? ''} placeholder="Unit" onChange={(e) => edit(i, { unit: e.target.value || undefined })} aria-label="Unit" />}
            {f.kind === 'dimensions' && <>
              <input key={f.id} defaultValue={(f.axes ?? []).join(' × ')} aria-label="Sides" onBlur={(e) => { const a = e.target.value.split(/[×x,\s]+/i).map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 4); if (a.length) edit(i, { axes: [...new Set(a)] }); }} />
              <select value={f.unit ?? 'cm'} onChange={(e) => edit(i, { unit: e.target.value })} aria-label="Unit">{['mm', 'cm', 'ft'].map((u) => <option key={u}>{u}</option>)}</select>
            </>}
            {f.kind === 'select' && <input key={f.id} defaultValue={(f.options ?? []).join(', ')} placeholder="Options, separated by commas" aria-label="Options" onBlur={(e) => edit(i, { options: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} />}
            {f.kind === 'price'
              ? <label className="check locked" title="Prices are for the team only and are never shown to visitors"><input type="checkbox" checked={false} disabled data-testid={`show-${f.id}`} />Show to visitors: off (internal only)</label>
              : <label className="check"><input type="checkbox" checked={f.show} onChange={(e) => edit(i, { show: e.target.checked })} data-testid={`show-${f.id}`} />Show to visitors</label>}
          </div>
        </div>
      ))}
      <div className="list-row">
        <input value={name} placeholder="Add a field" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} data-testid="new-field" />
        <button className="abtn small" onClick={add} data-testid="add-field">Add</button>
      </div>
    </fieldset>
  );
}

/** Values of one variant's fields. */
function FieldValues({ t, v, set }: { t: DataType; v: Variant; set(id: string, val: FieldValue | undefined): void }) {
  const num = (s: string) => (s === '' || !Number.isFinite(Number(s)) ? undefined : Number(s));
  return (
    <fieldset data-testid="field-values">
      <legend>Details</legend>
      {fieldsOf(t, v).map((f) => {
        const val = v.fields[f.id];
        const label = `${f.label}${f.unit ? ` (${f.kind === 'dimensions' ? `${(f.axes ?? []).join(' × ')} ` : ''}${f.unit})` : f.kind === 'price' ? ' (₹)' : ''}`;
        if (f.kind === 'yesno') return <label className="check" key={f.id}><input type="checkbox" checked={val === true} onChange={(e) => set(f.id, e.target.checked)} data-testid={`value-${f.id}`} />{label}</label>;
        if (f.kind === 'select') return <label key={f.id}>{label}<select value={String(val ?? '')} onChange={(e) => set(f.id, e.target.value || undefined)} data-testid={`value-${f.id}`}><option value="">Not set</option>{(f.options ?? []).map((o) => <option key={o}>{o}</option>)}</select></label>;
        if (f.kind === 'dimensions') {
          const o = (val ?? {}) as Record<string, number>;
          return <div key={f.id} className="dims"><span>{label}</span><div className="list-row">{(f.axes ?? []).map((a) => (
            <input key={a} type="number" min="0" step="any" placeholder={a} value={o[a] ?? ''} aria-label={`${f.label} ${a}`} data-testid={`value-${f.id}-${a}`} onChange={(e) => { const n = { ...o }; const x = num(e.target.value); if (x === undefined) delete n[a]; else n[a] = x; set(f.id, Object.keys(n).length ? n : undefined); }} />
          ))}</div></div>;
        }
        const isNum = f.kind === 'number' || f.kind === 'price';
        return <label key={f.id}>{label}<input type={isNum ? 'number' : 'text'} min={isNum ? 0 : undefined} step="any" value={String(val ?? '')} onChange={(e) => set(f.id, isNum ? num(e.target.value) : e.target.value || undefined)} data-testid={`value-${f.id}`} /></label>;
      })}
    </fieldset>
  );
}

interface RowProps { name: string; hex: string; thumb: React.ReactNode; tg: Target; busy: boolean; first: boolean; last: boolean; kind: string; setName(s: string): void; setHex(s: string): void; move(by: number): void; remove(): void; hide?(): void; onPreview: FormProps['onPreview']; children?: React.ReactNode }
function Row({ name, hex, thumb, tg, busy, first, last, kind, setName, setHex, move, remove, hide, onPreview, children }: RowProps) {
  return (
    <li className="colour-item" data-testid={`${kind}-item`}>
      <span className="colour-thumb">{thumb}</span>
      <div className="colour-fields">
        <div className="list-row">
          <input type="color" value={hex} onChange={(e) => setHex(e.target.value.toUpperCase())} aria-label={`${name} swatch`} />
          <input value={name} onChange={(e) => setName(e.target.value)} aria-label={kind === 'colour' ? 'Colour name' : 'Option name'} />
        </div>
        <div className="list-row small">
          <input className="hex" defaultValue={hex} key={hex} aria-label="Hex" onBlur={(e) => { const h = e.target.value.trim().toUpperCase(); if (/^#[0-9A-F]{6}$/.test(h)) { if (h !== hex.toUpperCase()) setHex(h); } else e.target.value = hex; }} />
          <button className="link" disabled={busy} onClick={() => onPreview(tg, 'generate')}>{busy ? 'Working' : 'Generate'}</button>
          <button className="link" disabled={busy} onClick={() => onPreview(tg, 'upload')}>Replace</button>
          {hide && <button className="link" onClick={hide} data-testid="hide-colour">Hide</button>}
        </div>
      </div>
      <div className="colour-order">
        <button onClick={() => move(-1)} disabled={first} aria-label={`Move ${name} up`}>↑</button>
        <button onClick={() => move(1)} disabled={last} aria-label={`Move ${name} down`}>↓</button>
        <button onClick={remove} aria-label={`Remove ${name}`} data-testid={`remove-${kind}`}>×</button>
      </div>
      {children}
    </li>
  );
}
const swap = <T,>(l: T[], i: number, by: number) => { const j = i + by; if (j >= 0 && j < l.length) [l[i], l[j]] = [l[j], l[i]]; };

export function OptionsForm({ d, mutate, busy, onPreview, t, v }: FormProps & { t: DataType; v: Variant }) {
  if (t.optionGroup === 'none') return <p className="hint">This type has no finish, fabric or material list. Choose one on the type.</p>;
  const g: OptionGroupId = t.optionGroup;
  const name = groupName(d, g);
  const list = groupOptions(t, v);
  const edit = (fn: (l: VariantOption[]) => void) => mutate((x) => fn((findVariant(x, t.id, v.id)!.options[g] ??= [])));
  const lib = d.optionGroups.find((x) => x.id === g)?.options ?? [];
  const have = new Set(list.map((o) => o.id));
  return (
    <section data-testid="options-section">
      <h3 data-testid="options-title">{name} · {list.length}</h3>
      <ol className="colour-list">
        {list.map((o, i) => {
          const tg: Target = { kind: 'option', t: t.id, v: v.id, g, o: o.id };
          return <Row key={o.id} kind="option" name={o.name} hex={o.hex} tg={tg} busy={busy.has(targetKey(tg))} first={!i} last={i === list.length - 1} onPreview={onPreview}
            thumb={<>{o.preview ? <img src={previewSrc(o.preview)} alt="" /> : <span className="flat" style={{ background: o.hex }} />}<span className={`thumb-dot${statusTag(o) === 'Approved' ? ' ok' : ''}`} title={statusTag(o)} /></>}
            setName={(s) => edit((l) => { l[i].name = s; })} setHex={(s) => edit((l) => { l[i].hex = s; })} move={(by) => edit((l) => swap(l, i, by))} remove={() => edit((l) => { l.splice(i, 1); })} />;
        })}
      </ol>
      <div className="row">
        <button className="abtn small" onClick={() => edit((l) => { const taken = new Set([...d.optionGroups.flatMap((x) => x.options.map((o) => o.id)), ...l.map((o) => o.id)]); l.push({ id: unique(`${g}-${slug(v.id)}`, taken), name: `New ${name.toLowerCase()}`, hex: '#B8AE9F', preview: '' }); })} data-testid="add-option">Add {name.toLowerCase()}</button>
        <select className="small-select" value="" aria-label={`Add ${name} from library`} onChange={(e) => { const o = lib.find((y) => y.id === e.target.value); if (o) edit((l) => { l.push({ id: o.id, name: o.name, hex: o.hex, preview: '' }); }); }}>
          <option value="">Add from library…</option>
          {lib.filter((o) => !have.has(o.id)).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        {t.variants.length > 1 && <button className="abtn small" onClick={() => confirm(`Use this ${name.toLowerCase()} list on all ${t.variants.length} variants of ${t.name}? Their current lists are replaced.`) && mutate((x) => { const y = findType(x, t.id)!.t; for (const w of y.variants) if (w.id !== v.id) w.options[g] = structuredClone(list).map((o) => ({ ...w.options[g]?.find((z) => z.id === o.id), id: o.id, name: o.name, hex: o.hex })); })}>Copy to all variants</button>}
      </div>
    </section>
  );
}

export function ColoursForm({ d, mutate, libraryOf, busy, onPreview, t, v }: FormProps & { t: DataType; v: Variant }) {
  const cat = findType(d, t.id)?.c.id;
  const allIds = (x: Dataset) => new Set([...x.palettes.flatMap((p) => p.colours.map((c) => c.id)), ...everyType(x).flatMap((y) => y.variants.flatMap((w) => [...w.palette, ...(w.archivedColours ?? [])].map((c) => c.id)))]);
  /** Colour ids are shared with the library and other variants; changing name or hex here gives it its own id first. */
  const editColour = (i: number, fn: (c: Colour) => void, fork = true) => mutate((x) => {
    const me = findVariant(x, t.id, v.id)!;
    const c = me.palette[i];
    if (fork && (x.palettes.some((p) => p.colours.some((k) => k.id === c.id)) || everyType(x).some((y) => y.variants.some((w) => w !== me && w.palette.some((k) => k.id === c.id))))) c.id = unique(`${c.id}_${v.id}`.replace(/-/g, '_'), allIds(x));
    fn(c);
  });
  const edit = (fn: (l: Colour[], x: Dataset) => void) => mutate((x) => fn(findVariant(x, t.id, v.id)!.palette, x));
  const have = new Set(v.palette.map((c) => c.id));
  const hidden = v.archivedColours ?? [];
  const restore = (ids: string[]) => mutate((x) => {
    const w = findVariant(x, t.id, v.id)!;
    const back = (w.archivedColours ?? []).filter((c) => ids.includes(c.id));
    w.archivedColours = (w.archivedColours ?? []).filter((c) => !ids.includes(c.id));
    w.palette.push(...back.filter((c) => !w.palette.some((k) => k.id === c.id)));
  });
  return (
    <section data-testid="colours-section">
      <h3 data-testid="colours-title">Colours · {v.palette.length}</h3>
      <p className="hint">The order here is the order visitors see.</p>
      <ol className="colour-list" data-testid="colour-list">
        {v.palette.map((c, i) => {
          const pv = variantPreview(t, v, libraryOf, c, 128);
          const tg: Target = { kind: 'colour', t: t.id, v: v.id, c: c.id };
          return <Row key={`${c.id}-${i}`} kind="colour" name={c.name} hex={c.hex} tg={tg} busy={busy.has(targetKey(tg))} first={!i} last={i === v.palette.length - 1} onPreview={onPreview}
            thumb={<>{pv.placeholder ? <span className="flat" style={{ background: c.hex }} /> : <img src={pv.src} alt="" style={cropImgStyle(cat, 1)} />}<span className={`thumb-dot${statusTag(c) === 'Approved' ? ' ok' : statusTag(c) === 'Placeholder' ? '' : ' ai'}`} title={statusTag(c)} /></>}
            setName={(s) => editColour(i, (y) => { y.name = s; })} setHex={(s) => editColour(i, (y) => { y.hex = s; })} move={(by) => edit((l) => swap(l, i, by))} remove={() => confirm(`Delete ${c.name} for good? Use Hide to keep it.`) && edit((l) => { l.splice(i, 1); })}
            hide={() => mutate((x) => { const w = findVariant(x, t.id, v.id)!; (w.archivedColours ??= []).push(...w.palette.splice(i, 1)); })}>
            <details className="row-prompt"><summary data-testid="colour-prompt">AI prompt{c.prompt ? ' · own' : ''}</summary>
              <PromptEdit d={d} level="Colour" t={t} v={v} c={c} set={(s) => editColour(i, (y) => { if (s) y.prompt = s; else delete y.prompt; }, false)} />
            </details>
            <details className="row-prompt"><summary data-testid="colour-goes">Goes well with{c.goesWith?.length ? ` · ${c.goesWith.length}` : ''}</summary>
              <GoesWithEdit d={d} level="colour" list={c.goesWith} set={(l) => editColour(i, (y) => { if (l) y.goesWith = l; else delete y.goesWith; }, false)} />
            </details>
          </Row>;
        })}
      </ol>
      <div className="row">
        <button className="abtn small" onClick={() => edit((l, x) => { l.push({ id: unique(`${v.id}_colour`.replace(/-/g, '_'), allIds(x)), name: 'New colour', hex: '#B8AE9F', preview: '' }); })} data-testid="add-colour">Add colour</button>
        <select className="small-select" value="" aria-label="Add from library" onChange={(e) => { const c = d.palettes.flatMap((p) => p.colours).find((k) => k.id === e.target.value); if (c && v.archivedColours?.some((k) => k.id === c.id)) restore([c.id]); else if (c) edit((l) => { l.push({ id: c.id, name: c.name, hex: c.hex, preview: '' }); }); }}>
          <option value="">Add from library…</option>
          {d.palettes.map((p) => <optgroup key={p.id} label={p.name}>{p.colours.filter((c) => !have.has(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>)}
        </select>
      </div>
      {!v.palette.length && <p className="hint">No colours of its own: visitors get the other {t.name.toLowerCase()} colours.</p>}
      {hidden.length > 0 && (
        <details className="hidden-colours" data-testid="hidden-colours">
          <summary>Hidden · {hidden.length}</summary>
          <button className="abtn small" onClick={() => restore(hidden.map((c) => c.id))} data-testid="restore-all">Restore all</button>
          {hidden.map((c) => <div className="list-row" key={c.id}><span className="mini" style={{ background: c.hex }} /><span className="grow">{c.name}</span><button className="abtn small" onClick={() => restore([c.id])} data-testid="restore-colour">Restore</button></div>)}
        </details>
      )}
    </section>
  );
}

/** Options and colours of one variant, opened at the list whose box was clicked. */
export function MaterialForm(p: FormProps & { at: 'finish' | 'colours'; typeId: string; variantId: string }) {
  useEffect(() => {
    if (p.at === 'colours') document.querySelector('.drawer [data-testid=colours-section]')?.scrollIntoView({ block: 'start' });
  }, [p.at, p.typeId, p.variantId]);
  const t = findType(p.d, p.typeId)?.t;
  const v = t?.variants.find((x) => x.id === p.variantId);
  if (!t || !v) return null;
  return <><p className="badge">MATERIAL & COLOUR</p><h2>{t.name} · {v.name}</h2><OptionsForm {...p} t={t} v={v} /><ColoursForm {...p} t={t} v={v} /></>;
}

export function TypeForm(p: FormProps & { typeId: string; onGone(): void; onOpenVariant(v: string): void }) {
  const { d, mutate, notify, libraryOf, busy, onPreview, onApprove, typeId, onGone, onOpenVariant } = p;
  const [variant, setVariant] = useState('');
  const found = findType(d, typeId);
  if (!found) return null;
  const t = found.t;
  const archived = !!found.c.archived?.includes(t);
  const edit = (fn: (t: DataType) => void) => mutate((x) => fn(findType(x, typeId)!.t));
  const used = usedBy(d, typeId);
  const addVariant = () => { const name = variant.trim(); if (!name) return; edit((y) => { y.variants.push(newVariant(y, name)); }); setVariant(''); };
  return (
    <>
      <p className="badge">TYPE{archived ? ' · ARCHIVED' : ''}</p>
      <h2>{t.name}</h2>
      {used.length > 0 && <p className="hint">Used by {used.join(', ')}.</p>}
      <PreviewEdit src={typePreview(t, libraryOf, 512).src} item={t} tg={{ kind: 'type', t: t.id }} busy={busy} onPreview={onPreview} onApprove={onApprove} />
      <label>Name<input value={t.name} onChange={(e) => edit((y) => { y.name = e.target.value; })} data-testid="field-name" /></label>
      <label>Brand<input value={t.brand ?? ''} placeholder="Visitors choose the brand before the type" onChange={(e) => edit((y) => { if (e.target.value) y.brand = e.target.value; else delete y.brand; })} data-testid="type-brand" /></label>
      <label>Option group
        <select value={t.optionGroup} onChange={(e) => edit((y) => { y.optionGroup = e.target.value as DataType['optionGroup']; })} data-testid="option-group">
          {d.optionGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}<option value="none">None</option>
        </select>
      </label>
      <p className="hint">Switching keeps each list, so you can switch back.</p>
      <PromptEdit d={d} level="Type" t={t} set={(s) => edit((y) => { if (s) y.prompt = s; else delete y.prompt; })} />
      <FieldDefs title="Fields for every variant" list={t.fields} taken={t.variants.flatMap((v) => (v.extraFields ?? []).map((f) => f.id))} set={(l) => edit((y) => { y.fields = l; })} />
      {SHOWROOM_FIELDS.some((f) => !t.fields.some((x) => x.id === f.id)) && (
        <div className="row"><button className="abtn small" data-testid="add-showroom-fields" title="Material, size, finish, brand, code and price, shown to visitors"
          onClick={() => edit((y) => { y.fields = withShowroomFields(y.fields); })}>Add product detail fields</button></div>
      )}
      <fieldset>
        <legend>Variants · {t.variants.length}</legend>
        {t.variants.map((v) => <button key={v.id} className="list-link" onClick={() => onOpenVariant(v.id)}>{v.name}<span className="hint">{v.spec}</span></button>)}
        <div className="list-row">
          <input value={variant} placeholder="Add a variant" onChange={(e) => setVariant(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addVariant()} data-testid="new-variant" />
          <button className="abtn small" onClick={addVariant} data-testid="add-variant">Add</button>
        </div>
      </fieldset>
      {!!t.archivedVariants?.length && (
        <fieldset data-testid="hidden-variants">
          <legend>Hidden products · {t.archivedVariants.length}</legend>
          <p className="hint">Kept, but not offered to visitors. Restore to show again.</p>
          {t.archivedVariants.map((v) => (
            <div key={v.id} className="list-row">
              <span>{v.name}{v.fields?.code ? <span className="hint"> · {String(v.fields.code)}</span> : null}</span>
              <button className="abtn small" data-testid={`restore-variant-${v.id}`} disabled={t.variants.some((z) => z.id === v.id)}
                onClick={() => edit((y) => { const i = (y.archivedVariants ?? []).findIndex((z) => z.id === v.id); if (i >= 0) y.variants.push(...y.archivedVariants!.splice(i, 1)); if (!y.archivedVariants?.length) delete y.archivedVariants; })}>Restore</button>
            </div>
          ))}
        </fieldset>
      )}
      <details><summary className="hint">Prompt for room images (Room pipeline)</summary><textarea rows={4} value={t.roomPrompt ?? ''} onChange={(e) => edit((y) => { y.roomPrompt = e.target.value; })} aria-label="Room image prompt" /></details>
      {!archived && <div className="row"><button className="abtn" data-testid="archive-type" onClick={() => {
        if (used.length) return notify(`Can't archive ${t.name}: ${used.join(', ')} use it.`);
        mutate((x) => { const f = findType(x, typeId)!; f.list.splice(f.list.indexOf(f.t), 1); (f.c.archived ??= []).push(f.t); });
        notify(`${t.name} archived. Restore it from the ${found.c.name} category.`, true);
        onGone();
      }}>Archive type</button></div>}
    </>
  );
}

export function VariantForm(p: FormProps & { typeId: string; variantId: string; onGone(): void }) {
  const { d, mutate, libraryOf, busy, onPreview, onApprove, typeId, variantId, onGone } = p;
  const t = findType(d, typeId)?.t;
  const v = t?.variants.find((x) => x.id === variantId);
  if (!t || !v) return null;
  const edit = (fn: (v: Variant) => void) => mutate((x) => fn(findVariant(x, typeId, variantId)!));
  return (
    <>
      <p className="badge">VARIANT</p>
      <h2>{t.name} · {v.name}</h2>
      <PreviewEdit src={variantPreview(t, v, libraryOf, undefined, 512).src} item={v} tg={{ kind: 'variant', t: t.id, v: v.id }} busy={busy} onPreview={onPreview} onApprove={onApprove} />
      <label>Name<input value={v.name} onChange={(e) => edit((y) => { y.name = e.target.value; })} data-testid="field-name" /></label>
      <label>Spec line<input value={v.spec} placeholder="Italian · Statuario look" onChange={(e) => edit((y) => { y.spec = e.target.value; })} data-testid="field-spec" /></label>
      <label title="Low = shown to a Low budget (the 3 most affordable), Mid = also to Mid, High = only to a High budget">Budget level<select value={v.tier ?? ''} onChange={(e) => edit((y) => { if (isTier(e.target.value)) y.tier = e.target.value; else delete y.tier; })} data-testid="field-tier">
        <option value="">Automatic ({tierName(defaultTier(t, v))})</option>
        {TIERS.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select></label>
      <PromptEdit d={d} level="Variant" t={t} v={v} set={(s) => edit((y) => { if (s) y.prompt = s; else delete y.prompt; })} />
      <FieldValues t={t} v={v} set={(id, val) => edit((y) => { if (val === undefined) delete y.fields[id]; else y.fields[id] = val; })} />
      <label className="check"><input type="checkbox" checked={v.sample === true} onChange={(e) => edit((y) => { if (e.target.checked) y.sample = true; else delete y.sample; })} data-testid="field-sample" />Sample piece (shows a "Sample" badge)</label>
      <FieldDefs title="Fields for this variant only" list={v.extraFields ?? []} taken={t.fields.map((f) => f.id)} set={(l) => edit((y) => { y.extraFields = l; })} />
      <GoesWithEdit d={d} level="variant" list={v.goesWith} set={(l) => edit((y) => { if (l) y.goesWith = l; else delete y.goesWith; })} />
      <OptionsForm {...p} t={t} v={v} />
      <ColoursForm {...p} t={t} v={v} />
      <div className="row"><button className="abtn" data-testid="hide-variant" disabled={t.variants.length < 2} title={t.variants.length < 2 ? 'A type needs at least one shown variant: archive the type instead' : 'Hide from visitors; restore it from the type'} onClick={() => {
        mutate((x) => { const y = findType(x, typeId)!.t; const i = y.variants.findIndex((z) => z.id === variantId); if (i >= 0) (y.archivedVariants ??= []).push(...y.variants.splice(i, 1)); });
        p.notify(`${v.name} hidden. Restore it from ${t.name}.`, true);
        onGone();
      }}>Hide product</button></div>
      <div className="row"><button className="abtn danger" disabled={t.variants.length < 2} title={t.variants.length < 2 ? 'A type needs at least one variant' : ''} onClick={() => {
        if (!confirm(`Remove the variant ${v.name}?`)) return;
        mutate((x) => { const y = findType(x, typeId)!.t; y.variants = y.variants.filter((z) => z.id !== variantId); });
        onGone();
      }}>Remove variant</button></div>
    </>
  );
}

export function StudioForm({ d, mutate }: { d: Dataset; mutate: Mutate }) {
  return (
    <>
      <p className="badge">STUDIO</p><h2>Default AI prompt</h2>
      <p className="hint">Used for every image unless a type, variant or colour has its own.</p>
      <textarea rows={9} value={d.prompt} onChange={(e) => mutate((x) => { if (e.target.value.trim()) x.prompt = e.target.value; })} aria-label="Default AI prompt" data-testid="studio-prompt" />
      <p className="hint">{'{type} {variant} {finish} {colour} are filled in.'} {plural(everyType(d).filter((t) => t.prompt).length, 'type')} with an own prompt.</p>
    </>
  );
}

/** Which categories each demo area shows in the visitor's category bar (dataset.roomKinds[].categories). */
export function AreasForm({ d, mutate }: { d: Dataset; mutate: Mutate }) {
  return (
    <>
      <p className="badge">STUDIO</p><h2>Room categories</h2>
      <p className="hint">Tick the categories each room type shows to visitors. An uploaded photo named after a room (Living room, Kitchen, Bedroom …) uses that list; any other name shows every category. The budget never hides a category.</p>
      {d.roomKinds.map((k) => (
        <fieldset key={k.id} className="area-cats" data-testid={`area-${k.id}`} style={{ border: '1px solid var(--line, #ddd)', borderRadius: 10, margin: '10px 0', padding: '6px 10px' }}>
          <legend><b>{k.name}</b></legend>
          {d.categories.filter((c) => (c.types ?? []).length > 0 || k.categories.includes(c.id)).map((c) => (
            <label key={c.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 12, fontWeight: 400 }}>
              <input type="checkbox" checked={k.categories.includes(c.id)} data-testid={`area-${k.id}-${c.id}`} onChange={(e) => mutate((x) => {
                const y = x.roomKinds.find((r) => r.id === k.id)!;
                const on = new Set(y.categories); if (e.target.checked) on.add(c.id); else on.delete(c.id);
                y.categories = x.categories.map((z) => z.id).filter((id) => on.has(id));
              })} />{c.name}
            </label>
          ))}
        </fieldset>
      ))}
    </>
  );
}
