// The room screen (markup and classes from eyeconic360-mobile-prototype.html): header, versions row, the photo with
// pins and Compare / Edit, "Your designs", and the category bar. Popups: compare (full screen), describe a change,
// your designs, save-before-leaving, open another version, and finish (QR, WhatsApp, copy link, new visitor).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import qrcode from 'qrcode-generator';
import { SmallImg } from './SmallImg';
import { choiceThumb, fullLine, looksFor, slotChanges, type StudioData } from '../data';
import { encodeDesign } from '../link';
import { DATA, type RoomAssets } from '../loader';
import { layerSpecs } from '../layers';
import { composite } from '../render/compositor';
import { isCustom, useStore, type Version } from '../store';
import type { Choice, DataCategory } from '../types';
import { LineIcon } from './CategoryBar';
import { Ic, roomLabel } from './Flow';

/** "Floor" or "Sofa" for an object; the drawn area's own label. */
export function nameOf(data: StudioData, assets: RoomAssets, objectId: string, drawnLabel?: string) {
  const o = assets.room.objects.find((x) => x.id === objectId);
  if (!o) return drawnLabel ?? 'Drawn area';
  const c = data.categoryOf(assets.room.id, objectId);
  return ['floor', 'wall', 'ceiling'].includes(c?.id ?? '') ? c!.name : o.label;
}

/** Picture of a choice: an image, or a plain colour. */
export function ChoicePic({ c, data, own, size = 46 }: { c?: Choice; data: StudioData; own?: string; size?: number }) {
  const t = choiceThumb(c, data, own);
  return t.src ? <SmallImg src={t.src} size={size} alt="" /> : <span className="hexpic" style={{ background: t.hex ?? 'var(--surface2)' }} aria-hidden="true" />;
}

const BRAND = '360Eye';
const key = (c: Record<string, Choice> | undefined) => JSON.stringify(Object.keys(c ?? {}).sort().map((k) => [k, c![k]]));

/** Closing animation, then the change (the prototype's closeOut: 230 ms). */
function useCloser() {
  const [out, setOut] = useState(false);
  const close = (then: () => void) => { setOut(true); window.setTimeout(() => { then(); setOut(false); }, 230); };
  return { out, close };
}

type Ov = null | 'prompt' | 'all' | 'leave' | 'compare' | 'exit' | 'rooms' | { switchTo: number };

/** Header while the room is still loading. */
export function RoomTop({ title, img }: { title: string; img?: string }) {
  const s = useStore();
  return (
    <div className="top">
      <button className="ib" onClick={() => s.go(s.lead ? (isCustom(s.roomId) ? 'how' : 'setup') : 'details')} aria-label="Back" data-testid="back"><Ic n="back" /></button>
      <span className="title">{img && <img src={img} alt="" />}<span>{title}</span></span>
      <span style={{ width: 38 }} />
    </div>
  );
}

