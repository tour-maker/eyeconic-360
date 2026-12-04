// The room photo: composite canvas with a 300 ms crossfade, pins (style C), selection outline, compare slider, draw tool, zoom/pan.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RoomAssets } from '../loader';
import type { RoomObject } from '../types';
import { layerSpecs, maskForDrawn } from '../layers';
export { layerSpecs, maskForDrawn };
import { composite, pixelAudit } from '../render/compositor';
import { describe, type StudioData } from '../data';
import { LineIcon } from './CategoryBar';
import { useStore, type Stroke } from '../store';

interface Props { assets: RoomAssets; data: StudioData }

export function Stage({ assets, data }: Props) {
  const { room } = assets;
  const [W, H] = room.size;
  const wrapRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const choices = useStore((s) => s.choices[room.id]);
  const drawnAll = useStore((s) => s.drawn[room.id]);
  const drawn = useMemo(() => drawnAll ?? [], [drawnAll]);
  const selectedId = useStore((s) => s.selectedId);
  const compare = useStore((s) => s.compare);
  const drawMode = useStore((s) => s.drawMode);
  const select = useStore((s) => s.select);
  const addDrawn = useStore((s) => s.addDrawn);
  const drawTool = useStore((s) => s.drawTool);
  const setDrawTool = useStore((s) => s.setDrawTool);
  const setDrawMode = useStore((s) => s.setDrawMode);
  const setCompare = useStore((s) => s.setCompare);
  const undoStep = useStore((s) => s.undoStep);
  const canUndo = useStore((s) => s.undo.length > 0);
  const changed = Object.keys(choices ?? {}).length > 0;
  const [peek, setPeek] = useState(false);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [cur, setCur] = useState<Stroke | null>(null);
  const [brush, setBrush] = useState(36); // brush diameter on screen, px
  const [fit, setFit] = useState({ scale: 0, x: 0, y: 0, w: 0, h: 0 });
  const [sliding, setSliding] = useState(false);
  const [view, setView] = useState({ zoom: 1, px: 0, py: 0 });
  const [slider, setSlider] = useState(0.5);
  const [points, setPoints] = useState<[number, number][]>([]);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const fadeRef = useRef<HTMLCanvasElement>(null);
  const drawnFor = useRef<RoomAssets | null>(null);

  // fit the photo inside the stage. Phones held upright: the photo fills the stage's height (at least 64 % of its
  // width shows) and can be swiped sideways; everywhere else the whole photo shows.
  useLayoutEffect(() => {
    const el = wrapRef.current!;
    const update = () => {
      const r = el.getBoundingClientRect();
      const contain = Math.min(r.width / W, r.height / H);
      const fill = matchMedia('(max-width: 760px) and (orientation: portrait)').matches;
      const scale = fill ? Math.max(contain, Math.min(r.height / H, r.width / (W * 0.64))) : contain;
      const w = Math.round(Math.min(W * scale, r.width)), h = Math.round(Math.min(H * scale, r.height));
      setFit({ scale, x: Math.round((r.width - w) / 2), y: Math.round((r.height - h) / 2), w, h });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [W, H]);
  /** the whole photo at zoom 1, centred (a filled photo shows its middle) */
  const home = () => ({ zoom: 1, px: Math.min(0, (fit.w - W * fit.scale) / 2), py: Math.min(0, (fit.h - H * fit.scale) / 2) });
  // a new size keeps the zoom and keeps the photo inside the frame
  useEffect(() => { if (fit.scale) setView((v) => (v.zoom > 1 ? { ...v, ...clampPan(v.px, v.py, v.zoom) } : home())); }, [fit]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setView(home());
    setPoints([]);
    setStrokes([]);
  }, [assets]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (!drawMode) { setPoints([]); setStrokes([]); setCur(null); } }, [drawMode]);

  // redraw whenever choices change: only changed layers are rebuilt (layer cache), the rest are reused
  useEffect(() => {
    const ctx = canvasRef.current!.getContext('2d', { willReadFrequently: true })!;
    const specs = layerSpecs(assets, choices ?? {}, drawn);
    const t0 = performance.now();
    let cancelled = false;
    // crossfade: keep the previous frame on top and fade it out once the new one is drawn (300 ms)
    const fade = fadeRef.current;
    const crossfade = drawnFor.current === assets && !!fade && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (crossfade && fade) {
      fade.getContext('2d')!.drawImage(canvasRef.current!, 0, 0);
      fade.style.transition = 'none';
      fade.style.opacity = '1';
    }
    composite(ctx, assets, data, specs).then(() => {
      if (cancelled) return;
      drawnFor.current = assets;
      if (crossfade && fade) {
        void fade.offsetWidth;
        fade.style.transition = 'opacity 300ms ease-out';
        fade.style.opacity = '0';
      }
      const dbg = ((window as any).__agneya ??= {});
      dbg.lastRenderMs = performance.now() - t0;
      dbg.audit = () => pixelAudit(ctx.getImageData(0, 0, W, H), assets, specs.map((s) => s.mask));
    });
    return () => { cancelled = true; };
  }, [assets, data, choices, drawn, W, H]);

  const fw = fit.w, fh = fit.h;
  const scale = fit.scale * view.zoom;
  const canPan = W * scale > fw + 1 || H * scale > fh + 1;
  const toPhoto = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = frameRef.current!.getBoundingClientRect();
    return [(e.clientX - r.left - view.px) / scale, (e.clientY - r.top - view.py) / scale];
  };

  const objectAt = (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const hits = room.objects
      .filter((o) => {
        const m = assets.masks.get(o.id)!;
        const lx = xi - m.x, ly = yi - m.y;
        return lx >= 0 && ly >= 0 && lx < m.w && ly < m.h && m.bits[ly * m.w + lx];
      })
      .sort((a, b) => b.layer - a.layer);
    return hits[0]?.id ?? null;
  };

  // pointer: tap selects the object under the finger, drag pans when zoomed, two fingers pinch-zoom, double tap resets
  const drag = useRef<{ x: number; y: number; px: number; py: number; moved: boolean; id: number } | null>(null);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; cx: number; cy: number; zoom: number; px: number; py: number } | null>(null);
  const lastTap = useRef({ t: 0, x: 0, y: 0 });
  const clampPan = (px: number, py: number, zoom: number) => ({
    px: Math.min(0, Math.max(fw - W * fit.scale * zoom, px)),
    py: Math.min(0, Math.max(fh - H * fit.scale * zoom, py)),
  });
  // choosing something the frame cuts off (a filled or zoomed photo) slides the photo to it
  useEffect(() => {
    const o = selectedId && room.objects.find((x) => x.id === selectedId);
    if (!o || !fit.scale) return;
    setView((v) => {
      const s = fit.scale * v.zoom;
      const [bx, by, bw, bh] = o.bbox;
      const x = (bx + bw / 2) * s + v.px, y = (by + bh / 2) * s + v.py;
      if (x > fw * 0.2 && x < fw * 0.8 && y > fh * 0.2 && y < fh * 0.8) return v;
      return { ...v, ...clampPan(fw / 2 - (bx + bw / 2) * s, fh / 2 - (by + bh / 2) * s, v.zoom) };
    });
  }, [selectedId, fit]); // eslint-disable-line react-hooks/exhaustive-deps
  const zoomAt = (zoom: number, cx: number, cy: number, from = view) => {
    const z = Math.min(4, Math.max(1, zoom));
    const k = z / from.zoom;
    setView({ zoom: z, ...clampPan(cx - (cx - from.px) * k, cy - (cy - from.py) * k, z) });
  };
  const local = (e: { clientX: number; clientY: number }) => { const r = frameRef.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const onPointerDown = (e: React.PointerEvent) => {
    if (compare) return;
    fingers.current.set(e.pointerId, local(e));
    if (fingers.current.size === 2 && !cur) {
      const [a, b] = [...fingers.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, zoom: view.zoom, px: view.px, py: view.py };
      drag.current = null;
      return;
    }
    if (drawMode && drawTool === 'brush') {
      const [x, y] = toPhoto(e);
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      setCur({ r: brush / 2 / scale, points: [[Math.round(x), Math.round(y)]] });
      return;
    }
    drag.current = { x: e.clientX, y: e.clientY, px: view.px, py: view.py, moved: false, id: e.pointerId };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, local(e));
    const pz = pinch.current;
    if (pz && fingers.current.size >= 2) {
      const [a, b] = [...fingers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      const z = Math.min(4, Math.max(1, pz.zoom * (d / pz.d)));
      const k = z / pz.zoom;
      setView({ zoom: z, ...clampPan(cx - (pz.cx - pz.px) * k, cy - (pz.cy - pz.py) * k, z) });
      return;
    }
    if (cur) {
      const [x, y] = toPhoto(e);
      const [lx, ly] = cur.points[cur.points.length - 1];
      if (Math.hypot(x - lx, y - ly) * scale >= 3) setCur({ ...cur, points: [...cur.points, [Math.round(x), Math.round(y)]] });
      return;
    }
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) > 8) d.moved = true;
    if (d.moved && canPan) setView((v) => ({ ...v, ...clampPan(d.px + dx, d.py + dy, v.zoom) }));
  };
  const canFinish = drawTool === 'brush' ? strokes.length > 0 : points.length >= 3;
  const finishPolygon = () => {
    if (!canFinish) return;
    const n = drawn.length + 1;
    if (drawTool === 'brush') addDrawn({ id: `area-${n}`, label: `Drawn area ${n}`, strokes });
    else addDrawn({ id: `area-${n}`, label: `Drawn area ${n}`, polygon: points.map(([x, y]) => [Math.round(x), Math.round(y)]) });
    setPoints([]);
    setStrokes([]);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    fingers.current.delete(e.pointerId);
    if (pinch.current) {
      if (fingers.current.size < 2) pinch.current = null;
      drag.current = null;
      return;
    }
    if (cur) {
      setStrokes((st) => [...st, cur]);
      setCur(null);
      return;
    }
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    const [x, y] = toPhoto(e);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    // double tap: zoomed in -> back to the whole photo; otherwise zoom in there
    const t = performance.now(), here = local(e);
    if (!drawMode && t - lastTap.current.t < 320 && Math.hypot(here.x - lastTap.current.x, here.y - lastTap.current.y) < 30) {
      lastTap.current.t = 0;
      if (view.zoom > 1) setView(home()); else zoomAt(2.5, here.x, here.y);
      return;
    }
    lastTap.current = { t, x: here.x, y: here.y };
    if (drawMode) {
      if (points.length >= 3) {
        const [fx, fy] = points[0];
        if (Math.hypot(fx - x, fy - y) * scale < 22) return finishPolygon();
      }
      setPoints((p) => [...p, [x, y]]);
      return;
    }
    select(objectAt(x, y));
  };
  const onWheel = (e: React.WheelEvent) => {
    const { x, y } = local(e);
    zoomAt(view.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), x, y);
  };
  const onCancel = (e: React.PointerEvent) => { fingers.current.delete(e.pointerId); if (fingers.current.size < 2) pinch.current = null; drag.current = null; };
  // before / after: a tap switches the slider on or off; holding shows the original until you let go;
  // holding and sliding moves the line under the finger, and letting go shows the new design again
  const hold = useRef<{ timer: number; x: number; y: number; slide: boolean } | null>(null);
  const skipClick = useRef(false);
  // the line is in frame pixels; the original photo is cut at the same place in photo pixels
  const cut = Math.min(1, Math.max(0, (slider * fw - view.px) / (W * scale)));
  const showCompare = compare || sliding;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  const selMask = selectedId
    ? assets.masks.get(selectedId) ?? (() => { const d = drawn.find((a) => a.id === selectedId); return d ? maskForDrawn(assets, d) : null; })()
    : null;

  return (
    <div ref={wrapRef} className={`stage${drawMode ? ' drawing' : ''}`} data-testid="stage">
      <div
        ref={frameRef}
        className="frame"
        style={{ left: fit.x, top: fit.y, width: fw, height: fh, visibility: fit.scale ? 'visible' : 'hidden' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onCancel}
        onWheel={onWheel}
        // keyboard focus on a pin at the edge must never scroll the photo inside its frame
        onScroll={(e) => { e.currentTarget.scrollLeft = 0; e.currentTarget.scrollTop = 0; }}
      >
        <div className="world" style={{ width: W, height: H, transform: `translate(${view.px}px, ${view.py}px) scale(${scale})` }}>
          <canvas ref={canvasRef} width={W} height={H} className="photo" data-testid="composite" aria-label={`${room.name} photo`} />
          <canvas ref={fadeRef} width={W} height={H} className="photo fade-old" aria-hidden="true" />
          {(showCompare || peek) && (
            <img src={assets.photo.src} className="photo before" alt="Original photo" style={{ clipPath: peek ? 'none' : `inset(0 ${(1 - cut) * 100}% 0 0)` }} draggable={false} data-testid={peek ? 'peek' : undefined} />
          )}
          {selMask && !showCompare && (
            <canvas
              className="outline"
              style={{ left: selMask.x - 6, top: selMask.y - 6 }}
              ref={(c) => {
                if (!c) return;
                c.width = selMask.outline.width;
                c.height = selMask.outline.height;
                c.getContext('2d')!.drawImage(selMask.outline, 0, 0);
              }}
            />
          )}
          {drawMode && drawTool === 'brush' && (strokes.length > 0 || cur) && (
            <svg className="draw-svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`} data-testid="brush-preview">
              <g className="brush-strokes">
                {[...strokes, ...(cur ? [cur] : [])].map((st, i) => (
                  <polyline key={i} points={st.points.map((p) => p.join(',')).join(' ')} style={{ strokeWidth: st.r * 2 }} />
                ))}
              </g>
            </svg>
          )}
          {drawMode && drawTool === 'outline' && points.length > 0 && (
            <svg className="draw-svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
              <polygon points={points.map((p) => p.join(',')).join(' ')} style={{ strokeWidth: 2 / scale }} />
              {points.map(([x, y], i) => (
                <circle key={i} cx={x} cy={y} r={(i === 0 ? 8 : 5) / scale} className={i === 0 ? 'first' : ''} style={{ strokeWidth: 2 / scale }} />
              ))}
            </svg>
          )}
        </div>
        {!showCompare && !drawMode && (
          <Pins
            assets={assets}
            data={data}
            scale={scale}
            px={view.px}
            py={view.py}
            fw={fw}
            fh={fh}
            hoverId={hoverId}
            setHoverId={setHoverId}
          />
        )}
        {showCompare && (
          <div className={`compare-ui${sliding ? ' sliding' : ''}`} data-testid="compare-ui">
            <div className="compare-line" style={{ left: `${slider * 100}%` }}><span className="compare-knob" /></div>
            <span className="compare-label left">Before</span>
            <span className="compare-label right">After</span>
            <input
              type="range" min={0} max={1} step={0.001} value={slider}
              onChange={(e) => setSlider(Number(e.target.value))}
              className="compare-range" aria-label="Before and after"
            />
          </div>
        )}
        {!drawMode && (
          <div className="photo-tools" onPointerDown={stop} onPointerUp={stop} onPointerMove={stop} onWheel={stop}>
            <button className={`tool glass${compare ? ' active' : ''}${peek || sliding ? ' holding' : ''}`} disabled={!changed} aria-pressed={compare} data-testid="tool-compare"
              aria-label="Before and after. Hold to see the original, or hold and slide across the photo"
              onPointerDown={(e) => {
                e.stopPropagation();
                if (!changed) return;
                skipClick.current = false;
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                hold.current = { timer: window.setTimeout(() => setPeek(true), 280), x: e.clientX, y: e.clientY, slide: false };
              }}
              onPointerMove={(e) => {
                const h = hold.current;
                if (!h) return;
                if (!h.slide && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 10) { h.slide = true; window.clearTimeout(h.timer); setPeek(false); setSliding(true); }
                if (h.slide) { const r = frameRef.current!.getBoundingClientRect(); setSlider(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))); }
              }}
              onPointerUp={(e) => {
                e.stopPropagation();
                const h = hold.current;
                hold.current = null;
                if (!h) return;
                window.clearTimeout(h.timer);
                if (h.slide) { setSliding(false); skipClick.current = true; }
                else if (peek) { setPeek(false); skipClick.current = true; }
              }}
              onPointerCancel={() => { if (hold.current) window.clearTimeout(hold.current.timer); hold.current = null; setPeek(false); setSliding(false); }}
              onPointerLeave={() => { const h = hold.current; if (h && !h.slide) { window.clearTimeout(h.timer); hold.current = null; setPeek(false); } }}
              onClick={(e) => { if (skipClick.current && e.detail !== 0) { skipClick.current = false; return; } setCompare(!compare); }}
              onContextMenu={(e) => e.preventDefault()}>
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3v18M5 6h4v12H5zM15 6h4v12h-4z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <button className="tool glass" onClick={undoStep} disabled={!canUndo} aria-label="Undo" data-testid="tool-undo">
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9 7L4 12l5 5M4 12h10a6 6 0 010 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <button className="tool glass" onClick={() => setDrawMode(true)} aria-label="Draw around something" data-testid="tool-draw">
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 20l4-1L18.5 8.5a2.1 2.1 0 00-3-3L5 16l-1 4z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            {view.zoom > 1 && (
              <button className="tool glass" onClick={() => setView(home())} aria-label="Whole photo" data-testid="reset-zoom">
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
            )}
          </div>
        )}
        {peek && <span className="peek-label glass" aria-hidden="true">Original</span>}
      </div>
      {drawMode && (
        <div className="draw-help" data-testid="draw-help">
          <div className="seg" role="group" aria-label="Drawing tool">
            <button className={drawTool === 'outline' ? 'active' : ''} aria-pressed={drawTool === 'outline'} onClick={() => setDrawTool('outline')} data-testid="tool-outline">Outline</button>
            <button className={drawTool === 'brush' ? 'active' : ''} aria-pressed={drawTool === 'brush'} onClick={() => setDrawTool('brush')} data-testid="tool-brush">Brush</button>
          </div>
          {drawTool === 'brush' ? (
            <label className="brush-size">
              <span className="sr-only">Brush size</span>
              <input type="range" min={12} max={96} step={2} value={brush} onChange={(e) => setBrush(Number(e.target.value))} aria-label="Brush size" />
            </label>
          ) : (
            <span className="draw-tip">{points.length < 3 ? 'Tap around the edge' : 'Tap the first point, or Done'}</span>
          )}
          <button className="pill" onClick={() => (drawTool === 'brush' ? setStrokes((st) => st.slice(0, -1)) : setPoints((p) => p.slice(0, -1)))} disabled={drawTool === 'brush' ? !strokes.length : !points.length}>Back</button>
          <button className="pill primary" onClick={finishPolygon} disabled={!canFinish} data-testid="draw-done">Done</button>
          <button className="icon-btn draw-close" onClick={() => setDrawMode(false)} aria-label="Stop drawing" data-testid="draw-cancel">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
          </button>
        </div>
      )}
      {!drawMode && !compare && room.id === 'custom' && !drawn.length && (
        <div className="draw-hint" data-testid="draw-hint">
          <span>Draw around anything to change it</span>
          <button className="pill primary" onClick={() => setDrawMode(true)} data-testid="start-drawing">Start drawing</button>
        </div>
      )}
    </div>
  );
}

