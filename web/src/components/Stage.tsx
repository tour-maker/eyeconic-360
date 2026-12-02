// The room photo: composite canvas, gold hotspots, selection outline, compare slider, draw tool, zoom/pan.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { maskFromBits, type MaskData, type RoomAssets } from '../loader';
import { composite, pixelAudit, type LayerSpec } from '../render/compositor';
import { useStore } from '../store';
import type { Catalogue, Choice } from '../types';

interface Props { assets: RoomAssets; catalogue: Catalogue }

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
    const obj = assets.room.objects.find((o) => o.id === objectId);
    if (obj) {
      const patch = choice.kind === 'product' ? obj.options.find((o) => o.product === choice.product)?.patch : undefined;
      specs.push({ objectId, layer: obj.layer, mask: assets.masks.get(objectId)!, choice, patch });
      continue;
    }
    const area = drawn.find((d) => d.id === objectId);
    const mask = area && maskForDrawn(assets, area.id, area.polygon);
    if (mask) specs.push({ objectId, layer: 100, mask, choice });
  }
  return specs;
}

export function Stage({ assets, catalogue }: Props) {
  const { room } = assets;
  const [W, H] = room.size;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const choices = useStore((s) => s.choices[room.id]);
  const drawnAll = useStore((s) => s.drawn[room.id]);
  const drawn = useMemo(() => drawnAll ?? [], [drawnAll]);
  const selectedId = useStore((s) => s.selectedId);
  const compare = useStore((s) => s.compare);
  const drawMode = useStore((s) => s.drawMode);
  const select = useStore((s) => s.select);
  const [fit, setFit] = useState({ scale: 1, x: 0, y: 0 });
  const [view, setView] = useState({ zoom: 1, px: 0, py: 0 });
  const [slider, setSlider] = useState(0.5);
  const [points, setPoints] = useState<[number, number][]>([]);
  const [hint, setHint] = useState(true);

  // fit the photo inside the stage
  useLayoutEffect(() => {
    const el = wrapRef.current!;
    const update = () => {
      const r = el.getBoundingClientRect();
      const scale = Math.min(r.width / W, r.height / H);
      setFit({ scale, x: (r.width - W * scale) / 2, y: (r.height - H * scale) / 2 });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [W, H]);

  useEffect(() => {
    setView({ zoom: 1, px: 0, py: 0 });
    setPoints([]);
    setHint(true);
    const t = window.setTimeout(() => setHint(false), 5000);
    return () => window.clearTimeout(t);
  }, [room.id]);

  useEffect(() => { if (!drawMode) setPoints([]); }, [drawMode]);

  // redraw whenever choices change: only changed layers are rebuilt (layer cache), the rest are reused
  useEffect(() => {
    const ctx = canvasRef.current!.getContext('2d', { willReadFrequently: true })!;
    const specs = layerSpecs(assets, choices ?? {}, drawn);
    const t0 = performance.now();
    let cancelled = false;
    composite(ctx, assets, catalogue, specs).then(() => {
      if (cancelled) return;
      const ms = performance.now() - t0;
      const dbg = ((window as any).__agneya ??= {});
      dbg.lastRenderMs = ms;
      dbg.renders = (dbg.renders ?? 0) + 1;
      dbg.assets = assets;
      dbg.audit = () => pixelAudit(ctx.getImageData(0, 0, W, H), assets, specs.map((s) => s.mask));
    });
    return () => { cancelled = true; };
  }, [assets, catalogue, choices, drawn, W, H]);

  const scale = fit.scale * view.zoom;
  const tx = fit.x + view.px, ty = fit.y + view.py;
  const toPhoto = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = wrapRef.current!.getBoundingClientRect();
    return [(e.clientX - r.left - tx) / scale, (e.clientY - r.top - ty) / scale];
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

  // pointer: tap selects the object under the finger, drag pans, wheel / pinch zooms
  const drag = useRef<{ x: number; y: number; px: number; py: number; moved: boolean; id: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (compare) return;
    drag.current = { x: e.clientX, y: e.clientY, px: view.px, py: view.py, moved: false, id: e.pointerId };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) > 8) d.moved = true;
    if (d.moved && view.zoom > 1) setView((v) => ({ ...v, px: d.px + dx, py: d.py + dy }));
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
    const r = wrapRef.current!.getBoundingClientRect();
    const zoom = Math.min(4, Math.max(1, view.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    const cx = e.clientX - r.left, cy = e.clientY - r.top;
    const k = zoom / view.zoom;
    const px = zoom === 1 ? 0 : cx - fit.x - (cx - fit.x - view.px) * k;
    const py = zoom === 1 ? 0 : cy - fit.y - (cy - fit.y - view.py) * k;
    setView({ zoom, px, py });
  };

  const addDrawn = useStore((s) => s.addDrawn);
  const finishPolygon = () => {
    if (points.length < 3) return;
    const n = drawn.length + 1;
    addDrawn({ id: `area-${n}`, label: `Drawn area ${n}`, polygon: points.map(([x, y]) => [Math.round(x), Math.round(y)]) });
    setPoints([]);
  };

  const selMask = selectedId
    ? assets.masks.get(selectedId) ?? (() => { const d = drawn.find((a) => a.id === selectedId); return d ? maskForDrawn(assets, d.id, d.polygon) : null; })()
    : null;

  return (
    <div
      ref={wrapRef}
      className={`stage${drawMode ? ' drawing' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onWheel={onWheel}
      data-testid="stage"
    >
      <div className="world" style={{ width: W, height: H, transform: `translate(${tx}px, ${ty}px) scale(${scale})` }}>
        <canvas ref={canvasRef} width={W} height={H} className="photo" data-testid="composite" />
        {compare && (
          <img
            src={assets.photo.src}
            className="photo before"
            alt="Original photo"
            style={{ clipPath: `inset(0 ${(1 - slider) * 100}% 0 0)` }}
            draggable={false}
          />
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
        {!compare && !drawMode &&
          room.objects.map((o) => (
            <button
              key={o.id}
              className={`hotspot${o.hotspot[0] > W * 0.8 ? ' flip' : ''}${selectedId === o.id ? ' active' : ''}${choices?.[o.id] ? ' changed' : ''}`}
              style={{ left: o.hotspot[0], top: o.hotspot[1], transform: `translate(-50%, -50%) scale(${1 / scale})` }}
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onClick={() => select(o.id)}
              aria-label={o.label}
              data-testid={`hotspot-${o.id}`}
            >
              <span className="dot" />
              <span className="tag">{o.label}</span>
            </button>
          ))}
        {drawMode && points.length > 0 && (
          <svg className="draw-svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
            <polygon points={points.map((p) => p.join(',')).join(' ')} style={{ strokeWidth: 3 / scale }} />
            {points.map(([x, y], i) => (
              <circle key={i} cx={x} cy={y} r={(i === 0 ? 9 : 6) / scale} className={i === 0 ? 'first' : ''} />
            ))}
          </svg>
        )}
      </div>
      {compare && (
        <div className="compare-ui" onPointerDown={(e) => e.stopPropagation()}>
          <div className="compare-line" style={{ left: tx + W * scale * slider }} />
          <span className="compare-label left" style={{ left: tx + 12 }}>Before</span>
          <span className="compare-label right" style={{ left: tx + W * scale - 70 }}>After</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.001}
            value={slider}
            onChange={(e) => setSlider(Number(e.target.value))}
            className="compare-range"
            style={{ left: tx, width: W * scale, top: ty, height: H * scale }}
            aria-label="Before and after"
          />
        </div>
      )}
      {drawMode && (
        <div className="draw-help" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
          <span>{points.length < 3 ? 'Tap around the edge of anything to draw a shape' : 'Tap the first point, or press Done'}</span>
          <button onClick={() => setPoints((p) => p.slice(0, -1))} disabled={!points.length}>Back</button>
          <button className="primary" onClick={finishPolygon} disabled={points.length < 3}>Done</button>
        </div>
      )}
      <div className={`hint${hint && !drawMode ? ' show' : ''}`}>Tap any gold dot, or draw around anything</div>
      {view.zoom > 1 && (
        <button className="reset-zoom" onPointerDown={(e) => e.stopPropagation()} onClick={() => setView({ zoom: 1, px: 0, py: 0 })}>
          Fit photo
        </button>
      )}
    </div>
  );
}
