// The room screen around the photo: the island pill (room, changes, menu), the prompt box, "Your selection" and the
// category dock. One structure for every screen; CSS decides portrait, landscape and desktop, so rotating keeps
// everything where it was.
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { describe, type StudioData } from '../data';
import type { RoomAssets } from '../loader';
import { useStore } from '../store';
import { LineIcon } from './CategoryBar';
import { Dots } from './Flow';
import type { Choice } from '../types';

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

export function swatchOf(c: Choice, data: StudioData) {
  if (c.colour) return data.colours.get(c.colour)?.hex;
  if (c.product) return data.colours.get(data.catalogue.products.find((p) => p.id === c.product)?.finish ?? '')?.hex;
  return undefined;
}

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
    const c = choices[last.roomId]?.[last.objectId];
    const who = nameOf(data, assets, last.objectId, drawn?.find((d) => d.id === last.objectId)?.label);
    setMsg(`${who} → ${c ? describe(c, data, data.typeOf(last.roomId, last.objectId)?.id) : 'Original'}`);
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
        <span className="isl-msg" ref={said} role="status" aria-live="polite" data-testid="island-msg"><CheckIcon /><span>{msg ?? ''}</span></span>
      </button>
      {open && <IslandMenu rooms={rooms} close={() => setOpen(false)} />}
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

/** "Your selection": every change as a chip. Tap to edit, x to remove. */
export function Selection({ assets, data }: { assets: RoomAssets; data: StudioData }) {
  const roomId = assets.room.id;
  const choices = useStore((s) => s.choices[roomId]);
  const drawn = useStore((s) => s.drawn[roomId]);
  const requests = useStore((s) => s.requests[roomId]);
  const select = useStore((s) => s.select);
  const setChoice = useStore((s) => s.setChoice);
  const removeRequest = useStore((s) => s.removeRequest);
  const setTakeHome = useStore((s) => s.setTakeHome);
  const list = Object.entries(choices ?? {});
  const n = list.length + (requests?.length ?? 0);
  const x = <Line d="M7 7l10 10M17 7L7 17" size={16} />;
  return (
    <section className="selection" data-testid="selection">
      <header>
        <h3 className="eyebrow">Your selection{n ? ` · ${n}` : ''}</h3>
        <button className="pill primary" onClick={() => setTakeHome(true)} data-testid="tool-save">Take home</button>
      </header>
      {n === 0 ? (
        <p className="meta" data-testid="side-hint">{roomId === 'custom' ? 'Draw around anything to change it.' : 'Tap a pin on the photo, or a category below.'}</p>
      ) : (
        <div className="sel-chips">
          {list.map(([oid, c]) => {
            const label = nameOf(data, assets, oid, drawn?.find((d) => d.id === oid)?.label);
            const hex = swatchOf(c, data);
            return (
              <span className="sel-chip" key={oid}>
                <button className="sel-main" onClick={() => select(oid)} data-testid={`sel-${oid}`}>
                  <i style={hex ? { background: hex } : undefined} aria-hidden="true" />
                  <b>{label}</b><span>{describe(c, data, data.typeOf(roomId, oid)?.id)}</span>
                </button>
                <button className="sel-x" onClick={() => setChoice(oid, undefined, `${oid}:remove`)} aria-label={`Remove ${label}`} data-testid={`sel-x-${oid}`}>{x}</button>
              </span>
            );
          })}
          {(requests ?? []).map((r, i) => (
            <span className="sel-chip request" key={`r${i}`}>
              <span className="sel-main"><Line d={PENCIL} size={14} /><b>Request</b><span>{r}</span></span>
              <button className="sel-x" onClick={() => removeRequest(i)} aria-label="Remove request" data-testid={`req-x-${i}`}>{x}</button>
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

/** Glass dock of this room's categories; the open one has a red dot. */
export function Dock({ assets, data }: { assets: RoomAssets; data: StudioData }) {
  const room = assets.room;
  const category = useStore((s) => s.category);
  const selectedId = useStore((s) => s.selectedId);
  const notify = useStore((s) => s.notify);
  const objects = data.objectsOf(room);
  const kind = data.kindOf(room.id);
  const cats = data.dataset.categories.filter((c) => !kind || kind.categories.includes(c.id));
  const activeCat = category ?? (selectedId ? data.categoryOf(room.id, selectedId)?.id : null);
  if (room.id === 'custom') return null;
  return (
    <nav className="dock glass" aria-label="Categories" data-testid="dock">
      {cats.map((c) => {
        const mine = objects.filter((o) => data.categoryOf(room.id, o.id)?.id === c.id);
        return (
          <button key={c.id} className={`dock-item${activeCat === c.id ? ' active' : ''}${mine.length ? '' : ' empty'}`} aria-pressed={activeCat === c.id} data-testid={`cat-${c.id}`}
            title={mine.length ? `${c.name}: ${mine.length} in this room` : `${c.name}: none in this room`}
            onClick={() => {
              if (!mine.length) return notify(`No ${c.name.toLowerCase()} to change in this room yet`);
              if (mine.length === 1) useStore.setState({ category: c.id, chooser: null, selectedId: mine[0].id, drawMode: false, snap: 'half' });
              else useStore.getState().setChooser(c.id);
            }}>
            <LineIcon name={c.icon} size={22} />
            <span>{c.name}</span>
          </button>
        );
      })}
    </nav>
  );
}
