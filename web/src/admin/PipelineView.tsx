// Room pipeline view, one row per object:
// Photo + mask -> Product -> Generated option (model, cost, status) -> Approved.
// The star approves an option for visitors; Redo asks the server to generate it again.
import type { Edge } from '@xyflow/react';
import { useEffect, useMemo, useState } from 'react';
import type { Dataset, Product, Room, RoomOption } from '../types';
import { api, savedMessage } from './api';
import { Canvas } from './Canvas';
import { NODE_W, type CardNode } from './Card';
import { packBlocks } from './layout';

const STRIP = { room: '#A78BFA', product: '#4C8DF6', option: '#F2A541', approved: '#86BA3A' };
const webPath = (p: string) => p.replace(/\.png$/, '.webp');

function loadImg(src: string) {
  return new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error(src));
    i.src = src;
  });
}

/** Thumbnails drawn from the website's own files: photo crop with the mask tinted, and with each option in place. */
async function makeThumbs(room: Room): Promise<Record<string, string>> {
  const base = `/studio/rooms/${room.id}`;
  const photo = await loadImg(`${base}/photo.webp`);
  const out: Record<string, string> = {};
  const W = 240, H = 150;
  await Promise.all(room.objects.map(async (o) => {
    const [x, y, w, h] = o.bbox;
    const aspect = W / H;
    let cw = Math.max(w * 1.2, h * 1.2 * aspect), ch = cw / aspect;
    const [RW, RH] = room.size;
    if (cw > RW) { cw = RW; ch = cw / aspect; }
    if (ch > RH) { ch = RH; cw = ch * aspect; }
    const sx = Math.min(RW - cw, Math.max(0, x + w / 2 - cw / 2));
    const sy = Math.min(RH - ch, Math.max(0, y + h / 2 - ch / 2));
    const k = W / cw;
    const canvas = () => { const c = document.createElement('canvas'); c.width = W * 2; c.height = H * 2; const g = c.getContext('2d')!; g.scale(2, 2); g.drawImage(photo, sx, sy, cw, ch, 0, 0, W, H); return { c, g }; };
    // mask: tint the object red over a dimmed photo
    try {
      const mask = await loadImg(`${base}/${o.mask}`);
      const { c, g } = canvas();
      g.fillStyle = 'rgba(14,15,18,0.45)';
      g.fillRect(0, 0, W, H);
      const tint = document.createElement('canvas');
      tint.width = mask.width; tint.height = mask.height;
      const tg = tint.getContext('2d')!;
      tg.drawImage(mask, 0, 0);
      const px = tg.getImageData(0, 0, tint.width, tint.height);
      for (let i = 0; i < px.data.length; i += 4) { const on = px.data[i] > 127; px.data[i] = 232; px.data[i + 1] = 73; px.data[i + 2] = 51; px.data[i + 3] = on ? 150 : 0; }
      tg.putImageData(px, 0, 0);
      g.drawImage(tint, sx, sy, cw, ch, 0, 0, W, H);
      out[`mask:${o.id}`] = c.toDataURL('image/jpeg', 0.8);
    } catch { /* no thumbnail */ }
    await Promise.all(o.options.map(async (opt) => {
      try {
        const patch = await loadImg(`${base}/${webPath(opt.patch)}`);
        const { c, g } = canvas();
        g.drawImage(patch, (x - sx) * k, (y - sy) * k, w * k, h * k);
        out[`opt:${o.id}/${opt.product}`] = c.toDataURL('image/jpeg', 0.8);
      } catch { /* no thumbnail */ }
    }));
  }));
  return out;
}

type Local = Record<string, { status: 'generating' | 'failed'; message?: string }>;

