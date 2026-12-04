// The room screen around the photo: the island pill (room, changes, menu), the prompt box, "Your selection" and the
// category dock. One structure for every screen; CSS decides portrait, landscape and desktop, so rotating keeps
// everything where it was.
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { SmallImg } from './SmallImg';
import { choiceThumb, fullLine, lookIsOn, looksFor, shortChoice, slotChanges, type StudioData } from '../data';
import type { RoomAssets } from '../loader';
import { useStore, type Step4 } from '../store';
import type { Choice, DataCategory, Look } from '../types';
import { LineIcon } from './CategoryBar';
import { Dots } from './Flow';

const CheckIcon = ({ size = 14 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
const Line = ({ d, size = 20 }: { d: string; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"><path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
const PENCIL = 'M4 20l4-1L18.5 8.5a2.1 2.1 0 00-3-3L5 16l-1 4z';

/** "Floor" or "Sofa" for an object; the drawn area's own label. */
function nameOf(data: StudioData, assets: RoomAssets, objectId: string, drawnLabel?: string) {
  const o = assets.room.objects.find((x) => x.id === objectId);
  if (!o) return drawnLabel ?? 'Drawn area';
  const c = data.categoryOf(assets.room.id, objectId);
  return ['floor', 'wall', 'ceiling'].includes(c?.id ?? '') ? c!.name : o.label;
}

export { swatchOf } from '../swatchOf';

/** Island: logo, room and number of changes. On each change it opens for 2 s ("Floor -> Marble · Indian"). Tap: menu. */
export function Island({ assets, data, rooms }: { assets: RoomAssets | null; data: StudioData; rooms: { id: string; name: string }[] }) {
  const roomId = useStore((s) => s.roomId);
  const choices = useStore((s) => s.choices);
  const requests = useStore((s) => s.requests);
  const last = useStore((s) => s.lastChange);
  const drawn = useStore((s) => s.drawn[roomId]);
  const [msg, setMsg] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const idle = useRef<HTMLSpanElement>(null);
  const said = useRef<HTMLSpanElement>(null);
  const [w, setW] = useState({ idle: 160, msg: 220 });
  const room = rooms.find((r) => r.id === roomId);
  const count = Object.keys(choices[roomId] ?? {}).length + (requests[roomId]?.length ?? 0);

  useEffect(() => {
    if (!last || !assets || last.roomId !== assets.room.id || Date.now() - last.at > 1500) return;
    if (last.text) setMsg(last.text);
    else {
      const c = choices[last.roomId]?.[last.objectId];
      const who = nameOf(data, assets, last.objectId, drawn?.find((d) => d.id === last.objectId)?.label);
      setMsg(`${who} → ${shortChoice(c, data, data.typeOf(last.roomId, last.objectId)?.id)}`);
    }
    const t = window.setTimeout(() => setMsg(null), 2000);
    return () => window.clearTimeout(t);
  }, [last]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    setW({ idle: idle.current?.offsetWidth ?? 160, msg: said.current?.offsetWidth ?? 220 });
  }, [msg, count, room?.name]);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!(e.target as Element).closest?.('.island-wrap')) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', esc); };
  }, [open]);

  const width = Math.min(msg ? w.msg : w.idle, (typeof innerWidth === 'number' ? innerWidth : 400) - 120);
  return (
    <div className={`island-wrap${open ? ' open' : ''}`}>
      <button className={`island${msg ? ' talking' : ''}`} style={{ ['--half' as string]: Math.round(width / 2) }} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={`${room?.name ?? 'Room'}, ${count} changes. Menu`} data-testid="island">
        <span className="isl-bg" aria-hidden="true"><i className="cap l" /><i className="mid" /><i className="cap r" /></span>
        <span className="isl-idle" ref={idle}>
          <img src="/brand/360eye-logo.svg" alt="" width="14" height="20" />
          <span className="isl-room">{room?.name}</span>
          {count > 0 && <span className="isl-count" data-testid="island-count">{count}</span>}
        </span>
        <span className="isl-msg" ref={said} role="status" aria-live="polite" data-testid="island-msg"><span>{msg ?? ''}</span>{msg && <CheckIcon />}</span>
      </button>
      {open ? <IslandMenu rooms={rooms} close={() => setOpen(false)} /> : assets && <UndoToast assets={assets} data={data} />}
    </div>
  );
}

