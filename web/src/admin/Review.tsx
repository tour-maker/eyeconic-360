// Review mode: every not-approved image of one category in a big grid. Tap a picture to mark it bad (red), then
// "Approve the rest" approves all the others at once and saves. Bad ones are listed for ChatGPT (exact file paths)
// and count as missing, so they also appear in missing/*.md.
import { useMemo, useState } from 'react';
import type { Colour, Dataset, DataType, Variant } from '../types';
import { previewSrc } from '../data';
import { api, savedMessage, type Storage } from './api';

type Item = { key: string; name: string; path: string; what: string; src: string; bad: boolean };
type Node = { preview?: string; previewPlaceholder?: boolean; previewApproved?: boolean; previewBad?: boolean };

/** File and folder names as the importer reads them (like tools/missing_images.py). */
const part = (s: string) => s.replace(/&/g, 'and').replace(/×/g, 'x').replace(/(\d)\s*x\s*(\d)/g, '$1x$2').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
const catFolder = (id: string, name: string) => (id === 'wall' ? 'Walls' : part(name));
const waiting = (n: Node) => !!n.preview && !n.previewPlaceholder && !n.previewApproved;

function itemsOf(d: Dataset, catId: string): { node: Node; item: Item }[] {
  const c = d.categories.find((x) => x.id === catId);
  if (!c) return [];
  const out: { node: Node; item: Item }[] = [];
  const cf = catFolder(c.id, c.name);
  const add = (node: Node, key: string, name: string, path: string, what: string) => {
    if (waiting(node) || node.previewBad) out.push({ node, item: { key, name, path, what, src: previewSrc((node as { swatch?: string }).swatch || node.preview), bad: !!node.previewBad } });
  };
  for (const t of [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)] as DataType[]) {
    add(t, t.id, t.name, `${cf}/${part(t.name)}/_type.jpg`, `${t.name.toLowerCase()}, the typical look of this type in a room`);
    for (const v of t.variants as Variant[]) {
      add(v, `${t.id}/${v.id}`, `${t.name} › ${v.name}`, `${cf}/${part(t.name)}/${part(v.name)}/_variant.jpg`, `${v.name.toLowerCase()} ${t.name.toLowerCase()}`);
      for (const k of v.palette as Colour[])
        add(k, `${t.id}/${v.id}/${k.id}`, `${t.name} › ${v.name} › ${k.name}`, `${cf}/${part(t.name)}/${part(v.name)}/${part(k.name).toLowerCase()}.jpg`, `${v.name.toLowerCase()} ${t.name.toLowerCase()}, in ${k.name.toLowerCase()} (${k.hex})`);
    }
  }
  return out;
}

export function ReviewMode({ d, setD, setDirty, storage, notify, onClose }: { d: Dataset; setD(fn: (d: Dataset) => Dataset): void; setDirty(v: boolean): void; storage: Storage; notify(m: string, ok?: boolean): void; onClose(): void }) {
  const counts = useMemo(() => Object.fromEntries(d.categories.map((c) => [c.id, itemsOf(d, c.id).filter((x) => !x.item.bad).length])), [d]);
  const [cat, setCat] = useState(() => d.categories.find((c) => counts[c.id] > 0)?.id ?? d.categories[0]?.id);
  const all = useMemo(() => itemsOf(d, cat).map((x) => x.item), [d, cat]);
  const open = all.filter((x) => !x.bad);
  const [bad, setBad] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const listed = all.filter((x) => x.bad);
  const toggle = (k: string) => setBad((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  const approveRest = async () => {
    const good = open.length - bad.size;
    if (!confirm(`Approve ${good} ${good === 1 ? 'image' : 'images'}${bad.size ? ` and list ${bad.size} as bad for ChatGPT` : ''}, then save?`)) return;
    const next = structuredClone(d);
    for (const { node, item } of itemsOf(next, cat)) {
      if (item.bad) continue; // marked bad earlier: stays listed
      if (bad.has(item.key)) { node.previewBad = true; delete node.previewApproved; }
      else { node.previewApproved = true; delete node.previewBad; }
    }
    setSaving(true);
    try {
      const r = await api.saveDataset(next);
      setD(() => next);
      setDirty(false);
      setBad(new Set());
      notify(`${good} approved${bad.size ? `, ${bad.size} listed for ChatGPT` : ''}. ${savedMessage(r.storage)}`, true);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const chatgpt = listed.map((x) => `${x.path} — ${x.what[0].toUpperCase()}${x.what.slice(1)}`).join('\n');
  const copy = async () => {
    try { await navigator.clipboard.writeText(`Make one square photorealistic image (1:1, at least 1024 px) for each line. No people, text or logos. Give me ONE zip with these exact folders and file names:\n\n${chatgpt}`); notify('Copied for ChatGPT', true); }
    catch { notify('Could not copy. Select the text and copy it.'); }
  };
  const unmark = async (key: string) => {
    const next = structuredClone(d);
    const hit = itemsOf(next, cat).find((x) => x.item.key === key);
    if (!hit) return;
    delete hit.node.previewBad;
    setD(() => next);
    setDirty(true);
    notify('Back to "not approved". Press Save in the dataset bar to keep it.', true);
  };

  return (
    <div className="review" role="dialog" aria-modal="true" aria-label="Review images" data-testid="review">
      <header className="review-top">
        <h2>Review images</h2>
        <select value={cat} onChange={(e) => { setCat(e.target.value); setBad(new Set()); }} aria-label="Category" data-testid="review-cat">
          {d.categories.map((c) => <option key={c.id} value={c.id}>{c.name} · {counts[c.id]} to review</option>)}
        </select>
        <span className="review-help">Tap a picture to mark it bad (red). Then approve the rest in one go.</span>
        <button className="abtn primary" disabled={!open.length || saving || storage === 'readonly'} onClick={approveRest} data-testid="review-approve">
          {saving ? 'Saving' : `Approve the rest (${open.length - bad.size})`}
        </button>
        <button className="abtn" onClick={onClose} data-testid="review-close">Close</button>
      </header>
      {open.length === 0 && <p className="review-empty" data-testid="review-empty">Nothing waiting for review in this category.</p>}
      <div className="review-grid">
        {open.map((x) => (
          <button key={x.key} className={`review-tile${bad.has(x.key) ? ' bad' : ''}`} aria-pressed={bad.has(x.key)} onClick={() => toggle(x.key)} data-testid={`review-${x.key}`}>
            <img src={x.src} alt="" loading="lazy" />
            {bad.has(x.key) && <span className="review-tag">Bad</span>}
            <span className="review-name">{x.name}</span>
          </button>
        ))}
      </div>
      {listed.length > 0 && (
        <section className="review-bad" data-testid="review-bad">
          <div className="list-row"><h3>Listed for ChatGPT · {listed.length}</h3><button className="abtn small" onClick={copy} data-testid="review-copy">Copy for ChatGPT</button></div>
          <p className="hint">These also appear in missing/*.md after the next image import. A new image from the zip replaces each one.</p>
          <ul>
            {listed.map((x) => (
              <li key={x.key}><img src={x.src} alt="" /><span><b>{x.name}</b><code>{x.path}</code></span><button className="link" onClick={() => void unmark(x.key)}>Not bad</button></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
