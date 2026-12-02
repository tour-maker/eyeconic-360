import { useEffect, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import { CategoryBar } from './components/CategoryBar';
import { CustomCard } from './components/CustomStart';
import { Panel } from './components/Panel';
import { Stage, layerSpecs } from './components/Stage';
import { describe, type StudioData } from './data';
import { decodeDesign, encodeDesign } from './link';
import { DATA, loadRoom, loadRoomIndex, loadRoomJson, loadStudioData, setCustomAssets, type RoomAssets } from './loader';
import { composite } from './render/compositor';
import { useStore } from './store';
import type { Choice } from './types';

export const BRAND = '360Eye';

export function App() {
  const data = useStore((s) => s.data);
  const rooms = useStore((s) => s.rooms);
  const roomId = useStore((s) => s.roomId);
  const init = useStore((s) => s.init);
  const theme = useStore((s) => s.theme);
  const screen = useStore((s) => s.screen);
  const selectedId = useStore((s) => s.selectedId);
  const [assets, setAssets] = useState<RoomAssets | null>(null);
  const [error, setError] = useState<string | null>(null);
  // the welcome screen needs only the room list, so it shows before the catalogue and dataset arrive
  const [index, setIndex] = useState<{ id: string; name: string }[] | null>(null);
  const [isHome] = useState(() => location.pathname === '/' && !location.search);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#121214' : '#F7F5F1');
  }, [theme]);

  useEffect(() => {
    const idx = loadRoomIndex();
    idx.then(setIndex).catch(() => {});
    Promise.all([loadStudioData(), idx])
      .then(async ([d, r]) => {
        const design = await decodeDesign(new URL(location.href), r, d);
        init(d, r, design.roomId, design.choices);
      })
      .catch((e) => setError(String(e.message ?? e)));
  }, [init]);

  useEffect(() => {
    if (!roomId) return;
    let live = true;
    const t0 = performance.now();
    // the welcome screen warms the first room in the background, so Start opens instantly
    const go = () =>
      loadRoom(roomId) // other rooms load only when the visitor opens them
        .then((a) => {
          if (!live) return;
          setAssets(a);
          ((window as any).__agneya ??= {}).roomOpenMs = performance.now() - t0;
        })
        .catch((e) => setError(String(e.message ?? e)));
    if (screen === 'room') go();
    else {
      const t = window.setTimeout(go, 1500);
      return () => { live = false; window.clearTimeout(t); };
    }
    return () => { live = false; };
  }, [roomId, screen]);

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

  if (error) return <div className="fatal">The studio could not open: {error}</div>;
  if (screen === 'welcome' && (data || isHome) && (rooms.length || index)) return <><Welcome rooms={rooms.length ? rooms : index!} /><Toast /></>;
  if (!data) return <div className="app-loading" aria-busy="true" />;
  const ready = assets && assets.room.id === roomId;

  return (
    <div className={`app${selectedId ? ' has-selection' : ''}`}>
      <TopBar rooms={rooms} />
      {ready && assets.room.id === 'custom' ? (
        <div className="categories custom-bar" data-testid="custom-bar">
          <span className="eyebrow">{assets.room.name}</span>
          <span className="meta">Draw around anything to change it. Your file stays on this device.</span>
        </div>
      ) : ready ? <CategoryBar room={assets.room} data={data} /> : <nav className="categories" />}
      <main className="main">
        <section className="stage-col">
          {ready ? <Stage assets={assets} data={data} /> : <div className="stage loading"><span>Opening room</span></div>}
          <Toolbar />
        </section>
        {ready ? <Panel assets={assets} data={data} /> : <aside className="panel" />}
      </main>
      {ready && <TakeHome assets={assets} data={data} />}
      <Toast />
    </div>
  );
}

function Logo({ size = 28 }: { size?: number }) {
  return <img src="/brand/360eye-logo.svg" alt="" width={Math.round(size * 0.69)} height={size} />;
}

function Welcome({ rooms }: { rooms: { id: string; name: string }[] }) {
  const start = useStore((s) => s.start);
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    Promise.all(rooms.map((r) => loadRoomJson(r.id).then((j) => [r.id, j.objects.length] as const))).then((x) => setCounts(Object.fromEntries(x)));
  }, [rooms]);
  return (
    <main className="welcome" data-testid="welcome">
      <header className="welcome-top">
        <Logo size={36} />
        <span className="brand-name">{BRAND}</span>
      </header>
      <section className="welcome-hero">
        <p className="eyebrow">Interior studio</p>
        <h1>Design your home</h1>
        <p className="lead">Tap anything in a real room and see it change: ready options, finishes and colours, in seconds.</p>
        <div className="welcome-actions">
          <button className="btn primary large" onClick={() => rooms[0] && start(rooms[0].id)} data-testid="start">Start</button>
        </div>
      </section>
      <section className="welcome-rooms" aria-label="Rooms">
        {rooms.map((r, i) => (
          <button key={r.id} className="room-card" onClick={() => start(r.id)} data-testid={`welcome-room-${r.id}`} style={{ animationDelay: `${i * 80}ms` }}>
            <img src={`${DATA}/rooms/${r.id}/thumb.webp`} alt="" width="800" height="600" loading={i ? 'lazy' : 'eager'} {...(i ? {} : { fetchpriority: 'high' })} />
            <span className="room-card-text">
              <span className="room-card-name">{r.name}</span>
              <span className="meta">{counts[r.id] ? `${counts[r.id]} objects to change` : ' '}</span>
            </span>
          </button>
        ))}
        <CustomCard />
      </section>
    </main>
  );
}