function IslandMenu({ rooms, close }: { rooms: { id: string; name: string }[]; close(): void }) {
  const s = useStore();
  const act = (fn: () => void) => () => { close(); fn(); };
  return (
    <div className="island-menu glass" role="menu" data-testid="island-menu">
      <Dots step={4} />
      <div className="menu-rooms">
        {rooms.map((r) => {
          const n = Object.keys(s.choices[r.id] ?? {}).length;
          return (
            <button key={r.id} role="menuitem" className={r.id === s.roomId ? 'active' : ''} aria-current={r.id === s.roomId} onClick={act(() => s.setRoom(r.id))} data-testid={`room-${r.id}`}>
              <span>{r.name}</span>{n > 0 && <span className="isl-count">{n}</span>}
            </button>
          );
        })}
        <button role="menuitem" className="quiet" onClick={act(() => s.go('rooms'))} data-testid="menu-rooms">All rooms</button>
      </div>
      <div className="menu-actions">
        <button role="menuitem" onClick={act(() => s.setCompare(!s.compare))} disabled={!Object.keys(s.choices[s.roomId] ?? {}).length} data-testid="menu-compare"><Line d="M12 3v18M5 6h4v12H5zM15 6h4v12h-4z" />Before / after</button>
        <button role="menuitem" onClick={act(() => s.setTakeHome(true))} data-testid="top-share"><Line d="M12 15V3m0 0L8 7m4-4l4 4M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7" />Take home</button>
        <button role="menuitem" onClick={act(() => s.setTheme(s.theme === 'dark' ? 'light' : 'dark'))} data-testid="theme"><Line d={s.theme === 'dark' ? 'M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6L4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 16a4 4 0 100-8 4 4 0 000 8z' : 'M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z'} />{s.theme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
        <button role="menuitem" onClick={act(() => window.dispatchEvent(new CustomEvent('eye:new-visitor')))} data-testid="tool-new"><Line d="M12 5v14M5 12h14" />New visitor</button>
      </div>
    </div>
  );
}

/** "Describe a change…": saved with the design (and the lead) until AI previews are connected. Online only. */
export function PromptBox() {
  const [text, setText] = useState('');
  const [online, setOnline] = useState(navigator.onLine);
  const [wide, setWide] = useState(false);
  const addRequest = useStore((s) => s.addRequest);
  const notify = useStore((s) => s.notify);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', on); };
  }, []);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || !online) return;
    addRequest(t);
    setText('');
    setWide(false);
    notify('Saved with your design. AI previews are coming soon.');
  };
  return (
    <form className={`prompt glass${wide ? ' wide' : ''}`} onSubmit={submit} data-testid="prompt">
      <button type="button" className="prompt-pencil" aria-label="Describe a change" onClick={() => { setWide(true); setTimeout(() => input.current?.focus(), 50); }} data-testid="prompt-open"><Line d={PENCIL} /></button>
      <Line d={PENCIL} size={18} />
      <input ref={input} value={text} maxLength={300} placeholder="Describe a change…" onChange={(e) => setText(e.target.value)} aria-label="Describe a change" data-testid="prompt-text" enterKeyHint="send" />
      <button className="pill primary" type="submit" disabled={!online || !text.trim()} title={online ? '' : 'Needs internet'} data-testid="prompt-generate">{online ? 'Generate' : 'Online only'}</button>
    </form>
  );
}

