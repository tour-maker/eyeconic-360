import { useEffect, useRef, useState } from 'react';
import { Panel, describe } from './components/Panel';
import { Stage, layerSpecs } from './components/Stage';
import { loadCatalogue, loadRoom, loadRoomIndex, type RoomAssets } from './loader';
import { composite } from './render/compositor';
import { useStore } from './store';
import type { Catalogue } from './types';

export function App() {
  const catalogue = useStore((s) => s.catalogue);
  const rooms = useStore((s) => s.rooms);
  const roomId = useStore((s) => s.roomId);
  const init = useStore((s) => s.init);
  const [assets, setAssets] = useState<RoomAssets | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([loadCatalogue(), loadRoomIndex()])
      .then(([c, r]) => init(c, r))
      .catch((e) => setError(String(e.message ?? e)));
  }, [init]);

  useEffect(() => {
    if (!roomId) return;
    let live = true;
    const t0 = performance.now();
    loadRoom(roomId)
      .then((a) => {
        if (!live) return;
        setAssets(a);
        ((window as any).__agneya ??= {}).roomOpenMs = performance.now() - t0;
        // open the other rooms in the background so switching is instant
        useStore.getState().rooms.forEach((r) => r.id !== roomId && loadRoom(r.id).catch(() => {}));
      })
      .catch((e) => setError(String(e.message ?? e)));
    return () => { live = false; };
  }, [roomId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) useStore.getState().redoStep();
        else useStore.getState().undoStep();
      }
      if (e.key === 'Escape') useStore.getState().select(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (error) return <div className="fatal">Something went wrong while opening the studio: {error}</div>;
  const ready = catalogue && assets && assets.room.id === roomId;

  return (
    <div className="app">
      <TopBar rooms={rooms} />
      <main className="main">
        <div className="stage-wrap">
          {ready ? <Stage assets={assets} catalogue={catalogue} /> : <div className="loading">Opening room…</div>}
          <Toolbar />
        </div>
        {ready && <Panel assets={assets} catalogue={catalogue} />}
      </main>
      {ready && <TakeHome assets={assets} catalogue={catalogue} />}
      <Toast />
    </div>
  );
}

function TopBar({ rooms }: { rooms: { id: string; name: string }[] }) {
  const roomId = useStore((s) => s.roomId);
  const setRoom = useStore((s) => s.setRoom);
  const choices = useStore((s) => s.choices);
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-name">Agneya</span>
        <span className="brand-sub">Interior Studio</span>
      </div>
      <nav className="rooms" aria-label="Rooms">
        {rooms.map((r) => {
          const n = Object.keys(choices[r.id] ?? {}).length;
          return (
            <button key={r.id} className={r.id === roomId ? 'active' : ''} onClick={() => setRoom(r.id)} data-testid={`room-${r.id}`}>
              {r.name}
              {n > 0 && <span className="count">{n}</span>}
            </button>
          );
        })}
      </nav>
    </header>
  );
}

function Toolbar() {
  const s = useStore();
  const changed = Object.keys(s.choices[s.roomId] ?? {}).length > 0;
  return (
    <div className="toolbar">
      <button className={s.drawMode ? 'active' : ''} onClick={() => s.setDrawMode(!s.drawMode)} data-testid="tool-draw">
        <Icon d="M4 20l4-1 10-10-3-3L5 16l-1 4z" />Draw
      </button>
      <button className={s.compare ? 'active' : ''} onClick={() => s.setCompare(!s.compare)} disabled={!changed} data-testid="tool-compare">
        <Icon d="M12 3v18M4 6h5v12H4zM15 6h5v12h-5z" />Compare
      </button>
      <button onClick={s.undoStep} disabled={!s.undo.length} data-testid="tool-undo">
        <Icon d="M9 7L4 12l5 5M4 12h11a5 5 0 010 10h-2" />Undo
      </button>
      <button onClick={() => s.setTakeHome(true)} data-testid="tool-save">
        <Icon d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14" />Save
      </button>
      <button
        onClick={() => {
          if (Object.keys(s.choices).length && !window.confirm('Start fresh for a new visitor? This clears all choices.')) return;
          s.newVisitor();
          s.notify('Ready for the next visitor');
        }}
        data-testid="tool-new"
      >
        <Icon d="M12 5v14M5 12h14" />New visitor
      </button>
    </div>
  );
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function TakeHome({ assets, catalogue }: { assets: RoomAssets; catalogue: Catalogue }) {
  const open = useStore((s) => s.takeHome);
  const setOpen = useStore((s) => s.setTakeHome);
  const choices = useStore((s) => s.choices);
  const drawn = useStore((s) => s.drawn);
  const rooms = useStore((s) => s.rooms);
  const notify = useStore((s) => s.notify);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [W, H] = assets.room.size;

  useEffect(() => {
    if (!open || !canvasRef.current) return;
    composite(canvasRef.current.getContext('2d')!, assets, catalogue, layerSpecs(assets, choices[assets.room.id] ?? {}, drawn[assets.room.id] ?? []));
  }, [open, assets, catalogue, choices, drawn]);

  if (!open) return null;
  const saveImage = () => {
    canvasRef.current!.toBlob(
      (blob) => {
        if (!blob) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `agneya-${assets.room.id}-design.jpg`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        notify('Image saved');
      },
      'image/jpeg',
      0.92,
    );
  };
  const label = (roomId: string, objectId: string) =>
    assets.room.id === roomId
      ? assets.room.objects.find((o) => o.id === objectId)?.label ?? drawn[roomId]?.find((d) => d.id === objectId)?.label ?? objectId
      : objectId;
  return (
    <div className="sheet-backdrop" onClick={() => setOpen(false)}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} data-testid="takehome">
        <button className="close" onClick={() => setOpen(false)} aria-label="Close">×</button>
        <div className="eyebrow">Take your design home</div>
        <h2>{assets.room.name}</h2>
        <div className="before-after">
          <figure><img src={assets.photo.src} alt="Before" /><figcaption>Before</figcaption></figure>
          <figure><canvas ref={canvasRef} width={W} height={H} /><figcaption>After</figcaption></figure>
        </div>
        <div className="choice-list">
          {rooms.map((r) => {
            const list = Object.entries(choices[r.id] ?? {});
            if (!list.length) return null;
            return (
              <div key={r.id}>
                <div className="section-title">{r.name}</div>
                <ul>
                  {list.map(([oid, c]) => (
                    <li key={oid}><span>{label(r.id, oid)}</span><strong>{describe(c, catalogue)}</strong></li>
                  ))}
                </ul>
              </div>
            );
          })}
          {!Object.values(choices).some((c) => Object.keys(c).length) && <p className="muted">No changes yet. Tap a gold dot to start.</p>}
        </div>
        <div className="sheet-actions">
          <button className="primary" onClick={saveImage}>Save image</button>
          <button disabled title="Coming soon">PDF summary</button>
          <button disabled title="Needs internet">QR code</button>
        </div>
      </div>
    </div>
  );
}

function Toast() {
  const toast = useStore((s) => s.toast);
  return <div className={`toast${toast ? ' show' : ''}`} role="status">{toast}</div>;
}
