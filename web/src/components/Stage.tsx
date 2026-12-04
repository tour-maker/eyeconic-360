// The room photo: composite canvas with a 300 ms crossfade, pins (style C), selection outline, compare slider, draw tool, zoom/pan.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RoomAssets } from '../loader';
import type { RoomObject } from '../types';
import { layerSpecs, maskForDrawn } from '../layers';
export { layerSpecs, maskForDrawn };
import { composite, pixelAudit } from '../render/compositor';
import { describe, type StudioData } from '../data';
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
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [cur, setCur] = useState<Stroke | null>(null);
  const [brush, setBrush] = useState(36); // brush diameter on screen, px
  const [fit, setFit] = useState({ scale: 0, x: 0, y: 0, w: 0, h: 0 });
  const [view, setView] = useState({ zoom: 1, px: 0, py: 0 });
  const [slider, setSlider] = useState(0.5);
  const [points, setPoints] = useState<[number, number][]>([]);
  const fadeRef = useRef<HTMLCanvasElement>(null);
  const drawnFor = useRef<RoomAssets | null>(null);

  // fit the photo inside the stage. Phones held upright: the photo fills the stage's height (at least 64 % of its
  // width shows) and can be swiped sideways; everywhere else the whole photo shows.
  useLayoutEffect(() => {
    const el = wrapRef.current!;
    const update = () => {
      const r = el.getBoundingClientRect();
      const contain = Math.min(r.width / W, r.height / H);
      // the photo fills its box (object-fit: cover, as in the prototype); a custom photo being drawn on shows whole
      const scale = useStore.getState().roomId === 'custom' ? contain : Math.max(r.width / W, r.height / H);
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
  const showCompare = compare;
  const cut = Math.min(1, Math.max(0, (slider * fw - view.px) / (W * scale)));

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
          <canvas ref={canvasRef} width={W} height={H} className="shot" data-testid="composite" aria-label={`${room.name} photo`} />
          <canvas ref={fadeRef} width={W} height={H} className="shot fade-old" aria-hidden="true" />
          {showCompare && (
            <img src={assets.photo.src} className="shot before" alt="Original photo" style={{ clipPath: `inset(0 ${(1 - cut) * 100}% 0 0)` }} draggable={false} />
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
          />
        )}
        {showCompare && (
          <div className="compare-ui">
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

// ---------- Pins: the prototype's dots (red, green once changed) ----------
function Pins({ assets, data, scale, px, py, fw, fh }: {
  assets: RoomAssets; data: StudioData; scale: number; px: number; py: number; fw: number; fh: number;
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
    // 22 px from the edge, so the whole 44 px touch area stays on the photo
    return [Math.min(fw - 22, Math.max(22, x)), Math.min(fh - 22, Math.max(22, y))];
  };
  const choices = useStore((s) => s.choices[room.id]);
  const selectedId = useStore((s) => s.selectedId);
  const category = useStore((s) => s.category);
  const select = useStore((s) => s.select);
  return (
    <div className="pins" key={room.id}>
      {room.objects.map((o) => {
        // off-screen pins stay mounted (hidden) so they do not replay the pop-in when the photo moves back
        const at = placeOf(o);
        const [x, y] = at ?? [0, 0];
        const cat = data.categoryOf(room.id, o.id);
        const dim = !!category && cat?.id !== category;
        return (
          <button
            key={o.id}
            className={`pin${choices?.[o.id] ? ' done' : ''}${selectedId === o.id ? ' active' : ''}${dim ? ' dim' : ''}${at ? '' : ' off'}`}
            style={{ left: x, top: y }}
            aria-hidden={!at || undefined}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={() => select(o.id)}
            aria-label={`${o.label}: ${describe(choices?.[o.id], data, data.typeOf(room.id, o.id)?.id)}`}
            aria-pressed={selectedId === o.id}
            data-testid={`hotspot-${o.id}`}
          >
            <i />
          </button>
        );
      })}
    </div>
  );
}
