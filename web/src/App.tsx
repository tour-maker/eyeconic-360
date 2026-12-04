import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import { swatchOf } from './swatchOf';
import { BackButton, Dots, Flow } from './components/Flow';
import { keepLead, saveLead, sendPending, summarise } from './lead';
import { layerSpecs } from './layers';
// the room screen's code loads when a room opens (the first screens stay light); the offline cache keeps it too
const studio = () => import('./components/Studio');
const Island = lazy(() => studio().then((m) => ({ default: m.Island })));
const PromptBox = lazy(() => studio().then((m) => ({ default: m.PromptBox })));
const DesignStrip = lazy(() => studio().then((m) => ({ default: m.DesignStrip })));
const DesignSheet = lazy(() => studio().then((m) => ({ default: m.DesignSheet })));
const Dock = lazy(() => studio().then((m) => ({ default: m.Dock })));
const Stage = lazy(() => import('./components/Stage').then((m) => ({ default: m.Stage })));
const Panel = lazy(() => import('./components/Panel').then((m) => ({ default: m.Panel })));
/** Fetch the room screen's code early (on the details screen), so opening a room never waits for it. */
export const warmRoomCode = () => { void studio(); void import('./components/Stage'); void import('./components/Panel'); };
import { describe, type StudioData } from './data';
import { decodeDesign, encodeDesign } from './link';
import { loadRoom, loadRoomIndex, loadRoomJson, loadStudioData, setCustomAssets, type RoomAssets } from './loader';
import { onRetry } from './net';
import { composite } from './render/compositor';
import { useStore } from './store';

export const BRAND = '360Eye';

export function App() {
  const data = useStore((s) => s.data);
  const rooms = useStore((s) => s.rooms);
  const roomId = useStore((s) => s.roomId);
  const init = useStore((s) => s.init);
  const theme = useStore((s) => s.theme);
  const screen = useStore((s) => s.screen);
  const selectedId = useStore((s) => s.selectedId);
  const chooser = useStore((s) => s.chooser);
  const snap = useStore((s) => s.snap);
  const go = useStore((s) => s.go);
  const lead = useStore((s) => s.lead);
  const panelOpen = !!(selectedId || chooser);
  const [assets, setAssets] = useState<RoomAssets | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0); // bumped by Try again
  const [retry, setRetry] = useState(0);
  useEffect(() => onRetry(setRetry), []);
  // the welcome screen needs only the room list, so it shows before the catalogue and dataset arrive
  const [index, setIndex] = useState<{ id: string; name: string }[] | null>(null);
  const [isHome] = useState(() => location.pathname === '/' && !location.search);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#121214' : '#F7F5F1');
  }, [theme]);

  useEffect(() => {
    if (useStore.getState().data) return;
    const idx = loadRoomIndex();
    idx.then(setIndex).catch(() => {});
    Promise.all([loadStudioData(), idx])
      .then(async ([d, r]) => {
        const design = await decodeDesign(new URL(location.href), r, d);
        init(d, r, design.roomId, design.choices);
      })
      .catch((e) => setError(String(e.message ?? e)));
  }, [init, tries]);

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
        .catch((e) => live && useStore.getState().screen === 'room' && setError(String(e.message ?? e)));
    if (screen === 'room') go();
    else {
      const t = window.setTimeout(go, 1500);
      return () => { live = false; window.clearTimeout(t); };
    }
    return () => { live = false; };
  }, [roomId, screen, tries]);

  // the lead follows the design: saved a moment after each change
  const choices = useStore((s) => s.choices);
  const requests = useStore((s) => s.requests);
  useEffect(() => { void sendPending(); }, []);
  useEffect(() => { if (screen !== 'details') warmRoomCode(); }, [screen]);
  useEffect(() => {
    const t = window.setTimeout(() => void updateLead(), 1500);
    return () => window.clearTimeout(t);
  }, [choices, requests]);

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

  if (error) return (
    <div className="fatal" role="alert" data-testid="load-failed">
      <div className="load-box">
        <h2>Almost there</h2>
        <p>{error} Your choices are safe.</p>
        <button className="btn primary" onClick={() => { setError(null); setTries((n) => n + 1); }} data-testid="try-again">Try again</button>
        {data && <button className="btn" onClick={() => { setError(null); useStore.getState().go(useStore.getState().lead ? 'rooms' : 'details'); }} data-testid="load-back">Back</button>}
      </div>
    </div>
  );
  if (screen !== 'room' && (data || isHome) && (rooms.length || index)) return <><Flow rooms={rooms.length ? rooms : index!} /><Toast /></>;
  if (!data) return <div className="app-loading" aria-busy="true"><Loading retry={retry} /></div>;
  const ready = assets && assets.room.id === roomId;
  const custom = roomId === 'custom';

  const ambient = ready ? (assets.room.id === 'custom' ? assets.photo.src : `/studio/rooms/${assets.room.id}/thumb.webp`) : '';
  return (
    <div className={`studio${panelOpen ? ' panel-open' : ''}${custom ? ' is-custom' : ''}`} data-snap={snap} data-testid="studio">
      {ambient && <div className="ambient" style={{ backgroundImage: `url("${ambient}")` }} aria-hidden="true" />}
      <div className="fab-back glass"><BackButton onClick={() => go(lead ? (roomId === 'custom' ? 'how' : 'rooms') : 'details')} /></div>
      <Suspense fallback={null}><Island assets={ready ? assets : null} data={data} rooms={rooms} /></Suspense>
      <section className="stage-col">
        <Suspense fallback={<div className="stage loading"><Loading retry={retry} /></div>}>
          {ready ? <Stage assets={assets} data={data} /> : <div className="stage loading"><Loading retry={retry} /></div>}
        </Suspense>
      </section>
      <aside className="side" data-testid="side">
        <Suspense fallback={null}>
          {ready && <DesignStrip assets={assets} data={data} />}
          <PromptBox />
          {ready && <Dock assets={assets} data={data} />}
        </Suspense>
        {ready && custom && <p className="meta custom-note" data-testid="custom-bar">Draw around anything to change it. Your file stays on this device.</p>}
      </aside>
      {ready && <Suspense fallback={null}><Panel assets={assets} data={data} /></Suspense>}
      {ready && <Suspense fallback={null}><DesignSheet assets={assets} data={data} /></Suspense>}
      {ready && <TakeHome assets={assets} data={data} />}
      <Toast />
    </div>
  );
}