function TopBar({ rooms }: { rooms: { id: string; name: string }[] }) {
  const roomId = useStore((s) => s.roomId);
  const setRoom = useStore((s) => s.setRoom);
  const choices = useStore((s) => s.choices);
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);
  const setTakeHome = useStore((s) => s.setTakeHome);
  return (
    <header className="topbar">
      <button className="brand" onClick={() => useStore.setState({ screen: 'welcome', selectedId: null })} aria-label="360Eye Interior Studio, back to the welcome screen">
        <Logo size={30} />
        <span className="brand-name">{BRAND}</span>
      </button>
      <nav className="rooms" aria-label="Rooms">
        {rooms.map((r) => {
          const n = Object.keys(choices[r.id] ?? {}).length;
          return (
            <button key={r.id} className={r.id === roomId ? 'active' : ''} aria-current={r.id === roomId} onClick={() => setRoom(r.id)} data-testid={`room-${r.id}`}>
              {r.name}
              {n > 0 && <span className="count" aria-label={`${n} changes`}>{n}</span>}
            </button>
          );
        })}
      </nav>
      <div className="topbar-end">
        <button className="icon-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? 'Use light mode' : 'Use dark mode'} data-testid="theme">
          <Icon d={theme === 'dark' ? ICONS.sun : ICONS.moon} />
        </button>
        <button className="share-btn" onClick={() => setTakeHome(true)} data-testid="top-share">
          <Icon d={ICONS.share} /><span>Share</span>
        </button>
      </div>
    </header>
  );
}

const ICONS = {
  draw: 'M4 20l4-1L18.5 8.5a2.1 2.1 0 00-3-3L5 16l-1 4z',
  compare: 'M12 3v18M5 6h4v12H5zM15 6h4v12h-4z',
  undo: 'M9 7L4 12l5 5M4 12h10a6 6 0 010 12',
  save: 'M12 4v11m0 0l-4-4m4 4l4-4M5 20h14',
  new: 'M12 5v14M5 12h14',
  share: 'M12 15V3m0 0L8 7m4-4l4 4M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7',
  sun: 'M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6L4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 16a4 4 0 100-8 4 4 0 000 8z',
  moon: 'M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z',
};