// ---------- Pins (style C): small red pin; a hairline rises and a label card fades in ----------
const CARD_W = 208, CARD_H = 56, LINE = 44, EDGE = 8;
type Rect = { x: number; y: number; w: number; h: number };
const hits = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Where a label goes: up by default, down near the top edge or to avoid another open label; shifted sideways at the edges. */
function placeLabel(x: number, y: number, fw: number, fh: number, taken: Rect[]) {
  let left = x - CARD_W / 2;
  if (left < EDGE) left = Math.max(EDGE, x - 20);
  if (left + CARD_W > fw - EDGE) left = Math.min(fw - EDGE - CARD_W, x + 20 - CARD_W);
  left = Math.max(EDGE, left);
  const up: Rect = { x: left, y: y - LINE - CARD_H, w: CARD_W, h: CARD_H };
  const down: Rect = { x: left, y: y + LINE, w: CARD_W, h: CARD_H };
  const fitsUp = up.y >= EDGE, fitsDown = down.y + down.h <= fh - EDGE;
  const freeUp = !taken.some((t) => hits(t, up)), freeDown = !taken.some((t) => hits(t, down));
  const dir: 'up' | 'down' = fitsUp && freeUp ? 'up' : fitsDown && freeDown ? 'down' : fitsUp ? 'up' : 'down';
  return { dir, rect: dir === 'up' ? up : down };
}