export function RoomScreen({ assets, data, rooms, stage, editor }: { assets: RoomAssets; data: StudioData; rooms: { id: string; name: string }[]; stage: ReactNode; editor: ReactNode }) {
  const room = assets.room;
  const roomId = room.id;
  const s = useStore();
  const choices = s.choices[roomId] ?? {};
  const requests = s.requests[roomId] ?? [];
  const drawn = s.drawn[roomId] ?? [];
  const versions: Version[] = s.versions[roomId] ?? [{ label: 'Original', choices: {} }];
  const cur = Math.min(s.verCur[roomId] ?? 0, versions.length - 1);
  const dirty = key(choices) !== key(versions[cur]?.choices);
  const [ov, setOv] = useState<Ov>(null);
  const { out, close } = useCloser();
  const [draft, setDraft] = useState('');
  const custom = isCustom(roomId);
  const editing = !!(s.selectedId || s.chooser);
  const myRooms = s.rooms.filter((r) => isCustom(r.id));

  // first visit (a design link, or after a reload): V1 is the original photo
  useEffect(() => {
    if (!useStore.getState().versions[roomId]) useStore.setState((st) => ({ versions: { ...st.versions, [roomId]: [{ label: 'Original', choices: {} }] }, verCur: { ...st.verCur, [roomId]: 0 } }));
  }, [roomId]);
  // the theme picked on the size + theme screen becomes V2
  useEffect(() => {
    const st = useStore.getState();
    if (!st.pendingLook || st.roomId !== roomId) return;
    const look = looksFor(data, room).find((l) => l.id === st.look);
    useStore.setState({ pendingLook: false });
    if (!look) return;
    st.applyMany(slotChanges(data, room, look.items), `look:${look.id}`, `Look: ${look.name}`);
    useStore.getState().saveVersion(look.name);
  }, [roomId, s.pendingLook]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && ov) close(() => setOv(null)); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const closeOv = () => close(() => setOv(null));
  const loadVersion = (i: number) => { s.loadChoices(versions[i].choices, `version:${i + 1}`); useStore.setState((st) => ({ verCur: { ...st.verCur, [roomId]: i } })); };
  const leaveTo = () => s.go(custom ? 'how' : 'setup');
  const own = (oid: string) => data.typeOf(roomId, oid)?.id;
  const label = (oid: string) => nameOf(data, assets, oid, drawn.find((d) => d.id === oid)?.label);
  const catName = (oid: string) => data.categoryOf(roomId, oid)?.name ?? label(oid);

  // most recent first (from the undo history)
  const order: string[] = [];
  for (let i = s.undo.length - 1; i >= 0; i--) for (const it of s.undo[i].items) if (s.undo[i].roomId === roomId && !order.includes(it.objectId)) order.push(it.objectId);
  const changed = Object.keys(choices).sort((a, b) => (order.indexOf(a) + 1 || 1e9) - (order.indexOf(b) + 1 || 1e9));
  const n = changed.length + requests.length;

  // categories: everything this kind of room offers, what the room has first; badge = changed objects
  const objects = data.objectsOf(room);
  const kind = data.kindOf(roomId);
  const all = data.dataset.categories.filter((c) => !kind || kind.categories.includes(c.id));
  const mineOf = (c: DataCategory) => objects.filter((o) => data.categoryOf(roomId, o.id)?.id === c.id);
  const cats = [...all.filter((c) => mineOf(c).length), ...all.filter((c) => !mineOf(c).length)];
  const openCat = (c: DataCategory) => {
    const mine = mineOf(c);
    if (!mine.length) return s.notify(`No ${c.name.toLowerCase()} to change in this room yet`);
    if (mine.length === 1) s.select(mine[0].id);
    else s.setChooser(c.id);
  };
  const edit = (oid: string) => { setOv(null); s.select(oid); };

  // AI preview of the room with the chosen designs: no AI service is connected for visitors yet (and none offline)
  const preview = () => s.notify('AI preview is coming soon');

  const compare = () => {
    if (versions.length < 2 && !dirty) { setOv(null); s.notify('Make a change first, then compare.'); return; }
    setOv('compare');
  };

  return (
    <>
      <div className="top">
        <button className="ib" onClick={() => (dirty ? setOv('leave') : leaveTo())} aria-label="Back" data-testid="back"><Ic n="back" /></button>
        {(() => {
          const title = <><img src={custom ? assets.photo.src : `${DATA}/rooms/${roomId}/thumb.webp`} alt="" /><span>{custom ? (rooms.find((r) => r.id === roomId)?.name ?? 'Your photo') : roomLabel(kind?.id ?? '', rooms.find((r) => r.id === roomId)?.name ?? room.name)}</span></>;
          return custom && myRooms.length > 1
            ? <button className="title sw" onClick={() => setOv('rooms')} aria-label="Switch room" data-testid="room-switch">{title}<Ic n="M7 10l5 5 5-5" s={14} /></button>
            : <span className="title">{title}</span>;
        })()}
        <button className="ib" onClick={() => setOv('exit')} aria-label="Finish visit" data-testid="top-share"><Ic n="exit" /></button>
      </div>
      <div className="vers" data-testid="versions">
        {versions.map((v, i) => (
          <button key={i} className={i === cur && !dirty ? 'on' : ''} title={v.label} onClick={() => { if (i === cur && !dirty) return; if (dirty) setOv({ switchTo: i }); else loadVersion(i); }} data-testid={`ver-${i + 1}`}>V{i + 1}</button>
        ))}
        {dirty && <><button className="on" aria-current="true" data-testid="ver-now">Now</button>
          <button className="save" onClick={() => { s.saveVersion('Saved'); s.notify(`Saved as V${versions.length + 1}`); }} data-testid="ver-save">+ Save V{versions.length + 1}</button></>}
      </div>
      <div className="photo" style={{ ['--ar' as string]: room.size[0] / room.size[1] }}>
        {stage}
        <div className="ov">
          {custom && <button onClick={() => s.setDrawMode(true)} data-testid="tool-draw"><Ic n="pen" s={15} />Draw</button>}
          <button onClick={compare} aria-label="Compare" title="Compare" data-testid="tool-compare"><Ic n="cmp" s={17} /></button>
          <button onClick={() => { setDraft(''); setOv('prompt'); }} aria-label="Describe a change" title="Describe a change" data-testid="prompt-open"><Ic n="pen" s={17} /></button>
        </div>
      </div>
      <div className="edits" data-testid="design-strip">
        <div className="eh"><b>Your designs<span data-testid="strip-count">{n}</span></b><span className="acts"><button className="pv" onClick={preview} data-testid="ai-preview"><Ic n="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z" s={13} />Preview</button>{n > 0 && <button onClick={() => setOv('all')} data-testid="design-all">View all ›</button>}</span></div>
        <div className="row">
          {n === 0 && <span className="chip empty" data-testid="side-hint">{custom ? 'Tap Draw, then draw around anything to change it' : 'Tap a red dot or a category below'}</span>}
          {changed.map((oid) => (
            <button key={oid} className="chip" onClick={() => s.select(oid)} data-testid={`chip-${oid}`}>
              <ChoicePic c={choices[oid]} data={data} own={own(oid)} size={24} />{catName(oid)} · {fullLine(choices[oid], data, own(oid)).split(' · ').pop()}
            </button>
          ))}
          {requests.map((r, i) => <button key={`r${i}`} className="chip" onClick={() => setOv('all')}>✏️ {r.slice(0, 24)}{r.length > 24 ? '…' : ''}</button>)}
        </div>
        {/* bigger screens: the full list instead of chips (CSS shows one or the other) */}
        <div className="list elist" data-testid="design-list">
          {changed.map((oid) => (
            <div className="lr" key={oid}>
              <ChoicePic c={choices[oid]} data={data} own={own(oid)} />
              <div className="t"><b>{catName(oid)}{label(oid) !== catName(oid) ? ` · ${label(oid)}` : ''}</b>{fullLine(choices[oid], data, own(oid))}</div>
              <button className="ib" onClick={() => s.select(oid)} aria-label={`Change ${label(oid)}`} data-testid={`el-edit-${oid}`}><Ic n="pen" s={16} /></button>
              <button className="ib" onClick={() => { s.setChoice(oid, undefined, `${oid}:remove`); s.notify(`${catName(oid)} back to original`, true); }} aria-label={`Remove ${label(oid)}`} data-testid={`el-x-${oid}`}><Ic n="x" s={16} /></button>
            </div>
          ))}
          {requests.map((r, i) => (
            <div className="lr" key={`r${i}`}>
              <span className="ib" style={{ width: 46, height: 46, borderRadius: 10 }}><Ic n="pen" /></span>
              <div className="t"><b>Your request</b>{r}</div><span style={{ width: 34 }} />
              <button className="ib" onClick={() => s.removeRequest(i)} aria-label="Remove request"><Ic n="x" s={16} /></button>
            </div>
          ))}
          {n === 0 && <p className="sub" style={{ padding: '6px 0' }}>{custom ? 'Tap Draw, then draw around anything to change it' : 'Tap a red dot on the photo, or a category below'}</p>}
        </div>
      </div>
      {!custom && (
        <nav className="catbar" aria-label="Categories" data-testid="dock">
          {cats.map((c) => {
            const k = mineOf(c).filter((o) => choices[o.id]).length;
            return (
              <button key={c.id} className={`cat${k ? ' ch' : ''}`} onClick={() => openCat(c)} data-testid={`cat-${c.id}`} title={`${c.name}: ${mineOf(c).length} in this room`}>
                <span className="ic"><LineIcon name={c.icon} size={20} /></span>{c.name}{k > 0 && <b>{k}</b>}
              </button>
            );
          })}
        </nav>
      )}
      {editor}
      {ov && overlay(ov, out)}
      {s.toast && !ov && !editing && (
        <div className="toast" role="status" data-testid="undo-toast"><span>{s.toast}</span>
          {s.toastUndo && <button onClick={() => { s.undoStep(); useStore.setState({ toast: null, toastUndo: false }); }} data-testid="undo-toast-btn">Undo</button>}
        </div>
      )}
    </>
  );

  function overlay(ov: Exclude<Ov, null>, out: boolean) {
    const wrap = (inner: ReactNode, card = false) => (
      <div className={`layer${out ? ' out' : ''}`} style={card ? { justifyContent: 'center' } : undefined}>
        <div className="dim" onClick={closeOv} />{inner}
      </div>
    );
    const X = <button className="x" onClick={closeOv} aria-label="Close" data-testid="design-close"><Ic n="x" s={16} /></button>;
    if (ov === 'prompt') return wrap(
      <div className="sheet" role="dialog" aria-label="Describe a change" data-testid="prompt">
        <div className="sh"><b>Describe a change</b>{X}</div>
        <textarea value={draft} maxLength={300} onChange={(e) => setDraft(e.target.value)} placeholder="e.g. Make the wall behind the sofa sage green and add a brass floor lamp" data-testid="prompt-text" autoFocus />
        <p className="note" style={{ margin: '6px 0 10px' }}>Saved with your design. Our team uses it; AI previews are coming soon.</p>
        <button className="btn pri" disabled={!draft.trim()} onClick={() => { s.addRequest(draft.trim()); setOv(null); s.notify('Request saved to your design'); }} data-testid="prompt-generate">Save request</button>
      </div>,
    );
    if (ov === 'rooms') return wrap(
      <div className="sheet" role="dialog" aria-label="Your rooms" data-testid="rooms-sheet">
        <div className="sh"><b>Your rooms</b>{X}</div>
        <div className="list">
          {myRooms.map((r) => (
            <button className="lr" key={r.id} onClick={() => { setOv(null); if (r.id !== roomId) s.setRoom(r.id); }} data-testid={`room-${r.id}`} style={{ width: '100%', textAlign: 'left' }}>
              {s.customThumbs[r.id] ? <img src={s.customThumbs[r.id]} alt="" style={{ width: 46, height: 46, borderRadius: 10, objectFit: 'cover' }} /> : <span className="hexpic" />}
              <div className="t"><b>{r.name}</b>{r.id === roomId ? 'On screen' : `${Object.keys(s.choices[r.id] ?? {}).length} changes`}</div>
            </button>
          ))}
        </div>
      </div>,
    );
    if (ov === 'all') return wrap(
      <div className="sheet" role="dialog" aria-label="Your designs" data-testid="design-sheet">
        <div className="sh"><b>Your designs ({n})</b>{X}</div>
        <div className="list">
          {changed.map((oid) => (
            <div className="lr" key={oid} data-testid={`dr-${oid}`}>
              <ChoicePic c={choices[oid]} data={data} own={own(oid)} />
              <div className="t"><b>{catName(oid)}{label(oid) !== catName(oid) ? ` · ${label(oid)}` : ''}</b>{fullLine(choices[oid], data, own(oid))}</div>
              <button className="ib" onClick={() => edit(oid)} aria-label={`Change ${label(oid)}`} data-testid={`dr-edit-${oid}`}><Ic n="pen" s={16} /></button>
              <button className="ib" onClick={() => { s.setChoice(oid, undefined, `${oid}:remove`); s.notify(`${catName(oid)} back to original`, true); }} aria-label={`Remove ${label(oid)}`} data-testid={`dr-x-${oid}`}><Ic n="x" s={16} /></button>
            </div>
          ))}
          {requests.map((r, i) => (
            <div className="lr" key={`r${i}`} data-testid={`dr-req-${i}`}>
              <span className="ib" style={{ width: 46, height: 46, borderRadius: 10 }}><Ic n="pen" /></span>
              <div className="t"><b>Your request</b>{r}</div><span style={{ width: 34 }} />
              <button className="ib" onClick={() => s.removeRequest(i)} aria-label="Remove request" data-testid={`req-x-${i}`}><Ic n="x" s={16} /></button>
            </div>
          ))}
          {!n && <p className="sub" style={{ padding: '10px 0' }}>No designs yet.</p>}
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button className="btn sec" onClick={compare} data-testid="design-compare">Compare</button>
          <button className="btn pri" onClick={() => setOv('exit')} data-testid="tool-save">Finish</button>
        </div>
      </div>,
    );
    if (ov === 'compare') return <Compare assets={assets} data={data} versions={versions} cur={cur} dirty={dirty} choices={choices} out={out} onClose={closeOv} />;
    if (ov === 'leave') return wrap(
      <div className="card" role="dialog" aria-label="Save your changes?" data-testid="leave-card">
        <b style={{ fontSize: 15 }}>Save your changes?</b><p className="sub" style={{ margin: '4px 0 14px' }}>You changed this room since V{cur + 1}.</p>
        <div className="stack">
          <button className="btn pri" onClick={() => { s.saveVersion('Saved'); setOv(null); leaveTo(); }} data-testid="leave-save">Save as V{versions.length + 1}</button>
          <button className="btn sec" onClick={() => { loadVersion(cur); setOv(null); leaveTo(); }} data-testid="leave-discard">Discard changes</button>
          <button className="btn" onClick={closeOv} style={{ height: 36, fontWeight: 500, color: 'var(--muted)' }} data-testid="leave-keep">Keep editing</button>
        </div>
      </div>, true,
    );
    if (typeof ov === 'object') {
      const i = ov.switchTo;
      return wrap(
        <div className="card" role="dialog" aria-label={`Open V${i + 1}?`} data-testid="switch-card">
          <b style={{ fontSize: 15 }}>Open V{i + 1}?</b><p className="sub" style={{ margin: '4px 0 14px' }}>Your current changes aren’t saved yet.</p>
          <div className="stack">
            <button className="btn pri" onClick={() => { s.saveVersion('Saved'); loadVersion(i); setOv(null); }} data-testid="sw-save">Save as V{versions.length + 1}, then open</button>
            <button className="btn sec" onClick={() => { loadVersion(i); setOv(null); }} data-testid="sw-discard">Discard and open V{i + 1}</button>
            <button className="btn" onClick={closeOv} style={{ height: 36, fontWeight: 500, color: 'var(--muted)' }}>Cancel</button>
          </div>
        </div>, true,
      );
    }
    return wrap(<Finish assets={assets} data={data} onClose={closeOv} />);
  }
}