/** "Loading…", with a kind word when the connection is slow and a file is being tried again. */
function Loading({ retry }: { retry: number }) {
  return (
    <div className="load-box" role="status" data-testid="loading" data-retry={retry}>
      <span className="load-dots" aria-hidden="true"><i /><i /><i /></span>
      <span>Loading…</span>
      {retry > 0 && <span className="meta">The connection is a little slow. Trying again ({retry} of 3).</span>}
    </div>
  );
}

/** Save the visitor's room and choices with their details (only when something changed). */
async function updateLead() {
  const { lead, choices, rooms, data } = useStore.getState();
  if (!lead || !data) return;
  const sum = await summarise(choices, rooms, data);
  if (sum.room === lead.room && sum.choices.join('|') === lead.choices.join('|')) return;
  const next = { ...lead, ...sum, updatedAt: new Date().toISOString() };
  keepLead(next);
  if (useStore.getState().lead?.id === lead.id) {
    useStore.setState({ lead: next });
    saveLead(next);
  }
}

export function Icon({ d, size = 20 }: { d: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** New visitor (from the island menu): clears everything after a confirm. */
async function newVisitor() {
  const s = useStore.getState();
  if (Object.keys(s.choices).length && !window.confirm('Start fresh for a new visitor? This clears all choices.')) return;
  await updateLead();
  s.newVisitor();
  setCustomAssets(null);
  // a newer version arrived while the last visitor was here: start the next one on it
  if ((window as unknown as { __eyeUpdate?: boolean }).__eyeUpdate) return location.replace('/');
  s.notify('Ready for the next visitor');
}
window.addEventListener('eye:new-visitor', () => void newVisitor());

function QrCode({ text }: { text: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return <div className="qr" role="img" aria-label="QR code of your design link" dangerouslySetInnerHTML={{ __html: qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }) }} />;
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
        <div className="sheet-flow"><BackButton onClick={() => setOpen(false)} /><Dots step={5} /></div>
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
