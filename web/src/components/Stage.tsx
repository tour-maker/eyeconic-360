// The room photo: composite canvas with a 300 ms crossfade, no pins and no selection marking (the photo shows only the image), compare slider, draw tool, zoom/pan.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RoomAssets } from '../loader';
import { layerSpecs, maskForDrawn } from '../layers';
export { layerSpecs, maskForDrawn };
import { composite, pixelAudit } from '../render/compositor';
import type { StudioData } from '../data';
import { isCustom, useStore, type Stroke } from '../store';
import { loadLooks, lookImage, type LooksFile } from '../looks';
import { reachable } from '../net';
import { Lightbox } from './Lightbox';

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
  const aiShot = useStore((s) => (s.viewAi?.roomId === room.id ? s.ai[room.id]?.find((g) => g.version === s.viewAi!.version)?.resultUrl : null));
  const compare = useStore((s) => s.compare);
  const drawMode = useStore((s) => s.drawMode);
  const select = useStore((s) => s.select);
  const addDrawn = useStore((s) => s.addDrawn);
  const drawTool = useStore((s) => s.drawTool);
  // own photo with the AI on (and online): the photo stays the original until the AI picture is ready, never the on-device
  // quick patches (they look grey and blurry on real photos). The quick preview is the fallback: AI off, offline, or the AI failed.
  const curVid = useStore((s) => { const l = s.versions[room.id] ?? []; return l[Math.min(s.verCur[room.id] ?? 0, l.length - 1)]?.id; });
  const aiRun = useStore((s) => s.aiRun[room.id] ?? null);
  const aiFailed = useStore((s) => !!(curVid && s.aiFailed[curVid]));
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => { const f = () => setOnline(navigator.onLine); addEventListener('online', f); addEventListener('offline', f); return () => { removeEventListener('online', f); removeEventListener('offline', f); }; }, []);
  // navigator.onLine is not enough (stand Wi-Fi without internet): ask the server again whenever the choices change
  useEffect(() => {
    let live = true;
    const check = () => void reachable().then((ok) => live && setOnline(ok));
    check();
    const t = online ? 0 : window.setInterval(check, 11_000);   // offline: notice when the internet is back
    return () => { live = false; window.clearInterval(t); };
  }, [choices, online]);
  const aiOn = (() => { try { return localStorage.getItem('eye_ai_on') === '1'; } catch { return false; } })();
  // demo rooms work the same (real images only, no on-device recolouring): a ready look shows its pre-made AI picture at once
  // (also offline); offline, a custom choice keeps the original photo with a short note instead of grey patches.
  const [looks, setLooks] = useState<LooksFile | null>(null);
  useEffect(() => { let live = true; setLooks(null); if (!isCustom(room.id)) void loadLooks(room.id).then((f) => live && setLooks(f)); return () => { live = false; }; }, [room.id]);
  // A version made by the AI keeps its AI picture on the photo while it is edited (never back to the original): the next
  // picture is made from it.
  const verShot = useStore((s) => {
    const l = s.versions[room.id] ?? [], v = l[Math.min(s.verCur[room.id] ?? 0, l.length - 1)], id = v?.ai ?? v?.from;
    return id ? s.ai[room.id]?.find((g) => `ai${g.version}` === id)?.resultUrl ?? null : null;
  });
  const readyShot = useMemo(() => (isCustom(room.id) ? null : lookImage(data, room, choices, looks)), [data, room, choices, looks]);
  const lookShot = verShot ?? readyShot;
  const changed = !!choices && Object.keys(choices).length > 0;
  const offlineNote = !online && changed && !lookShot;
  const plain = (aiOn && online && !aiFailed) || offlineNote;
  const setDrawTool = useStore((s) => s.setDrawTool);
  const setDrawMode = useStore((s) => s.setDrawMode);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [cur, setCur] = useState<Stroke | null>(null);
  const [brush, setBrush] = useState(36); // brush diameter on screen, px
  const [fit, setFit] = useState({ scale: 0, x: 0, y: 0, w: 0, h: 0 });
  const [view, setView] = useState({ zoom: 1, px: 0, py: 0 });
  const [slider, setSlider] = useState(0.5);
  const [big, setBig] = useState<string | null>(null);
  const [points, setPoints] = useState<[number, number][]>([]);
  const editArea = useStore((s) => s.editArea);                 // a saved area opened again to move / reshape it
  const [moving, setMoving] = useState(false);                  // "Move" on: a drag moves the whole marked part
  const reshape = useRef<{ kind: 'all' | 'point'; i: number; from: [number, number]; at: { x: number; y: number }; points: [number, number][]; strokes: Stroke[]; moved: boolean; insert: boolean } | null>(null);
  const fadeRef = useRef<HTMLCanvasElement>(null);
  const drawnFor = useRef<RoomAssets | null>(null);
  // The picture on top (a ready look / the AI picture of the version being edited) can have another shape than the room
  // photo (AI providers return 3:2 or square pictures). It used to be stretched into the photo's W x H box; now the whole
  // photo area (frame + world) takes the shape of the picture that is shown: the world is W wide and Hd tall, and room
  // coordinates (zones, drawing) map onto it with ky = Hd / H (the same mapping as the stretched picture had).
  const showLook = !!lookShot && (!drawMode || !!verShot) && !compare;
  const [lookAr, setLookAr] = useState<{ src: string; ar: number } | null>(null);
  const shownAr = showLook && lookAr && lookAr.src === lookShot && Math.abs(lookAr.ar - W / H) > 0.005 ? lookAr.ar : W / H;
  const Hd = shownAr === W / H ? H : W / shownAr;
  const ky = Hd / H;
  // "Making your design…" on the photo (own photo, AI on): the overlay inside the frame (rendered below)
  const making = !!(plain && aiRun && !aiRun.queued && aiRun.vid === curVid && !aiShot && !drawMode && !compare);

  // fit the photo inside the stage. Phones held upright: the photo fills the stage's height (at least 64 % of its
  // width shows) and can be swiped sideways; everywhere else the whole photo shows.
  // Re-measured whenever the stage's own box changes (ResizeObserver: popups, the editor drawer, the AI picture, window
  // size), on rotation and when the visible viewport changes. The size is the stage's layout box (clientWidth/Height),
  // never getBoundingClientRect: that one includes CSS transforms of the screen (slide-in animations) and gave a wrong,
  // scaled size that stayed until the next resize.
  useLayoutEffect(() => {
    const el = wrapRef.current!;
    const update = () => {
      // DISABLED: stage-measure-rect — const r = el.getBoundingClientRect();
      // drawing keeps a strip free under the photo for the Move / Smaller / Bigger bar, so it never covers what is painted
      const r = { width: el.clientWidth, height: el.clientHeight - (drawMode ? 64 : 0) };
      if (!r.width || !r.height) return;   // hidden for a moment: keep the last size, measured again when it shows
      // DISABLED: stage-fit-room-shape — const contain = Math.min(r.width / W, r.height / H);
      const contain = Math.min(r.width / W, r.height / Hd);
      // the photo fills its box (object-fit: cover, as in the prototype); a custom photo being drawn on shows whole
      // tablets and computers show the whole photo; phones fill the box
      const big = matchMedia('(min-width: 760px) and (min-height: 561px)').matches;
      // DISABLED: photo-cover-on-phones — phones filled the box (cropped sides). The whole photo now always shows (letterbox);
      // pointer mapping (toPhoto) uses the same scale and the frame's own box, so drawing stays exact. Was:
      // const scale = isCustom(useStore.getState().roomId) || big ? contain : Math.max(r.width / W, r.height / H);
      void big;
      const scale = contain;
      // DISABLED: stage-fit-room-shape — const w = Math.round(Math.min(W * scale, r.width)), h = Math.round(Math.min(H * scale, r.height));
      // whole pixels never larger than the stage, and the scale follows the rounded box so the picture fills it exactly
      const w = Math.min(Math.round(W * scale), Math.floor(r.width)), h = Math.min(Math.round(Hd * scale), Math.floor(r.height));
      const fitScale = Math.min(w / W, h / Hd);
      setFit((f) => (f.scale === fitScale && f.w === w && f.h === h && f.x === Math.round((r.width - w) / 2) && f.y === Math.round((r.height - h) / 2) ? f
        : { scale: fitScale, x: Math.round((r.width - w) / 2), y: Math.round((r.height - h) / 2), w, h }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    // rotation and the visible viewport (phone toolbars, pinch): measure again once the new layout is in place
    // DISABLED: stage-fit-once-later — const later = () => requestAnimationFrame(update);
    // phones (iOS) can report the rotated size a moment after orientationchange: measure on the next frame AND once more
    // after the rotation has settled
    let t = 0;
    const later = () => { requestAnimationFrame(update); window.clearTimeout(t); t = window.setTimeout(update, 350); };
    addEventListener('orientationchange', later);
    addEventListener('resize', later);
    visualViewport?.addEventListener('resize', later);
    // DISABLED: stage-fit-once-later — return () => { ro.disconnect(); removeEventListener('orientationchange', later); removeEventListener('resize', later); visualViewport?.removeEventListener('resize', later); };
    return () => { ro.disconnect(); window.clearTimeout(t); removeEventListener('orientationchange', later); removeEventListener('resize', later); visualViewport?.removeEventListener('resize', later); };
  // DISABLED: stage-fit-deps — }, [W, Hd]);
  // also measured again whenever what is on the photo changes: another version (V1..V4), the picture on top shown / hidden
  // or loaded, the AI picture, "Making your design…" shown / hidden (not only when the stage's own box changes size)
  }, [W, Hd, curVid, showLook, lookShot, aiShot, making, drawMode]);
  /** the whole photo at zoom 1, centred (a filled photo shows its middle) */
  const home = () => ({ zoom: 1, px: Math.min(0, (fit.w - W * fit.scale) / 2), py: Math.min(0, (fit.h - Hd * fit.scale) / 2) });
  // a new size keeps the zoom and keeps the photo inside the frame
  useEffect(() => { if (fit.scale) setView((v) => (v.zoom > 1 ? { ...v, ...clampPan(v.px, v.py, v.zoom) } : home())); }, [fit]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setView(home());
    setPoints([]);
    setStrokes([]);
  }, [assets]); // eslint-disable-line react-hooks/exhaustive-deps
  // another version (V1..V4) opens on its whole picture: a zoom (double tap, pinch) used to stay on through every version
  // switch, so the next picture showed only a cut-off part of itself
  useEffect(() => { setView((v) => (v.zoom > 1 || v.px || v.py ? home() : v)); }, [curVid]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (!drawMode) { setPoints([]); setStrokes([]); setCur(null); setMoving(false); reshape.current = null; } }, [drawMode]);
  useEffect(() => {
    if (!drawMode || !editArea) return;
    const a = useStore.getState().drawn[room.id]?.find((d) => d.id === editArea);
    setPoints(a?.polygon ?? []);
    setStrokes(a?.strokes ?? []);
  }, [drawMode, editArea, room.id]);

  // redraw whenever choices change: only changed layers are rebuilt (layer cache), the rest are reused
  useEffect(() => {
    const ctx = canvasRef.current!.getContext('2d', { willReadFrequently: true })!;
    const specs = plain ? layerSpecs(assets, {}, []) : layerSpecs(assets, choices ?? {}, drawn);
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
  }, [assets, data, choices, drawn, W, H, plain]);

  const fw = fit.w, fh = fit.h;
  const scale = fit.scale * view.zoom;
  const canPan = W * scale > fw + 1 || Hd * scale > fh + 1;
  const toPhoto = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = frameRef.current!.getBoundingClientRect();
    // DISABLED: stage-fit-room-shape — return [(e.clientX - r.left - view.px) / scale, (e.clientY - r.top - view.py) / scale];
    return [(e.clientX - r.left - view.px) / scale, (e.clientY - r.top - view.py) / scale / ky];
  };

  const objectAt = (x: number, y: number) => {
    // by each part's box: the smallest one wins (a table over the sofa and the floor), then the one in front
    const hits = room.objects
      .filter(({ bbox: [bx, by, bw, bh] }) => x >= bx && x < bx + bw && y >= by && y < by + bh)
      .sort((a, b) => a.bbox[2] * a.bbox[3] - b.bbox[2] * b.bbox[3] || b.layer - a.layer);
    return hits[0]?.id ?? null;
  };

  // pointer: tap selects the object under the finger, drag pans when zoomed, two fingers pinch-zoom, double tap resets
  const drag = useRef<{ x: number; y: number; px: number; py: number; moved: boolean; id: number } | null>(null);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; cx: number; cy: number; zoom: number; px: number; py: number } | null>(null);
  const lastTap = useRef({ t: 0, x: 0, y: 0 });
  const clampPan = (px: number, py: number, zoom: number) => ({
    px: Math.min(0, Math.max(fw - W * fit.scale * zoom, px)),
    py: Math.min(0, Math.max(fh - Hd * fit.scale * zoom, py)),
  });
  // choosing something the frame cuts off (a filled or zoomed photo) slides the photo to it
  useEffect(() => {
    const o = selectedId && room.objects.find((x) => x.id === selectedId);
    if (!o || !fit.scale) return;
    setView((v) => {
      const s = fit.scale * v.zoom;
      const [bx, by, bw, bh] = o.bbox;
      const x = (bx + bw / 2) * s + v.px, y = (by + bh / 2) * ky * s + v.py;
      if (x > fw * 0.2 && x < fw * 0.8 && y > fh * 0.2 && y < fh * 0.8) return v;
      return { ...v, ...clampPan(fw / 2 - (bx + bw / 2) * s, fh / 2 - (by + bh / 2) * ky * s, v.zoom) };
    });
  }, [selectedId, fit]); // eslint-disable-line react-hooks/exhaustive-deps
  const zoomAt = (zoom: number, cx: number, cy: number, from = view) => {
    const z = Math.min(4, Math.max(1, zoom));
    const k = z / from.zoom;
    setView({ zoom: z, ...clampPan(cx - (cx - from.px) * k, cy - (cy - from.py) * k, z) });
  };
  const local = (e: { clientX: number; clientY: number }) => { const r = frameRef.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  // ---- move, resize and reshape what is marked ----
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
  const marked = drawTool === 'brush' ? strokes.flatMap((st) => st.points) : points;
  const hasShape = drawTool === 'brush' ? strokes.length > 0 : points.length >= 3;
  const boxOf = (pts: [number, number][]) => {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  };
  /** Bigger / smaller around the middle of the marked part (never outside the photo). */
  const resize = (k: number) => {
    if (!marked.length) return;
    const b = boxOf(marked), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    const f = ([x, y]: [number, number]): [number, number] => [Math.round(clamp(cx + (x - cx) * k, W - 1)), Math.round(clamp(cy + (y - cy) * k, H - 1))];
    if (drawTool === 'brush') setStrokes((st) => st.map((s) => ({ r: s.r * k, points: s.points.map(f) })));
    else setPoints((p) => p.map(f));
  };
  /** Middle of each side: dragging one adds a corner there (offered when a saved area is opened again). */
  const middles: [number, number][] = drawTool === 'outline' && editArea && points.length >= 3
    ? points.map(([x, y], i) => { const [nx, ny] = points[(i + 1) % points.length]; return [(x + nx) / 2, (y + ny) / 2]; }) : [];
  const nearest = (list: [number, number][], x: number, y: number, reach: (i: number) => number) => {
    let best = -1, bd = Infinity;
    list.forEach(([px, py], i) => { const d = Math.hypot(px - x, (py - y) * ky) * scale; if (d < reach(i) && d < bd) { best = i; bd = d; } });
    return best;
  };
  const startReshape = (e: React.PointerEvent): boolean => {
    const [x, y] = toPhoto(e);
    const base = { from: [x, y] as [number, number], at: { x: e.clientX, y: e.clientY }, points, strokes, moved: false, insert: false };
    if (moving && marked.length) reshape.current = { ...base, kind: 'all', i: -1 };
    else if (drawTool === 'outline') {
      const i = nearest(points, x, y, (n) => (n === 0 ? 22 : 16));
      const m = i < 0 ? nearest(middles, x, y, () => 16) : -1;
      if (i >= 0) reshape.current = { ...base, kind: 'point', i };
      else if (m >= 0) reshape.current = { ...base, kind: 'point', i: m + 1, insert: true };
      else return false;
    } else return false;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    return true;
  };
  const moveReshape = (e: React.PointerEvent) => {
    const r = reshape.current!;
    if (!r.moved && Math.hypot(e.clientX - r.at.x, e.clientY - r.at.y) <= 6) return;
    r.moved = true;
    const [x, y] = toPhoto(e);
    if (r.kind === 'point') {
      const next: [number, number] = [Math.round(clamp(x, W - 1)), Math.round(clamp(y, H - 1))];
      setPoints(r.insert ? [...r.points.slice(0, r.i), next, ...r.points.slice(r.i)] : r.points.map((p, i) => (i === r.i ? next : p)));
      return;
    }
    const all = drawTool === 'brush' ? r.strokes.flatMap((st) => st.points) : r.points;
    const b = boxOf(all);
    const dx = Math.round(Math.max(-b.x0, Math.min(W - 1 - b.x1, x - r.from[0]))), dy = Math.round(Math.max(-b.y0, Math.min(H - 1 - b.y1, y - r.from[1])));
    const f = ([px, py]: [number, number]): [number, number] => [px + dx, py + dy];
    if (drawTool === 'brush') setStrokes(r.strokes.map((s) => ({ r: s.r, points: s.points.map(f) })));
    else setPoints(r.points.map(f));
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (compare) return;
    fingers.current.set(e.pointerId, local(e));
    if (fingers.current.size === 2 && !cur) {
      const [a, b] = [...fingers.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, zoom: view.zoom, px: view.px, py: view.py };
      drag.current = null;
      reshape.current = null;
      return;
    }
    if (drawMode && startReshape(e)) return;
    if (drawMode && drawTool === 'brush' && !moving) {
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
    if (reshape.current) return moveReshape(e);
    if (cur) {
      const [x, y] = toPhoto(e);
      const [lx, ly] = cur.points[cur.points.length - 1];
      if (Math.hypot(x - lx, (y - ly) * ky) * scale >= 3) setCur({ ...cur, points: [...cur.points, [Math.round(x), Math.round(y)]] });
      return;
    }
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) > 8) d.moved = true;
    if (d.moved && canPan) setView((v) => ({ ...v, ...clampPan(d.px + dx, d.py + dy, v.zoom) }));
  };
  const canFinish = hasShape;
  // a picture that was just generated gets the reveal effect (not one opened from the list)
  const fresh = useRef(false);
  if (aiRun) fresh.current = true;
  // what the visitor is drawing around, in their words: "Draw around the floor"
  const drawWhat = useStore((s) => s.drawCat?.name.toLowerCase()) ?? 'the part you want to change';
  const drawTip = moving ? 'Drag to move the marked part, then Done'
    : editArea && drawTool === 'outline' && points.length >= 3 ? 'Drag a corner or a side to change the shape, then Done'
    : drawTool === 'brush' ? `Paint over ${drawWhat.startsWith('the ') ? drawWhat : `the ${drawWhat}`}, then Done`
    : points.length < 3 ? `Draw around ${drawWhat.startsWith('the ') ? drawWhat : `the ${drawWhat}`}: tap its corners` : 'Tap the first point, or Done';
  const finishPolygon = () => {
    if (!canFinish) return;
    const rounded = points.map(([x, y]) => [Math.round(x), Math.round(y)] as [number, number]);
    if (editArea) {
      useStore.getState().updateDrawn(editArea, drawTool === 'brush' ? { strokes } : { polygon: rounded });
      return;
    }
    const n = drawn.length + 1;
    const dc = useStore.getState().drawCat;
    const meta = { id: `area-${n}`, label: dc ? `${dc.name} ${drawn.filter((d) => d.cat === dc.id).length + 1}` : `Drawn area ${n}`, cat: dc?.id };
    useStore.getState().setDrawCat(null);
    if (drawTool === 'brush') addDrawn({ ...meta, strokes });
    else addDrawn({ ...meta, polygon: rounded });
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
    const r = reshape.current;
    if (r) {
      reshape.current = null;
      if (!r.moved && r.kind === 'point' && !r.insert && r.i === 0) finishPolygon();   // a tap on the first corner closes the outline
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
      if (moving) return;
      if (points.length >= 3) {
        const [fx, fy] = points[0];
        if (Math.hypot(fx - x, (fy - y) * ky) * scale < 22) return finishPolygon();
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
  const onCancel = (e: React.PointerEvent) => { fingers.current.delete(e.pointerId); if (fingers.current.size < 2) pinch.current = null; drag.current = null; reshape.current = null; };
  const showCompare = compare;
  const cut = Math.min(1, Math.max(0, (slider * fw - view.px) / (W * scale)));
  // the room's own pictures (canvas, original, drawings) are W x H; in a world of another shape they stretch to it like the
  // picture on top (.shot is 100% x 100%; preserveAspectRatio none on the drawings)

  return (
    <div ref={wrapRef} className={`stage${drawMode ? ' drawing' : ''}`} data-testid="stage" data-pan={canPan ? '1' : undefined}>
      <div
        ref={frameRef}
        className="frame"
        style={{ left: fit.x, top: fit.y, width: fw, height: fh, visibility: fit.scale ? 'visible' : 'hidden' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onCancel}
        onWheel={onWheel}
        // keyboard focus must never scroll the photo inside its frame
        onScroll={(e) => { e.currentTarget.scrollLeft = 0; e.currentTarget.scrollTop = 0; }}
      >
        <div className="world" style={{ width: W, height: Hd, transform: `translate(${view.px}px, ${view.py}px) scale(${scale})` }}>
          <canvas ref={canvasRef} width={W} height={H} className="shot" data-testid="composite" aria-label={`${room.name} photo`} />
          <canvas ref={fadeRef} width={W} height={H} className="shot fade-old" aria-hidden="true" />
          {/* DISABLED: look-shot-stretched — was: {lookShot && (!drawMode || verShot) && !compare && <img src={lookShot} className="shot look-shot" … />} (stretched into W x H) */}
          {showLook && lookShot && <img src={lookShot} className="shot look-shot" alt={verShot ? 'AI picture' : 'Ready look'} draggable={false} data-testid="look-shot"
            ref={(i) => { if (i?.complete && i.naturalWidth && (lookAr?.src !== lookShot)) setLookAr({ src: lookShot, ar: i.naturalWidth / i.naturalHeight }); }}
            onLoad={(e) => { const i = e.currentTarget; if (i.naturalWidth && i.naturalHeight) setLookAr({ src: lookShot, ar: i.naturalWidth / i.naturalHeight }); }} />}
          {showCompare && (
            <img src={assets.photo.src} className="shot before" alt="Original photo" style={{ clipPath: `inset(0 ${(1 - cut) * 100}% 0 0)` }} draggable={false} />
          )}
          {drawMode && drawTool === 'brush' && (strokes.length > 0 || cur) && (
            <svg className="draw-svg" width={W} height={Hd} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" data-testid="brush-preview">
              <g className="brush-strokes">
                {[...strokes, ...(cur ? [cur] : [])].map((st, i) => (
                  <polyline key={i} points={st.points.map((p) => p.join(',')).join(' ')} style={{ strokeWidth: st.r * 2 }} />
                ))}
              </g>
            </svg>
          )}
          {drawMode && drawTool === 'outline' && points.length > 0 && (
            <svg className="draw-svg" width={W} height={Hd} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
              <polygon points={points.map((p) => p.join(',')).join(' ')} style={{ strokeWidth: 2 / scale }} />
              {middles.map(([x, y], i) => <circle key={`m${i}`} cx={x} cy={y} r={4 / scale} className="mid" style={{ strokeWidth: 1.5 / scale }} />)}
              {points.map(([x, y], i) => (
                <circle key={i} cx={x} cy={y} r={(i === 0 ? 8 : 6) / scale} className={i === 0 ? 'first' : ''} style={{ strokeWidth: 2 / scale }} />
              ))}
            </svg>
          )}
        </div>
        {plain && aiRun && !aiRun.queued && aiRun.vid === curVid && !aiShot && !drawMode && !compare && (
          <div className="making-design" role="status" aria-live="polite" data-testid="making-design">
            <b>Making your design…</b>
            <span>{aiRun.total} {aiRun.total === 1 ? 'change' : 'changes'} · about half a minute</span>
            <i aria-hidden="true"><em /></i>
          </div>
        )}
        {offlineNote && !aiShot && !drawMode && !compare && !selectedId && (
          <div className="making-design offline-note" role="status" data-testid="offline-note"><b>Preview needs internet; your choices are saved</b></div>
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
      {/* the AI picture at its own shape: whole (contain) and centred in the stage. It used to sit in the room photo's
          W x H box at 100% x 100% (stretched when its shape differs) and, on phones, in the fill-the-height fit (cropped). */}
      {aiShot && !drawMode && !selectedId && !compare && (
        <button type="button" className={`ai-view${fresh.current ? ' reveal' : ''}`} onAnimationEnd={(e) => { if (e.animationName === 'ai-sweep') { fresh.current = false; e.currentTarget.classList.remove('reveal'); } }} onClick={() => setBig(aiShot)} aria-label="Open the AI picture full screen" data-testid="ai-view">
          <img key={aiShot} src={aiShot} className="ai-shot" alt="AI picture" draggable={false} data-testid="ai-shot" />
        </button>
      )}
      {big && <Lightbox src={big} onClose={() => setBig(null)} />}
      {drawMode && (
        <div className="draw-help" data-testid="draw-help">
          <div className="seg" role="group" aria-label="Drawing tool">
            {/* a saved area keeps the tool it was made with */}
            <button className={drawTool === 'outline' ? 'active' : ''} aria-pressed={drawTool === 'outline'} disabled={!!editArea && drawTool !== 'outline'} onClick={() => setDrawTool('outline')} data-testid="tool-outline">Outline</button>
            <button className={drawTool === 'brush' ? 'active' : ''} aria-pressed={drawTool === 'brush'} disabled={!!editArea && drawTool !== 'brush'} onClick={() => setDrawTool('brush')} data-testid="tool-brush">Brush</button>
          </div>
          {drawTool === 'brush' && (
            <label className="brush-size">
              <span className="sr-only">Brush size</span>
              <input type="range" min={12} max={96} step={2} value={brush} onChange={(e) => setBrush(Number(e.target.value))} aria-label="Brush size" />
            </label>
          )}
          <button className="pill" onClick={() => (drawTool === 'brush' ? setStrokes((st) => st.slice(0, -1)) : setPoints((p) => p.slice(0, -1)))} disabled={drawTool === 'brush' ? !strokes.length : !points.length}>Back</button>
          <button className="pill primary" onClick={finishPolygon} disabled={!canFinish} data-testid="draw-done">Done</button>
          <button className="icon-btn draw-close" onClick={() => { setDrawMode(false); if (editArea) select(editArea); }} aria-label="Stop drawing" data-testid="draw-cancel">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
          </button>
        </div>
      )}
      {drawMode && <div className="draw-tip" data-testid="draw-tip" role="status">{drawTip}</div>}
      {drawMode && hasShape && (
        <div className="draw-adjust" role="group" aria-label="Move and resize" data-testid="draw-adjust">
          <button className={`pill${moving ? ' active' : ''}`} aria-pressed={moving} onClick={() => setMoving((m) => !m)} data-testid="draw-move">Move</button>
          <button className="pill" onClick={() => resize(1 / 1.1)} data-testid="draw-smaller">− Smaller</button>
          <button className="pill" onClick={() => resize(1.1)} data-testid="draw-bigger">+ Bigger</button>
        </div>
      )}
      {!drawMode && !compare && isCustom(room.id) && !drawn.length && (
        <div className="draw-hint" data-testid="draw-hint">
          <span>Tap a category below, then draw around it</span>
        </div>
      )}
    </div>
  );
}