/** Composite a set of choices into an image (for compare). Cached per design. */
const shots = new Map<string, Promise<string>>();
function shotOf(assets: RoomAssets, data: StudioData, choices: Record<string, Choice>, drawn: ReturnType<typeof useStore.getState>['drawn'][string]): Promise<string> {
  const k = `${assets.room.id}|${key(choices)}|${drawn?.length ?? 0}`;
  if (!shots.has(k)) {
    if (!Object.keys(choices).length) { shots.set(k, Promise.resolve(assets.photo.src)); return shots.get(k)!; }
    const [W, H] = assets.room.size;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    shots.set(k, composite(c.getContext('2d')!, assets, data, layerSpecs(assets, choices, drawn ?? [])).then(() => new Promise<string>((ok) => c.toBlob((b) => ok(b ? URL.createObjectURL(b) : c.toDataURL('image/jpeg', 0.9)), 'image/jpeg', 0.9))));
  }
  return shots.get(k)!;
}

function Compare({ assets, data, versions, cur, dirty, choices, out, onClose }: { assets: RoomAssets; data: StudioData; versions: Version[]; cur: number; dirty: boolean; choices: Record<string, Choice>; out: boolean; onClose(): void }) {
  const drawn = useStore((s) => s.drawn[assets.room.id]);
  const opts = versions.map((_, i) => ({ v: String(i), n: `V${i + 1}` }));
  if (dirty) opts.push({ v: 'now', n: 'Now' });
  const [sel, setSel] = useState(() => {
    const last = String(versions.length - 1);
    const p = dirty ? { b: last, a: 'now' } : { b: String(Math.max(0, cur - 1)), a: String(cur) };
    if (p.a === p.b) p.b = p.a === '0' ? '1' : '0';
    return p;
  });
  const [x, setX] = useState(50);
  const [src, setSrc] = useState<{ b?: string; a?: string }>({});
  const of = (k: string) => (k === 'now' ? choices : versions[+k]?.choices ?? {});
  useEffect(() => {
    let live = true;
    shotOf(assets, data, of(sel.b), drawn).then((b) => live && setSrc((s) => ({ ...s, b })));
    shotOf(assets, data, of(sel.a), drawn).then((a) => live && setSrc((s) => ({ ...s, a })));
    return () => { live = false; };
  }, [sel.a, sel.b]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (k: 'a' | 'b', other: 'a' | 'b') => (
    <select value={sel[k]} onChange={(e) => setSel({ ...sel, [k]: e.target.value })} aria-label={k === 'b' ? 'Before version' : 'After version'} data-testid={`cmp-${k}`}>
      {opts.map((o) => <option key={o.v} value={o.v} disabled={sel[other] === o.v}>{o.n}</option>)}
    </select>
  );
  return (
    <div className={`cmpfull${out ? ' out' : ''}`} role="dialog" aria-label="Compare versions" data-testid="compare-ui">
      <div className="top"><span style={{ width: 38 }} /><span className="title" style={{ color: '#fff' }}><span>Compare</span></span>
        <button className="ib cx" onClick={onClose} aria-label="Close" data-testid="compare-close"><Ic n="x" /></button></div>
      <div className="cmpbox" style={{ ['--x' as string]: `${x}%` }}>
        {src.b && <img src={src.b} alt="Before" />}{src.a && <img className="aft" src={src.a} alt="After" />}
        <span className="ln" /><span className="hd"><Ic n="lr" s={16} /></span>
        <input type="range" min={0} max={100} value={x} onChange={(e) => setX(+e.target.value)} aria-label="Slide to compare" />
        <span className="vsel b"><small>Before</small>{pick('b', 'a')}</span><span className="vsel a"><small>After</small>{pick('a', 'b')}</span>
      </div>
      <p className="cmpnote">Drag left and right to compare · a version can’t be on both sides</p>
    </div>
  );
}

function QrCode({ text }: { text: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return <div className="qr" role="img" aria-label="QR code of your design link" dangerouslySetInnerHTML={{ __html: qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }) }} />;
}

