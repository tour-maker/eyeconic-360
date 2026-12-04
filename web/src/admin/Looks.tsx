// Ready looks (Modern, Royal ...) and "Goes well with" rules: both are lists of slot choices (floor / walls / ceiling,
// or an object type such as sofa) picked from the dataset's own types, variants, finishes and colours.
import type { Dataset, DataType, Look, SlotChoice } from '../types';
import { groupOptions, optionsFor } from '../data';
import { everyType, slug, unique, type Mutate } from './DatasetView';

const SURFACES: [string, string][] = [['floor', 'Floor'], ['wall', 'Walls'], ['ceiling', 'Ceiling']];

/** Every slot: the three surfaces, then each other type. */
function slots(d: Dataset): [string, string][] {
  const surf = new Set(SURFACES.map(([id]) => id));
  const others = d.categories.filter((c) => !surf.has(c.id)).flatMap((c) => [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)]);
  return [...SURFACES, ...others.map((t) => [t.id, t.name] as [string, string])];
}
/** Types a slot may use: a surface's category types, or the type itself. */
function typesOfSlot(d: Dataset, slot: string): DataType[] {
  const c = d.categories.find((x) => x.id === slot && SURFACES.some(([id]) => id === slot));
  if (c) return [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)];
  return everyType(d).filter((t) => t.id === slot);
}

/** One slot choice: where, type, variant, finish, colour. */
export function SlotChoiceEdit({ d, value, set, remove, testid }: { d: Dataset; value: SlotChoice; set(v: SlotChoice): void; remove(): void; testid?: string }) {
  const types = typesOfSlot(d, value.slot);
  const t = types.find((x) => x.id === value.type) ?? types[0];
  const v = t?.variants.find((x) => x.id === value.variant);
  const finishes = t ? (v ? groupOptions(t, v) : optionsFor(t).options) : [];
  const colours = t ? optionsFor(t, v?.id).colours : [];
  const pick = (patch: Partial<SlotChoice>) => set({ ...value, ...patch });
  return (
    <div className="slot-edit" data-testid={testid}>
      <select value={value.slot} aria-label="Where" onChange={(e) => { const ts = typesOfSlot(d, e.target.value); set({ slot: e.target.value, type: ts[0]?.id ?? '' }); }}>
        {slots(d).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <select value={t?.id ?? ''} aria-label="Type" onChange={(e) => set({ slot: value.slot, type: e.target.value })}>
        {types.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      <select value={value.variant ?? ''} aria-label="Variant" onChange={(e) => pick({ variant: e.target.value || undefined, surface: undefined, colour: undefined })}>
        <option value="">Any variant</option>
        {(t?.variants ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      <select value={value.surface ?? ''} aria-label="Finish" onChange={(e) => pick({ surface: e.target.value || undefined })} disabled={!finishes.length}>
        <option value="">{finishes.length ? 'Any finish' : 'No finishes'}</option>
        {finishes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      <select value={value.colour ?? ''} aria-label="Colour" onChange={(e) => pick({ colour: e.target.value || undefined })} disabled={!colours.length}>
        <option value="">{colours.length ? 'Any colour' : 'No colours'}</option>
        {colours.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      <button className="link danger" onClick={remove} aria-label="Remove">Remove</button>
    </div>
  );
}

/** "Goes well with" rules of a variant or a colour (visitors see up to 2 after choosing it). */
export function GoesWithEdit({ d, list, set, level }: { d: Dataset; list: SlotChoice[] | undefined; set(l: SlotChoice[] | undefined): void; level: 'variant' | 'colour' }) {
  const l = list ?? [];
  const put = (n: SlotChoice[]) => set(n.length ? n : undefined);
  return (
    <fieldset className="goes-edit" data-testid={`goes-edit-${level}`}>
      <legend>Goes well with</legend>
      <p className="hint">Shown to visitors after they choose this {level}{level === 'variant' ? ' (a colour with its own list wins)' : ''}. Up to 2 show, and only what their room has.</p>
      {l.map((sc, i) => <SlotChoiceEdit key={i} d={d} value={sc} set={(v) => put(l.map((x, j) => (j === i ? v : x)))} remove={() => put(l.filter((_, j) => j !== i))} />)}
      <button className="abtn small" onClick={() => put([...l, { slot: 'wall', type: typesOfSlot(d, 'wall')[0]?.id ?? '' }])} data-testid={`goes-add-${level}`}>Add a match</button>
    </fieldset>
  );
}

/** The drawer for ready looks. */
export function LooksForm({ d, mutate }: { d: Dataset; mutate: Mutate }) {
  const looks = d.looks ?? [];
  const edit = (i: number, fn: (l: Look) => void) => mutate((x) => fn(x.looks![i]));
  return (
    <>
      <p className="badge">STUDIO</p>
      <h2>Ready looks</h2>
      <p className="hint">The first items of the visitor's dock. One tap sets every part listed below; visitors can still change any single item. No prices are ever shown.</p>
      {looks.map((l, i) => (
        <section className="look-edit" key={l.id} data-testid={`look-edit-${l.id}`}>
          <div className="list-row">
            <input value={l.name} aria-label="Look name" onChange={(e) => edit(i, (y) => { y.name = e.target.value; })} />
            <button className="abtn small" disabled={!i} onClick={() => mutate((x) => { const a = x.looks!; [a[i - 1], a[i]] = [a[i], a[i - 1]]; })} aria-label={`Move ${l.name} up`}>↑</button>
            <button className="abtn small danger" onClick={() => { if (confirm(`Remove the ${l.name} look?`)) mutate((x) => { x.looks!.splice(i, 1); }); }}>Remove</button>
          </div>
          {l.items.map((sc, j) => (
            <SlotChoiceEdit key={j} d={d} value={sc} set={(v) => edit(i, (y) => { y.items[j] = v; })} remove={() => edit(i, (y) => { y.items.splice(j, 1); })} />
          ))}
          <button className="abtn small" onClick={() => edit(i, (y) => { y.items.push({ slot: 'floor', type: typesOfSlot(d, 'floor')[0]?.id ?? '' }); })}>Add a part</button>
        </section>
      ))}
      <button className="abtn" onClick={() => mutate((x) => { const id = unique(slug('new look'), new Set((x.looks ?? []).map((y) => y.id))); (x.looks ??= []).push({ id, name: 'New look', items: [] }); })} data-testid="add-look">Add a look</button>
    </>
  );
}
