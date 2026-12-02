// The room photo: composite canvas with a 300 ms crossfade, pins (style C), selection outline, compare slider, draw tool, zoom/pan.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { maskFromBits, type MaskData, type RoomAssets } from '../loader';
import { composite, pixelAudit, type LayerSpec } from '../render/compositor';
import { changesPixels, describe, type StudioData } from '../data';
import { LineIcon } from './CategoryBar';
import { useStore } from '../store';
import type { Choice } from '../types';

interface Props { assets: RoomAssets; data: StudioData }

const drawnMasks = new Map<string, MaskData>();

export function maskForDrawn(assets: RoomAssets, id: string, polygon: [number, number][]): MaskData | null {
  const key = `${assets.room.id}/${id}`;
  let m = drawnMasks.get(key);
  if (!m) {
    const [w, h] = assets.room.size;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    polygon.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fill();
    const px = ctx.getImageData(0, 0, w, h).data;
    const full = new Uint8Array(w * h);
    for (let i = 0; i < full.length; i++) full[i] = px[i * 4 + 3] >= 128 ? 1 : 0; // hard edge: no dithering
    m = maskFromBits(full, w, h) ?? undefined;
    if (m) drawnMasks.set(key, m);
  }
  return m ?? null;
}

export function layerSpecs(assets: RoomAssets, choices: Record<string, Choice>, drawn: { id: string; polygon: [number, number][] }[]): LayerSpec[] {
  const specs: LayerSpec[] = [];
  for (const [objectId, choice] of Object.entries(choices)) {
    if (!changesPixels(choice)) continue; // a type/variant alone is recorded, not drawn
    const obj = assets.room.objects.find((o) => o.id === objectId);
    if (obj) {
      const patch = choice.product ? obj.options.find((o) => o.product === choice.product)?.patch : undefined;
      specs.push({ objectId, layer: obj.layer, mask: assets.masks.get(objectId)!, choice, patch });
      continue;
    }
    const area = drawn.find((d) => d.id === objectId);
    const mask = area && maskForDrawn(assets, area.id, area.polygon);
    if (mask) specs.push({ objectId, layer: 100, mask, choice });
  }
  return specs;
}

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
  const [fit, setFit] = useState({ scale: 0, x: 0, y: 0 });
  const [view, setView] = useState({ zoom: 1, px: 0, py: 0 });
  const [slider, setSlider] = useState(0.5);
  const [points, setPoints] = useState<[number, number][]>([]);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const fadeRef = useRef<HTMLCanvasElement>(null);
  const drawnFor = useRef<RoomAssets | null>(null);

  // fit the photo inside the stage
  useLayoutEffect(() => {
    const el = wrapRef.current!;
    const update = () => {
      const r = el.getBoundingClientRect();
      const scale = Math.min(r.width / W, r.height / H);
      setFit({ scale, x: Math.round((r.width - W * scale) / 2), y: Math.round((r.height - H * scale) / 2) });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [W, H]);

  useEffect(() => {
    setView({ zoom: 1, px: 0, py: 0 });
    setPoints([]);
  }, [room.id]);

  useEffect(() => { if (!drawMode) setPoints([]); }, [drawMode]);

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

  const fw = W * fit.scale, fh = H * fit.scale;
  const scale = fit.scale * view.zoom;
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

  // pointer: tap selects the object under the finger, drag pans when zoomed, wheel zooms
  const drag = useRef<{ x: number; y: number; px: number; py: number; moved: boolean; id: number } | null>(null);
  const clampPan = (px: number, py: number, zoom: number) => ({
    px: Math.min(0, Math.max(fw - fw * zoom, px)),
    py: Math.min(0, Math.max(fh - fh * zoom, py)),
  });
  const onPointerDown = (e: React.PointerEvent) => {
    if (compare) return;
    drag.current = { x: e.clientX, y: e.clientY, px: view.px, py: view.py, moved: false, id: e.pointerId };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) > 8) d.moved = true;
    if (d.moved && view.zoom > 1) setView((v) => ({ ...v, ...clampPan(d.px + dx, d.py + dy, v.zoom) }));
  };
  const finishPolygon = () => {
    if (points.length < 3) return;
    const n = drawn.length + 1;
    addDrawn({ id: `area-${n}`, label: `Drawn area ${n}`, polygon: points.map(([x, y]) => [Math.round(x), Math.round(y)]) });
    setPoints([]);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    const [x, y] = toPhoto(e);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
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
    const r = frameRef.current!.getBoundingClientRect();
    const zoom = Math.min(4, Math.max(1, view.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    const cx = e.clientX - r.left, cy = e.clientY - r.top;
    const k = zoom / view.zoom;
    setView({ zoom, ...clampPan(cx - (cx - view.px) * k, cy - (cy - view.py) * k, zoom) });
  };

  const selMask = selectedId
    ? assets.masks.get(selectedId) ?? (() => { const d = drawn.find((a) => a.id === selectedId); return d ? maskForDrawn(assets, d.id, d.polygon) : null; })()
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
        onWheel={onWheel}
        // keyboard focus on a pin at the edge must never scroll the photo inside its frame
        onScroll={(e) => { e.currentTarget.scrollLeft = 0; e.currentTarget.scrollTop = 0; }}
      >
        <div className="world" style={{ width: W, height: H, transform: `translate(${view.px}px, ${view.py}px) scale(${scale})` }}>
          <canvas ref={canvasRef} width={W} height={H} className="photo" data-testid="composite" aria-label={`${room.name} photo`} />
          <canvas ref={fadeRef} width={W} height={H} className="photo fade-old" aria-hidden="true" />
          {compare && (
            <img src={assets.photo.src} className="photo before" alt="Original photo" style={{ clipPath: `inset(0 ${(1 - slider) * 100}% 0 0)` }} draggable={false} />
          )}
          {selMask && !compare && (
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
          {drawMode && points.length > 0 && (
            <svg className="draw-svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
              <polygon points={points.map((p) => p.join(',')).join(' ')} style={{ strokeWidth: 2 / scale }} />
              {points.map(([x, y], i) => (
                <circle key={i} cx={x} cy={y} r={(i === 0 ? 8 : 5) / scale} className={i === 0 ? 'first' : ''} style={{ strokeWidth: 2 / scale }} />
              ))}
            </svg>
          )}
        </div>
        {!compare && !drawMode && (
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
        {compare && (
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
        {view.zoom > 1 && (
          <button className="pill reset-zoom" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} onClick={() => setView({ zoom: 1, px: 0, py: 0 })}>
            Fit photo
          </button>
        )}
      </div>
      {drawMode && (
        <div className="draw-help">
          <span>{points.length < 3 ? 'Tap around the edge of anything' : 'Tap the first point, or press Done'}</span>
          <button className="pill" onClick={() => setPoints((p) => p.slice(0, -1))} disabled={!points.length}>Back</button>
          <button className="pill primary" onClick={finishPolygon} disabled={points.length < 3}>Done</button>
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
  const { room } = assets;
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
    if (!o) return [];
    const x = o.hotspot[0] * scale + px, y = o.hotspot[1] * scale + py;
    if (x < 0 || y < 0 || x > fw || y > fh) return [];
    const p = placeLabel(x, y, fw, fh, taken);
    taken.push(p.rect);
    return [{ o, x, y, ...p }];
  });

  return (
    <div className="pins" key={room.id}>
      {room.objects.map((o, i) => {
        const x = o.hotspot[0] * scale + px, y = o.hotspot[1] * scale + py;
        const cat = data.categoryOf(room.id, o.id);
        const dim = !!category && cat?.id !== category;
        return (
          <button
            key={o.id}
            className={`pin${selectedId === o.id ? ' active' : ''}${choices?.[o.id] ? ' changed' : ''}${dim ? ' dim' : ''}`}
            style={{ left: x, top: y, animationDelay: `${i * 40}ms` }}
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
                  <svg viewBox="0 0 10 10" width="8" height="8"><path d="M2 5.2l2 2 4-4.4" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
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