function Pins({ assets, data, scale, px, py, fw, fh, hoverId, setHoverId }: {
  assets: RoomAssets; data: StudioData; scale: number; px: number; py: number; fw: number; fh: number;
  hoverId: string | null; setHoverId(id: string | null): void;
}) {
  const room = { ...assets.room, objects: data.objectsOf(assets.room) };
  // a pin sits on its hotspot, nudged inside so it is never cut in half; when the frame cuts the hotspot off but part of
  // the object shows (a filled or zoomed photo), the pin moves onto that part; an object out of view has no pin
  const placeOf = (o: RoomObject): [number, number] | null => {
    let x = o.hotspot[0] * scale + px, y = o.hotspot[1] * scale + py;
    if (x < 0 || y < 0 || x > fw || y > fh) {
      const [bx, by, bw, bh] = o.bbox;
      const l = Math.max(0, bx * scale + px), t = Math.max(0, by * scale + py), r = Math.min(fw, (bx + bw) * scale + px), b = Math.min(fh, (by + bh) * scale + py);
      if (r - l < 32 || b - t < 32) return null;
      x = Math.min(Math.max(x, l + 16), r - 16);
      y = Math.min(Math.max(y, t + 16), b - 16);
    }
    return [Math.min(fw - 16, Math.max(16, x)), Math.min(fh - 16, Math.max(16, y))];
  };
  const choices = useStore((s) => s.choices[room.id]);
  const selectedId = useStore((s) => s.selectedId);
  const category = useStore((s) => s.category);
  const select = useStore((s) => s.select);
  const fine = typeof matchMedia !== 'undefined' && matchMedia('(hover: hover) and (pointer: fine)').matches;
  // phones and tablets: only the selected label; desktop: the selected one plus the one under the mouse or keyboard focus
  const open = [selectedId, fine ? hoverId : null].filter((v, i, a): v is string => !!v && a.indexOf(v) === i);
  const taken: Rect[] = [];
  const labels = open.flatMap((id) => {
    const o = room.objects.find((x) => x.id === id);
    const at = o && placeOf(o);
    if (!o || !at) return [];
    const [x, y] = at;
    const p = placeLabel(x, y, fw, fh, taken);
    taken.push(p.rect);
    return [{ o, x, y, ...p }];
  });

  return (
    <div className="pins" key={room.id}>
      {room.objects.map((o, i) => {
        // off-screen pins stay mounted (hidden) so they do not replay the pop-in when the photo moves back
        const at = placeOf(o);
        const [x, y] = at ?? [0, 0];
        const cat = data.categoryOf(room.id, o.id);
        const dim = !!category && cat?.id !== category;
        return (
          <button
            key={o.id}
            className={`pin${selectedId === o.id ? ' active' : ''}${choices?.[o.id] ? ' changed' : ''}${dim ? ' dim' : ''}${at ? '' : ' off'}`}
            style={{ left: x, top: y, animationDelay: `${i * 40}ms` }}
            aria-hidden={!at || undefined}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onPointerEnter={(e) => e.pointerType === 'mouse' && setHoverId(o.id)}
            onPointerLeave={(e) => e.pointerType === 'mouse' && setHoverId(null)}
            onFocus={() => setHoverId(o.id)}
            onBlur={() => setHoverId(null)}
            onClick={() => select(o.id)}
            aria-label={`${o.label}: ${describe(choices?.[o.id], data, data.typeOf(room.id, o.id)?.id)}`}
            aria-pressed={selectedId === o.id}
            data-testid={`hotspot-${o.id}`}
          >
            <span className="pin-dot">
              {choices?.[o.id] && (
                <span className="pin-tick" aria-hidden="true">
                  <svg viewBox="0 0 10 10" width="8" height="8"><path d="M2 5.2l2 2 4-4.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </span>
              )}
            </span>
          </button>
        );
      })}
      {labels.map(({ o, x, y, dir, rect }) => {
        const cat = data.categoryOf(room.id, o.id);
        return (
          <div key={o.id} className={`pin-label ${dir}`} aria-hidden="true" data-testid={`label-${o.id}`}>
            <span className="pin-line" style={{ left: x, top: dir === 'up' ? y - LINE : y, height: LINE }} />
            <span className="pin-card" style={{ left: rect.x, top: rect.y, width: CARD_W }}>
              <span className="pin-icon"><LineIcon name={cat?.icon ?? 'all'} size={14} /></span>
              <span className="pin-text">
                <span className="pin-name">{o.label}</span>
                <span className="pin-choice">{describe(choices?.[o.id], data, data.typeOf(room.id, o.id)?.id)}</span>
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}