/** Finish this visit: QR and link to the design, WhatsApp to the client, copy, new visitor. */
function Finish({ assets, data, onClose }: { assets: RoomAssets; data: StudioData; onClose(): void }) {
  const choices = useStore((s) => s.choices);
  const lead = useStore((s) => s.lead);
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const t = useRef(0);
  useEffect(() => { let live = true; encodeDesign(assets.room.id, choices, data).then((p) => live && setLink(location.origin + p)); return () => { live = false; window.clearTimeout(t.current); }; }, [assets, choices, data]);
  const first = lead?.name.split(' ')[0] ?? '';
  const drawn = useStore((s) => s.drawn[assets.room.id]);
  const [saving, setSaving] = useState(false);
  /** the current design photo as a JPG download */
  const saveImage = async () => {
    setSaving(true);
    const [W, H] = assets.room.size;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    await composite(c.getContext('2d')!, assets, data, layerSpecs(assets, choices[assets.room.id] ?? {}, drawn ?? []));
    c.toBlob((b) => {
      setSaving(false);
      if (!b) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = `360eye-${assets.room.id}-design.jpg`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      useStore.getState().notify('Image saved');
    }, 'image/jpeg', 0.9);
  };
  const wa = () => {
    const msg = `Hi ${first || 'there'}, here is your ${BRAND} interior design: ${link}`;
    window.open(`https://wa.me/${lead?.phone ? `91${lead.phone}` : ''}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); } catch { useStore.getState().notify('Could not copy. Long-press the link to copy it.'); return; }
    setCopied(true);
    t.current = window.setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="sheet" style={{ textAlign: 'center' }} role="dialog" aria-label="Finish this visit" data-testid="takehome">
      <div className="sh"><b>Finish this visit</b><button className="x" onClick={onClose} aria-label="Close" data-testid="finish-close"><Ic n="x" s={16} /></button></div>
      <p className="sub" style={{ margin: '-4px 0 0' }}>Share {first || 'the client'}’s design. They scan or open the link.</p>
      {link ? <QrCode text={link} /> : <div className="qr" />}
      <div className="link" data-testid="design-link">{link}</div>
      <div className="stack">
        <button className="btn pri" onClick={wa} disabled={!link} data-testid="share"><Ic n="wa" s={17} />Send to client on WhatsApp</button>
        <button className="btn sec" onClick={copy} disabled={!link} data-testid="copy-link"><Ic n="copy" s={16} />{copied ? 'Copied ✓' : 'Copy link'}</button>
        <button className="btn sec" onClick={saveImage} disabled={saving} data-testid="save-image"><Ic n="M12 4v11M7 10l5 5 5-5M5 20h14" s={16} />{saving ? 'Saving…' : 'Save image'}</button>
        <button className="btn sec" onClick={() => window.dispatchEvent(new CustomEvent('eye:new-visitor'))} data-testid="tool-new">Start a new visitor</button>
      </div>
      {isCustom(assets.room.id) && <p className="note">Your photo stays on this device: the link opens the studio.</p>}
    </div>
  );
}