/** "Floor changed · Undo" for 4 s after each change (not after an undo). */
function UndoToast({ assets, data }: { assets: RoomAssets; data: StudioData }) {
  const last = useStore((s) => s.lastChange);
  const undoStep = useStore((s) => s.undoStep);
  const drawn = useStore((s) => s.drawn[assets.room.id]);
  const [show, setShow] = useState<string | null>(null);
  useEffect(() => {
    if (!last || last.kind !== 'set' || last.roomId !== assets.room.id || Date.now() - last.at > 1500) return;
    setShow(last.text?.startsWith('Look: ') ? `${last.text.slice(6)} look applied`
      : last.ids.length > 1 ? `${last.ids.length} changes` : `${nameOf(data, assets, last.objectId, drawn?.find((d) => d.id === last.objectId)?.label)} changed`);
    const t = window.setTimeout(() => setShow(null), 4000);
    return () => window.clearTimeout(t);
  }, [last]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!show) return null;
  return (
    <div className="undo-toast glass" role="status" data-testid="undo-toast">
      <span>{show}</span><span aria-hidden="true">·</span>
      <button onClick={() => { undoStep(); setShow(null); }} data-testid="undo-toast-btn">Undo</button>
    </div>
  );
}

/** Picture of a choice: an image, or a plain colour circle. */
function ChoicePic({ c, data, own, size = 44 }: { c?: Choice; data: StudioData; own?: string; size?: number }) {
  const t = choiceThumb(c, data, own);
  return t.src ? <SmallImg src={t.src} size={size} alt="" width={size} height={size} /> : <i style={t.hex ? { background: t.hex } : undefined} />;
}

/** Under the photo: the hint before any change, then the "Your design" strip (last change, count). Tap: the list. */
export function DesignStrip({ assets, data }: { assets: RoomAssets; data: StudioData }) {
  const roomId = assets.room.id;
  const choices = useStore((s) => s.choices[roomId]);
  const drawn = useStore((s) => s.drawn[roomId]);
  const requests = useStore((s) => s.requests[roomId]);
  const last = useStore((s) => s.lastChange);
  const setOpen = useStore((s) => s.setDesignOpen);
  const list = Object.entries(choices ?? {});
  const n = list.length + (requests?.length ?? 0);
  if (!n) return <p className="meta side-hint" data-testid="side-hint">{roomId === 'custom' ? 'Draw around anything to change it.' : 'Tap a red dot, or pick a category below'}</p>;
  const lastId = last?.roomId === roomId && choices?.[last.objectId] ? last.objectId : list[list.length - 1]?.[0];
  const own = lastId ? data.typeOf(roomId, lastId)?.id : undefined;
  const lookText = last?.roomId === roomId && last.kind === 'set' && last.text?.startsWith('Look: ') ? last.text : null;
  const text = lookText ?? (lastId ? `${nameOf(data, assets, lastId, drawn?.find((d) => d.id === lastId)?.label)} → ${shortChoice(choices![lastId], data, own)}` : `Request: ${requests![requests!.length - 1]}`);
  return (
    <button className="strip glass" onClick={() => setOpen(true)} aria-label={`Your design: ${n} ${n === 1 ? 'change' : 'changes'}. Open the list`} data-testid="design-strip">
      <span className="strip-thumb">{lastId ? <ChoicePic c={choices![lastId]} data={data} own={own} /> : <Line d={PENCIL} size={18} />}</span>
      <span className="strip-text"><b>Your design</b><span data-testid="strip-last">{text}</span></span>
      <span className="strip-count" data-testid="strip-count">{n}</span>
      <Line d="M9 6l6 6-6 6" size={18} />
    </button>
  );
}

const stepOf = (c: Choice): Step4 => (c.colour ? 'colour' : c.surface ? 'finish' : c.variant ? 'variant' : 'type');