export function PipelineView({ dataset, notify }: { dataset: Dataset; notify(m: string, ok?: boolean): void }) {
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [roomId, setRoomId] = useState<string>('');
  const [thumbs, setThumbs] = useState<Record<string, Record<string, string>>>({});
  const [local, setLocal] = useState<Local>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    api.rooms().then((r) => { setRooms(r.rooms); setProducts(r.products); setRoomId(r.rooms[0]?.id ?? ''); }).catch((e) => notify(e.message));
  }, [notify]);
  const room = rooms?.find((r) => r.id === roomId);
  useEffect(() => {
    if (!room || thumbs[room.id]) return;
    makeThumbs(room).then((t) => setThumbs((m) => ({ ...m, [room.id]: t })));
  }, [room, thumbs]);

  const typeName = (oid: string) => {
    const tid = dataset.objectMap[roomId]?.[oid];
    for (const c of dataset.categories) for (const t of [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)]) if (t.id === tid) return t.name;
    return 'Not mapped';
  };

  const setApproved = async (objectId: string, opt: RoomOption, approved: boolean) => {
    const key = `${objectId}/${opt.product}`;
    setBusy(key);
    try {
      const r = await api.approve(roomId, objectId, opt.product, approved);
      setRooms((rs) => rs!.map((rm) => rm.id !== roomId ? rm : {
        ...rm,
        objects: rm.objects.map((o) => o.id !== objectId ? o : { ...o, options: o.options.map((x) => (x.product === opt.product ? { ...x, approved } : x)) }),
      }));
      notify(`${approved ? 'Approved' : 'Removed from visitors'}. ${savedMessage(r.storage)}`, true);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const redo = async (objectId: string, opt: RoomOption) => {
    const key = `${objectId}/${opt.product}`;
    setLocal((l) => ({ ...l, [key]: { status: 'generating' } }));
    try {
      await api.generate(roomId, objectId, opt.product);
      setLocal((l) => { const n = { ...l }; delete n[key]; return n; });
    } catch (e) {
      setLocal((l) => ({ ...l, [key]: { status: 'failed', message: (e as Error).message } }));
      notify((e as Error).message);
    }
  };

  const { nodes, edges, first } = useMemo(() => {
    let nodes: CardNode[] = [];
    let edges: Edge[] = [];
    const blocks: { nodes: CardNode[]; edges: Edge[] }[] = [];
    if (!room) return { nodes, edges, first: [] };
    const t = thumbs[room.id] ?? {};
    for (const o of room.objects) {
      nodes = [];
      edges = [];
      blocks.push({ nodes, edges });
      const rid = `room:${o.id}`;
      nodes.push({
        id: rid, type: 'card', position: { x: 0, y: 0 },
        data: {
          strip: STRIP.room, badge: 'ROOM', badge2: 'MASK', inputs: false, title: o.label,
          subtitle: `${typeName(o.id)} · ${o.bbox[2]} × ${o.bbox[3]} px`,
          thumb: t[`mask:${o.id}`] ? <img src={t[`mask:${o.id}`]} alt="" /> : <div className="thumb-wait" />,
        },
      });
      const approved = o.options.filter((x) => x.approved !== false);
      const aid = `ok:${o.id}`;
      for (const opt of o.options) {
        const p = products.find((x) => x.id === opt.product);
        const key = `${o.id}/${opt.product}`;
        const pid = `prod:${key}`, gid = `gen:${key}`;
        const mine = local[key] as Local[string] | undefined;
        const st = mine?.status ?? opt.status ?? 'ready';
        const isOk = opt.approved !== false;
        const canStar = isOk || st === 'ready';
        nodes.push({
          id: pid, type: 'card', position: { x: 0, y: 0 },
          data: { strip: STRIP.product, badge: 'PRODUCT', title: p?.name ?? opt.product, subtitle: `${typeName(o.id)} · ${p?.size ?? ''}` },
        });
        nodes.push({
          id: gid, type: 'card', position: { x: 0, y: 0 },
          data: {
            strip: STRIP.option, badge: 'OPTION', title: p?.name ?? opt.product,
            subtitle: `${opt.model ?? 'Unknown model'} · $${(opt.costUsd ?? 0).toFixed(2)} per image`,
            thumb: t[`opt:${key}`] ? <img src={t[`opt:${key}`]} alt="" className={st === 'generating' ? 'pulse-off' : ''} /> : <div className="thumb-wait" />,
            body: (
              <div className="node-actions">
                <span className={`status-pill ${st}`} title={local[key]?.message}>{st === 'generating' ? 'Generating' : st === 'failed' ? 'Failed' : 'Ready'}</span>
                <button
                  className={`star nodrag${isOk ? ' on' : ''}`}
                  onClick={(e) => { e.stopPropagation(); setApproved(o.id, opt, !isOk); }}
                  disabled={busy === key || !canStar}
                  aria-label={isOk ? 'Approved. Click to remove from visitors' : 'Approve for visitors'}
                  aria-pressed={isOk}
                  data-testid={`star-${key}`}
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" /></svg>
                </button>
                <button className="abtn small nodrag" onClick={(e) => { e.stopPropagation(); redo(o.id, opt); }} disabled={st === 'generating'} data-testid={`redo-${key}`}>Redo</button>
              </div>
            ),
          },
        });
        edges.push({ id: `${rid}->${pid}`, source: rid, target: pid });
        edges.push({ id: `${pid}->${gid}`, source: pid, target: gid });
        edges.push({ id: `${gid}->${aid}`, source: gid, target: aid, style: isOk ? { stroke: '#86BA3A', strokeWidth: 1.5 } : { stroke: '#4A4E58', strokeDasharray: '4 4', opacity: 0.6 } });
      }
      nodes.push({
        id: aid, type: 'card', position: { x: 0, y: 0 },
        data: {
          strip: STRIP.approved, badge: '★ APPROVED', outputs: false,
          title: `${approved.length} of ${o.options.length} approved`,
          subtitle: approved.length ? 'Shown to visitors' : 'Visitors see no ready options',
          body: <div className="approved-thumbs">{approved.map((x) => t[`opt:${o.id}/${x.product}`] && <img key={x.product} src={t[`opt:${o.id}/${x.product}`]} alt="" />)}</div>,
        },
      });
    }
    const h = (n: CardNode) => (n.id.startsWith('gen:') ? 282 : n.id.startsWith('room:') ? 210 : n.id.startsWith('ok:') ? 130 : 84);
    return {
      nodes: packBlocks(blocks, (n) => ({ w: NODE_W, h: h(n) }), 2, { node: 16, rank: 70, block: 72 }),
      edges: blocks.flatMap((b) => b.edges),
      first: (blocks[0]?.nodes ?? []).map((n) => ({ id: n.id })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, thumbs, products, local, busy, dataset]);

  if (!rooms) return <div className="view center">Loading rooms</div>;
  return (
    <div className="view">
      <Canvas key={roomId} nodes={nodes} edges={edges} first={first} testId="pipeline-canvas">
        <div className="canvas-bar">
          {rooms.map((r) => (
            <button key={r.id} className={`abtn${r.id === roomId ? ' active' : ''}`} onClick={() => setRoomId(r.id)} data-testid={`pipe-room-${r.id}`}>{r.name}</button>
          ))}
          <span className="status">Star an option to show it to visitors. Redo generates it again.</span>
        </div>
      </Canvas>
    </div>
  );
}