export function Icon({ d, size = 20 }: { d: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Toolbar() {
  const s = useStore();
  const changed = Object.keys(s.choices[s.roomId] ?? {}).length > 0;
  return (
    <div className="toolbar" role="toolbar" aria-label="Tools">
      <button className={s.drawMode ? 'active' : ''} aria-pressed={s.drawMode} onClick={() => s.setDrawMode(!s.drawMode)} data-testid="tool-draw">
        <Icon d={ICONS.draw} /><span>Draw</span>
      </button>
      <button className={s.compare ? 'active' : ''} aria-pressed={s.compare} onClick={() => s.setCompare(!s.compare)} disabled={!changed} data-testid="tool-compare">
        <Icon d={ICONS.compare} /><span>Compare</span>
      </button>
      <button onClick={s.undoStep} disabled={!s.undo.length} data-testid="tool-undo">
        <Icon d={ICONS.undo} /><span>Undo</span>
      </button>
      <button onClick={() => s.setTakeHome(true)} data-testid="tool-save">
        <Icon d={ICONS.save} /><span>Take home</span>
      </button>
      <button
        onClick={() => {
          if (Object.keys(s.choices).length && !window.confirm('Start fresh for a new visitor? This clears all choices.')) return;
          s.newVisitor();
          setCustomAssets(null);
          s.notify('Ready for the next visitor');
        }}
        data-testid="tool-new"
      >
        <Icon d={ICONS.new} /><span>New visitor</span>
      </button>
    </div>
  );
}

function QrCode({ text }: { text: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return <div className="qr" role="img" aria-label="QR code of your design link" dangerouslySetInnerHTML={{ __html: qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }) }} />;
}

/** Swatch colour for a choice in the take-home list: the chosen colour, else the option's own finish. */
function swatchOf(c: Choice, data: StudioData) {
  if (c.colour) return data.colours.get(c.colour)?.hex;
  if (c.product) return data.colours.get(data.catalogue.products.find((p) => p.id === c.product)?.finish ?? '')?.hex;
  return undefined;
}

function TakeHome({ assets, data }: { assets: RoomAssets; data: StudioData }) {
  const open = useStore((s) => s.takeHome);
  const setOpen = useStore((s) => s.setTakeHome);
  const choices = useStore((s) => s.choices);
  const drawn = useStore((s) => s.drawn);
  const rooms = useStore((s) => s.rooms);
  const notify = useStore((s) => s.notify);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [link, setLink] = useState('');
  const [image, setImage] = useState<Blob | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [W, H] = assets.room.size;

  // render the image and the link as soon as the screen opens, so Share runs straight from the tap
  useEffect(() => {
    if (!open || !canvasRef.current) return;
    let live = true;
    setImage(null);
    const c = canvasRef.current;
    composite(c.getContext('2d')!, assets, data, layerSpecs(assets, choices[assets.room.id] ?? {}, drawn[assets.room.id] ?? [])).then(() =>
      c.toBlob((b) => live && setImage(b), 'image/jpeg', 0.9),
    );
    encodeDesign(assets.room.id, choices, data).then((p) => live && setLink(location.origin + p));
    Promise.all(Object.keys(choices).map((r) => loadRoomJson(r))).then((rs) => {
      if (live) setLabels(Object.fromEntries(rs.flatMap((r) => r.objects.map((o) => [`${r.id}/${o.id}`, o.label]))));
    });
    return () => { live = false; };
  }, [open, assets, data, choices, drawn]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  if (!open) return null;
  const fileName = `360eye-${assets.room.id}-design.jpg`;
  const message = `My ${BRAND} design: ${link}`;

  const saveImage = () => {
    if (!image) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(image);
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    notify('Image saved');
  };

  const share = async () => {
    const touch = matchMedia('(pointer: coarse)').matches;
    if (touch && navigator.share) {
      const file = image ? new File([image], fileName, { type: 'image/jpeg' }) : null;
      try {
        if (file && navigator.canShare?.({ files: [file] })) {
          await navigator.share({ files: [file], text: message, title: `My ${BRAND} Interior Studio design` });
        } else {
          await navigator.share({ text: message, title: `My ${BRAND} Interior Studio design` });
        }
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return; // visitor closed the share menu
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      notify('Link copied');
    } catch {
      notify('Could not copy. Long-press the link to copy it.');
    }
  };

  const label = (roomId: string, objectId: string) =>
    labels[`${roomId}/${objectId}`] ?? drawn[roomId]?.find((d) => d.id === objectId)?.label ?? objectId;
  const total = Object.values(choices).reduce((a, c) => a + Object.keys(c).length, 0);

  return (
    <div className="sheet-backdrop" onClick={() => setOpen(false)}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Take your design home" onClick={(e) => e.stopPropagation()} data-testid="takehome">
        <button className="icon-btn close" onClick={() => setOpen(false)} aria-label="Close">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
        </button>
        <header className="sheet-head">
          <p className="eyebrow">Your design · {total} {total === 1 ? 'change' : 'changes'}</p>
          <h2 className="display">{assets.room.name}</h2>
        </header>
        <div className="before-after">
          <figure><img src={assets.photo.src} alt="Before" /><figcaption className="eyebrow">Before</figcaption></figure>
          <figure><canvas ref={canvasRef} width={W} height={H} /><figcaption className="eyebrow">After</figcaption></figure>
        </div>
        <div className="sheet-grid">
          <div className="choice-list">
            {rooms.map((r) => {
              const list = Object.entries(choices[r.id] ?? {});
              if (!list.length) return null;
              return (
                <section key={r.id}>
                  <h3 className="serif-sm">{r.name}</h3>
                  <ul>
                    {list.map(([oid, c]) => {
                      const hex = swatchOf(c, data);
                      return (
                        <li key={oid}>
                          <span className="sw" style={hex ? { background: hex } : undefined} aria-hidden="true" />
                          <span className="what">{label(r.id, oid)}</span>
                          <span className="value">{describe(c, data, data.typeOf(r.id, oid)?.id)}</span>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
            {!total && <p className="meta">No changes yet. Tap a pin on the photo to start.</p>}
          </div>
          <aside className="share-col">
            <div className="qr-card">
              {link && <QrCode text={link} />}
              <p className="meta">Scan to open this design on your phone</p>
            </div>
            <div className="sheet-actions">
              <button className="btn primary" onClick={share} disabled={!link} data-testid="share">Share on WhatsApp</button>
              <button className="btn" onClick={saveImage} disabled={!image} data-testid="save-image">Save image</button>
              <button className="btn" onClick={copyLink} disabled={!link}>Copy link</button>
            </div>
          </aside>
        </div>
        {assets.room.id === 'custom' && <p className="meta link-text">Your photo stays on this device: it is in the saved image, and the link opens the studio.</p>}
        <p className="meta link-text" data-testid="design-link">{link}</p>
      </div>
    </div>
  );
}

function Toast() {
  const toast = useStore((s) => s.toast);
  return <div className={`toast${toast ? ' show' : ''}`} role="status" aria-live="polite">{toast}</div>;
}