/** "Your design (N)": every choice with its picture; pencil opens that panel at that choice, x removes it. */
export function DesignSheet({ assets, data }: { assets: RoomAssets; data: StudioData }) {
  const roomId = assets.room.id;
  const open = useStore((s) => s.designOpen);
  const choices = useStore((s) => s.choices[roomId]);
  const drawn = useStore((s) => s.drawn[roomId]);
  const requests = useStore((s) => s.requests[roomId]);
  const s = useStore.getState;
  const list = Object.entries(choices ?? {});
  const n = list.length + (requests?.length ?? 0);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && s().setDesignOpen(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open && !n) s().setDesignOpen(false); }, [open, n]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null;
  const close = () => s().setDesignOpen(false);
  const x = <Line d="M7 7l10 10M17 7L7 17" size={18} />;
  return (
    <div className="sheet-backdrop design-backdrop" onClick={close}>
      <div className="sheet design-sheet" role="dialog" aria-modal="true" aria-labelledby="design-title" onClick={(e) => e.stopPropagation()} data-testid="design-sheet">
        <header className="design-head">
          <h2 id="design-title" className="serif-sm">Your design ({n})</h2>
          <button className="icon-btn" onClick={close} aria-label="Close" data-testid="design-close">{x}</button>
        </header>
        <ul className="design-list">
          {list.map(([oid, c]) => {
            const own = data.typeOf(roomId, oid)?.id;
            const label = nameOf(data, assets, oid, drawn?.find((d) => d.id === oid)?.label);
            const cat = data.categoryOf(roomId, oid)?.name ?? label;
            return (
              <li className="design-row" key={oid} data-testid={`dr-${oid}`}>
                <span className="dr-img"><ChoicePic c={c} data={data} own={own} size={56} /></span>
                <span className="dr-text"><b>{cat}{label !== cat && <small> · {label}</small>}</b><span>{fullLine(c, data, own)}</span></span>
                <button className="dr-btn" aria-label={`Change ${label}`} onClick={() => { close(); s().setStep(oid, stepOf(c)); s().select(oid); }} data-testid={`dr-edit-${oid}`}><Line d={PENCIL} /></button>
                <button className="dr-btn" aria-label={`Remove ${label}`} onClick={() => s().setChoice(oid, undefined, `${oid}:remove`)} data-testid={`dr-x-${oid}`}>{x}</button>
              </li>
            );
          })}
          {(requests ?? []).map((r, i) => (
            <li className="design-row request" key={`r${i}`} data-testid={`dr-req-${i}`}>
              <span className="dr-img"><Line d={PENCIL} size={22} /></span>
              <span className="dr-text"><b>Your request</b><span>{r}</span></span>
              <span />
              <button className="dr-btn" aria-label="Remove request" onClick={() => s().removeRequest(i)} data-testid={`req-x-${i}`}>{x}</button>
            </li>
          ))}
        </ul>
        <footer className="design-actions">
          <button className="btn" disabled={!list.length} onClick={() => { close(); s().select(null); s().setCompare(true); }} data-testid="design-compare">Compare</button>
          <button className="btn primary" onClick={() => { close(); s().setTakeHome(true); }} data-testid="tool-save">Take home</button>
        </footer>
      </div>
    </div>
  );
}

/** A ready look's icon: its colours as four quarters. */
function LookIcon({ look, data }: { look: Look; data: StudioData }) {
  const hexes = look.items.map((i) => (i.colour && data.colours.get(i.colour)?.hex) || '#C9BFAF').slice(0, 4);
  while (hexes.length < 4) hexes.push(hexes[hexes.length - 1] ?? '#C9BFAF');
  return <span className="look-icon" aria-hidden="true" style={{ background: `conic-gradient(${hexes.map((h, i) => `${h} ${i * 25}% ${(i + 1) * 25}%`).join(', ')})` }} />;
}

/** Glass dock: ready looks first, then the room's categories (phones held upright: 4 and More). Changed ones have a red dot. */
export function Dock({ assets, data }: { assets: RoomAssets; data: StudioData }) {
  const room = assets.room;
  const category = useStore((s) => s.category);
  const selectedId = useStore((s) => s.selectedId);
  const choices = useStore((s) => s.choices[room.id]) ?? {};
  const notify = useStore((s) => s.notify);
  const [more, setMore] = useState(false);
  const objects = data.objectsOf(room);
  const kind = data.kindOf(room.id);
  const all = data.dataset.categories.filter((c) => !kind || kind.categories.includes(c.id));
  const has = (c: DataCategory) => objects.some((o) => data.categoryOf(room.id, o.id)?.id === c.id);
  const cats = [...all.filter(has), ...all.filter((c) => !has(c))]; // what the room has comes first
  const looks = looksFor(data, room);
  const activeCat = category ?? (selectedId ? data.categoryOf(room.id, selectedId)?.id : null);
  if (room.id === 'custom') return null;
  const openCat = (c: DataCategory) => {
    setMore(false);
    const mine = objects.filter((o) => data.categoryOf(room.id, o.id)?.id === c.id);
    if (!mine.length) return notify(`No ${c.name.toLowerCase()} to change in this room yet`);
    if (mine.length === 1) useStore.setState({ category: c.id, chooser: null, selectedId: mine[0].id, drawMode: false, snap: 'half', designOpen: false });
    else useStore.getState().setChooser(c.id);
  };
  const applyLook = (l: Look) => {
    const s = useStore.getState();
    s.select(null);
    if (lookIsOn(data, room, l, choices)) return notify(`The ${l.name} look is on. Change any item you like.`);
    s.applyMany(slotChanges(data, room, l.items), `look:${l.id}`, `Look: ${l.name}`);
  };
  const item = (c: DataCategory, extra: boolean, prefix = 'cat') => {
    const mine = objects.filter((o) => data.categoryOf(room.id, o.id)?.id === c.id);
    const changed = mine.some((o) => choices[o.id]);
    return (
      <button key={c.id} className={`dock-item${activeCat === c.id ? ' active' : ''}${mine.length ? '' : ' empty'}${changed ? ' changed' : ''}${extra ? ' extra' : ''}`} aria-pressed={activeCat === c.id} data-testid={`${prefix}-${c.id}`}
        title={mine.length ? `${c.name}: ${mine.length} in this room` : `${c.name}: none in this room`} onClick={() => openCat(c)}>
        <LineIcon name={c.icon} size={22} />
        <span>{c.name}</span>
        {changed && <span className="sr-only"> (changed)</span>}
      </button>
    );
  };
  return (
    <>
      <nav className="dock glass" aria-label="Looks and categories" data-testid="dock">
        {looks.map((l) => {
          const on = lookIsOn(data, room, l, choices);
          return (
            <button key={l.id} className={`dock-item look${on ? ' on' : ''}`} aria-pressed={on} onClick={() => applyLook(l)} data-testid={`look-${l.id}`} title={`${l.name} look: ${l.items.map((i) => data.slotName(i.slot)).join(', ')}`}>
              <LookIcon look={l} data={data} />
              <span>{l.name}</span>
            </button>
          );
        })}
        {looks.length > 0 && <span className="dock-sep" aria-hidden="true" />}
        {cats.map((c, i) => item(c, i >= 4))}
        {cats.length > 4 && (
          <button className={`dock-item dock-more${cats.slice(4).some((c) => objects.some((o) => data.categoryOf(room.id, o.id)?.id === c.id && choices[o.id])) ? ' changed' : ''}`} onClick={() => setMore(true)} aria-expanded={more} data-testid="dock-more">
            <Line d="M5 12h.01M12 12h.01M19 12h.01" size={22} />
            <span>More</span>
          </button>
        )}
      </nav>
      {more && (
        <div className="sheet-backdrop" onClick={() => setMore(false)}>
          <div className="sheet more-sheet" role="dialog" aria-modal="true" aria-label="All categories" onClick={(e) => e.stopPropagation()} data-testid="more-sheet">
            <header className="design-head">
              <h2 className="serif-sm">All categories</h2>
              <button className="icon-btn" onClick={() => setMore(false)} aria-label="Close"><Line d="M7 7l10 10M17 7L7 17" size={18} /></button>
            </header>
            <div className="more-grid">{cats.map((c) => item(c, false, 'more'))}</div>
          </div>
        </div>
      )}
    </>
  );
}
