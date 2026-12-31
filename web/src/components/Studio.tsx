// The room screen (markup and classes from eyeconic360-mobile-prototype.html): header, versions row, the photo with
// Compare / Describe a change, "Your designs", and the category bar. Popups: compare (full screen), describe a change,
// your designs, your rooms, and finish (QR, WhatsApp, copy link, new visitor).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import qrcode from 'qrcode-generator';
import { SmallImg } from './SmallImg';
import { choiceThumb, fullLine, hasUploads, shortChoice, slotChanges, type StudioData, isMultiCategory, typesOf } from '../data';
import { encodeDesign } from '../link';
import { DATA, loadImage, type RoomAssets } from '../loader';
import { layerSpecs } from '../layers';
import { loadLooks, lookImage } from '../looks';
import { restyleOf } from '../../db/restyle.mjs';
import { themeAreas, themeItems } from '../themeItems';
import { composite } from '../render/compositor';
import { aiStatus, /* DISABLED: compare-on-room — was: generate as makeAiPicture, */ generateCompare as makeComparePicture, keepCompared, hasPhoto, quickJpeg, saveOriginal, refreshPictures, startAi, toAreaPicks, toPicks, limitHit, type AiJob } from '../aiClient';
import { CompareShots, optionLabel } from './CompareShots';
import { /* DISABLED: compare-keep-one — was: keepCandidate, */ saveCandidates, type Candidate } from '../compareClient';
import { firstName, isCustom, useStore, type Compared, type Version } from '../store';
import type { Choice, DataCategory } from '../types';
import { AiSheet } from './AiSheet';
import { History, useHistoryThumbs } from './History';
import { takeHistoryNext } from '../historyFlag';
// DISABLED: dock-icon-by-name — the dock now picks a distinct icon per category id (CategoryIcon). Was: import { LineIcon } from './CategoryBar';
import { CategoryIcon } from './CategoryBar';
import { Ic, roomLabel } from './Flow';
// DISABLED: Design kit PDF — the Finish sheet's "Design kit (PDF)" button is off (kit/KitButtons.tsx is kept as it is)
// import { KitButtons } from '../kit/KitButtons';
import { BudgetPick, SizePick } from './Budget';
import { roomSizeLine, sizeKindOf } from '../roomSize';
import { tierName } from '../tier';
import { StaffLogo, StaffMenu } from './Staff';
import { isClient, isGuest, loadQuota, useAuth } from '../auth';
import { GuestOut, guestLeftLine } from './GuestOut';
import { useStaff } from '../staff';
import logoSvg from '../../public/brand/360eye-logo.svg?raw';
import { designLines, designTitle, makeDesignImage, shownPicture } from '../designImage';

/** "Floor" or "Sofa" for an object; the drawn area's own label. */
export function nameOf(data: StudioData, assets: RoomAssets, objectId: string, drawnLabel?: string) {
  const o = assets.room.objects.find((x) => x.id === objectId);
  if (!o) return drawnLabel ?? 'Drawn area';
  const c = data.categoryOf(assets.room.id, objectId);
  return ['floor', 'wall', 'ceiling'].includes(c?.id ?? '') ? c!.name : o.label;
}

/** Picture of a choice: an image, or a plain colour. */
export function ChoicePic({ c, data, own, size = 46 }: { c?: Choice; data: StudioData; own?: string; size?: number }) {
  const t = choiceThumb(c, data, own);
  if (!t.src) return <span className="hexpic" style={{ background: t.hex ?? 'var(--surface2)' }} aria-hidden="true" />;
  // the variant's picture in another colour: the chosen colour as a chip on it (as in the design kit)
  if (t.chip) return <span className="cpic" data-chip={t.hex}><SmallImg src={t.src} size={size} alt="" /><i className="cchip" style={{ background: t.hex }} /></span>;
  return <SmallImg src={t.src} size={size} alt="" />;
}

const BRAND = '360Eye';
const key = (c: Record<string, Choice> | undefined) => JSON.stringify(Object.keys(c ?? {}).sort().map((k) => [k, c![k]]));

/** Closing animation, then the change (the prototype's closeOut: 230 ms). */
function useCloser() {
  const [out, setOut] = useState(false);
  const close = (then: () => void) => { setOut(true); window.setTimeout(() => { then(); setOut(false); }, 230); };
  return { out, close };
}

type Ov = null | 'prompt' | 'all' | 'compare' | 'exit' | 'rooms' | 'leave' | 'ai' | 'mark' | 'history' | 'size' | 'budget' | 'cmpres';
const NO_AI: import('../aiClient').AiGen[] = [];
const MODEL_NAMES: Record<string, string> = { muse: 'Meta Muse', 'nano-banana-2': 'Nano Banana 2' };

/** Header while the room is still loading. */
export function RoomTop({ title, img }: { title: string; img?: string }) {
  const s = useStore();
  return (
    <div className="top">
      <button className="ib" onClick={() => s.go(s.lead ? (isCustom(s.roomId) ? 'how' : 'setup') : 'details')} aria-label="Back" data-testid="back"><Ic n="back" /></button>
      <span className="title">{img && <img src={img} alt="" />}<span>{title}</span></span>
      <span style={{ width: 38 }} />
    </div>
  );
}

export function RoomScreen({ assets, data, rooms, stage, editor }: { assets: RoomAssets; data: StudioData; rooms: { id: string; name: string }[]; stage: ReactNode; editor: ReactNode }) {
  const room = assets.room;
  const roomId = room.id;
  const s = useStore();
  const choices = s.choices[roomId] ?? {};
  const requests = s.requests[roomId] ?? [];
  const drawn = s.drawn[roomId] ?? [];
  const versions: Version[] = s.versions[roomId] ?? [{ label: 'Original', choices: {} }];
  const cur = Math.min(s.verCur[roomId] ?? 0, versions.length - 1);
  const dirty = key(choices) !== key(versions[cur]?.choices);
  const aiList = s.ai[roomId] ?? NO_AI;
  const viewing = s.viewAi?.roomId === roomId ? s.viewAi.version : null;
  const staff = useStaff();   // staff only: the top-right "Finish visit" (new visitor) button
  const client = isClient(useAuth((st) => st.user));
  const aiChanges = viewing != null ? (aiList.find((g) => g.version === viewing)?.changes ?? []) : null;   // what made the AI picture on show
  // pictures are called by their version (V2, V3…), never by the server's own count of every picture made for this room
  const viewingAt = viewing == null ? -1 : versions.findIndex((v) => v.ai === `ai${viewing}`);
  const viewingName = viewingAt < 0 ? 'AI picture' : `V${viewingAt + 1}`;
  const [ov, setOv] = useState<Ov>(null);
  const [markCat, setMarkCat] = useState<DataCategory | null>(null);
  const [group, setGroup] = useState<'primary' | 'secondary'>('primary');   // the category bar of a workspace with a Temple category
  const { out, close } = useCloser();
  useHistoryThumbs(assets, data);
  // A saved design opened from "Your earlier work": all its AI pictures become versions and the newest one is on show (no
  // sheet asking which version); with no picture, the newest version. (The pictures may arrive a moment after the room, so
  // this looks a moment later.)
  useEffect(() => {
    if (!takeHistoryNext()) return;
    window.setTimeout(() => {
      if (useStore.getState().roomId !== roomId) return;
      useStore.getState().adoptPictures(roomId);
      const st = useStore.getState(), vs = st.versions[roomId] ?? [];
      const no = (v: Version) => (v.ai ? Number(v.ai.slice(2)) : 0);
      const at = vs.reduce((best, v, i) => (no(v) >= no(vs[best]) ? i : best), 0);   // newest AI picture, else the last version
      if (at > 0) { st.openVersion(at); st.setViewAi(roomId, no(vs[at]) || null); }
    }, 150);
  }, [roomId]);
  const [draft, setDraft] = useState('');
  const custom = isCustom(roomId);
  const editing = !!(s.selectedId || s.chooser);
  const myRooms = s.rooms.filter((r) => isCustom(r.id));
  const mine = firstOf(s.lead?.name) ? `${firstOf(s.lead?.name)}’s designs` : 'Your designs';
  // Small / Medium / Large of this room (default Medium) with its feet and metres
  const roomName = rooms.find((r) => r.id === roomId)?.name ?? (custom ? 'Your photo' : room.name);
  const roomSize = s.roomSizes[roomId] ?? 'Medium';
  const sizeLine = roomSizeLine(roomId, roomName, roomSize);

  // first visit (a design link, or after a reload): V1 is the original photo; a design from a link is V2
  useEffect(() => {
    const st = useStore.getState();
    if (st.versions[roomId]) return;
    const now = st.choices[roomId] ?? {};
    const list: Version[] = [{ label: 'Original', choices: {} }, ...(Object.keys(now).length ? [{ label: 'Your design', choices: { ...now } }] : [])];
    useStore.setState((x) => ({ versions: { ...x.versions, [roomId]: list }, verCur: { ...x.verCur, [roomId]: list.length - 1 } }));
  }, [roomId]);
  // edits, removals and cancels are pending changes on top of the current version; only Generate preview makes a version
  const base = versions[cur]?.choices ?? {};
  const pending = [...new Set([...Object.keys(choices), ...Object.keys(base)])].filter((k) => JSON.stringify(choices[k]) !== JSON.stringify(base[k])).length;
  // Generate preview: the quick (instant, on-device) preview is ALWAYS made first and saved as ONE new version, built on the
  // version on show (its choices + the pending changes). Only when the admin switched "AI previews" on does the AI then make
  // each change in the background ("AI · 2 of 5 changes"); its picture is linked to that version and swapped in when ready.
  // Switch off (default), offline with the switch off, or no AI here: quick preview only, no AI request at all.
  const [busy, setBusy] = useState(false);
  // Compare: one category holds 2-3 options -> Generate makes one AI picture per option (each with every other choice)
  const cmpSet = s.compareSet && s.compareSet.roomId === roomId && s.compareSet.options.length > 1 ? s.compareSet : null;
  const cmpRun = s.cmpRun && s.cmpRun.roomId === roomId ? s.cmpRun : null;
  // GUEST ACCESS: free AI designs left (server count, refreshed whenever a picture starts or ends); none left = the Call /
  // WhatsApp card instead of Generate; a compare may not ask for more pictures than are left
  const guest = isGuest(useAuth((st) => st.user));
  const quota = useAuth((st) => st.quota);
  const runKey = `${s.aiRun[roomId]?.vid ?? ''}|${cmpRun?.shots.map((x) => x.status).join(',') ?? ''}`;
  useEffect(() => { if (guest) void loadQuota(); }, [guest, runKey]);
  const guestLeft = guest && quota?.limited && quota.left != null ? quota.left : null;
  const guestOut = guestLeft === 0;
  const guestTooMany = guestLeft != null && !!cmpSet && cmpSet.options.length > guestLeft;
  /** request = words typed in "Describe a change": enough on their own to make a picture */
  const generate = async (request = '') => {
    if (guestOut) return;
    if (guestTooMany) { s.notify(`You have ${guestLeftLine(guestLeft!).replace(' left', '')} left: compare up to ${guestLeft} ${guestLeft === 1 ? 'option' : 'options'}.`); return; }
    if (cmpSet) { if (!busy) await generateCompare(); return; }
    if ((!pending && !request) || busy) return;
    const version = versions[cur];
    if (version?.id && s.aiRun[roomId]?.vid === version.id) { s.notify('Please wait for this picture to finish first.'); return; }
    // a moved or resized area is made again from the photo: the earlier picture still has it in the old place
    const moved = Object.keys(choices).some((k) => base[k] && choices[k]?.shape !== base[k]?.shape);
    // edit the earlier AI picture only when THIS room really has it (a design reopened with its photo picked again lives in a new
    // server room that has none: then the new picture is made from the photo with the version's choices, not refused with a 400)
    const hasPic = (k?: string) => !!k && (useStore.getState().ai[roomId] ?? []).some((g) => `ai${g.version}` === k && g.resultUrl);
    const from = moved ? undefined : [version?.ai, version?.from].find(hasPic);
    if (from) { await editPicture(from, request); return; }
    setBusy(true);
    const input = aiInput();                    // the whole new version: base choices + pending changes
    let picks: AiJob['picks'] = input.picks, note = input.note;
    if (request) {
      // words alone are a change of the whole picture; with other changes they go along as the note
      if (!pending) picks = [...picks.slice(0, 7), requestPick(request)];
      else note = [request, note].filter(Boolean).join('; ').slice(0, 300);
    }
    let quick = '';
    try { quick = await shotOf(assets, data, choices, drawn); } catch { /* the version is saved anyway */ }
    useStore.getState().generateVersion('');
    setBusy(false);
    const list = useStore.getState().versions[roomId] ?? [];
    const vid = list[list.length - 1]?.id ?? '';
    s.notify(`Saved as V${list.length}`);
    void sendToAi(vid, list.length, picks, note, quick).then(() => {
      if (request && useStore.getState().aiFailed[vid] && !limitHit.has(vid)) useStore.getState().notify('Could not make this picture. Please try again.');
    });
  };
  const requestPick = (text: string) => ({ area: { label: 'Your request', whole: true }, request: text });
  /** Editing a version the AI made: the next picture is made from THAT picture, with only the new changes and their
   *  product pictures. Never from the original, so everything already in the picture stays. */
  const editPicture = async (from: string, request = '') => {
    const input = aiInput(), { keys } = input;
    let { picks, note } = input;
    const changedNow: AiJob['picks'] = picks.filter((_, i) => JSON.stringify(choices[keys[i]!]) !== JSON.stringify(base[keys[i]!]));
    // the earlier requests are already in that picture: only the new words are sent
    if (request) { note = ''; changedNow.splice(7); changedNow.push(requestPick(request)); }
    if (!changedNow.length) { s.notify('Pick a new product to change this picture. To remove changes, go back to V1.'); return; }
    if (!navigator.onLine || !(await aiStatus()).on) { s.notify('AI previews are off, so this picture cannot be changed now.'); return; }
    useStore.getState().generateVersion('');
    useStore.setState((x) => { const l = [...(x.versions[roomId] ?? [])]; l[l.length - 1] = { ...l[l.length - 1], from }; return { versions: { ...x.versions, [roomId]: l } }; });
    const list = useStore.getState().versions[roomId] ?? [];
    const vid = list[list.length - 1]?.id ?? '';
    s.notify(`Saved as V${list.length}`);
    await sendToAi(vid, list.length, changedNow, note, '', Number(from.slice(2)));
    if (useStore.getState().aiFailed[vid] && !limitHit.has(vid)) useStore.getState().notify('Could not make this change. Please try again.');
  };
  /** Compare: one AI picture per option, made with the existing generate call ONCE PER OPTION, all started at once (the
   *  server's queue limits how many run together; each call counts against the limits and cost on its own). Each picture
   *  shows as soon as its own call is done. The pictures are not versions: "Keep this" makes one the next version. */
  const generateCompare = async () => {
    const set = cmpSet;
    const lead = useStore.getState().lead;
    if (!set || !lead) return;
    if (s.aiRun[roomId] || cmpRun?.shots.some((x) => x.status === 'running' || x.status === 'waiting')) { s.notify('Please wait for the pictures being made to finish first.'); return; }
    if (!navigator.onLine) { s.notify('You are offline. Comparing needs the AI, please try again when you are back online.'); return; }
    if (!(await aiStatus()).on) { s.notify('AI previews are off, so the options cannot be compared as pictures.'); return; }
    setBusy(true);
    const version = versions[cur];
    const from = version?.ai ?? version?.from;    // an AI version on show: each picture is made from THAT picture
    const shots = set.options.map((choice) => {
      const ch = { ...choices, [set.objectId]: choice };
      const { picks, keys } = aiInput(ch);
      // from an AI picture: only what changed against it (as editPicture), else the whole design
      const sendPicks = from ? picks.filter((_, i) => JSON.stringify(ch[keys[i]!]) !== JSON.stringify(base[keys[i]!])) : picks;
      return { choice, status: 'waiting' as const, picks: sendPicks };
    });
    useStore.setState({ cmpRun: { roomId, objectId: set.objectId, cat: set.cat, shots } });
    setBusy(false);
    setOv('cmpres');
    // an own photo with no copy on the server: send it once, before the parallel calls (each would try otherwise)
    if (custom && !hasPhoto(lead.id, roomId)) {
      try { const blob = await (await fetch(assets.photo.src)).blob(); await saveOriginal(lead, new File([blob], 'photo.png', { type: blob.type || 'image/png' }), roomId); } catch { /* each picture then fails with a reason */ }
    }
    // DISABLED: compare-sequential — one picture after another; replaced by all at once (Promise.all)
    // for (let i = 0; i < shots.length; i++) await makeShot(i);
    await Promise.all(shots.map((_, i) => makeShot(i)));
    await saveRun();
    await keepAll();   // compare keeps all: every picture becomes a version, in order
  };
  /** The compared options to the server (compareClient), once every call has settled; again after a retry (idempotent). */
  const saveRun = async () => {
    const run = useStore.getState().cmpRun;
    if (!run || run.roomId !== roomId) return;
    const items: Candidate[] = run.shots.map((x) => { const l = optionLabel(data, x.choice, own(run.objectId)); return { generationId: x.generationId ?? null, version: x.version, label: l.line, price: l.amount ?? null, choice: x.choice, imageUrl: x.url ?? null }; });
    let setId: string | null = null;
    try { setId = await saveCandidates(roomId, run.cat, items); } catch { /* offline / no server: the pictures stay on screen */ }
    useStore.setState((st) => (st.cmpRun && st.cmpRun.roomId === roomId ? { cmpRun: { ...st.cmpRun, setId: setId ?? st.cmpRun.setId ?? null } } : {}));
  };
  /** One compare picture (also "Try again" on a failed one). */
  const makeShot = async (i: number) => {
    const st = useStore.getState(), run = st.cmpRun, lead = st.lead;
    const shot = run?.shots[i];
    if (!run || !shot || !lead || run.roomId !== roomId) return;
    if (!shot.picks?.length) { st.setCmpShot(i, { status: 'failed', error: 'Nothing new to show for this option.' }); return; }
    st.setCmpShot(i, { status: 'running', error: undefined });
    try {
      // an own photo with no copy on the server yet: send it first (as sendToAi)
      if (custom && !hasPhoto(lead.id, roomId)) {
        const blob = await (await fetch(assets.photo.src)).blob();
        await saveOriginal(lead, new File([blob], 'photo.png', { type: blob.type || 'image/png' }), roomId);
        if (!hasPhoto(lead.id, roomId)) throw new Error('We could not save your photo yet. Please try again.');
      }
      const version = versions[cur];
      const from = version?.ai ?? version?.from;
      let q = '';
      if (!from) { try { q = await quickJpeg(await shotOf(assets, data, { ...choices, [run.objectId]: shot.choice }, drawn), 1600); } catch { /* the AI works without it */ } }
      const { model } = await aiStatus();
      const { note } = aiInput({ ...choices, [run.objectId]: shot.choice });
      // DISABLED: compare-on-room — the room's own generate call (Meet's engine makes one picture per room at a time, so
      // 3 at once were refused); replaced by a hidden room copy per option (api/compare.ts run). Was:
      // const g = await makeAiPicture(lead, roomId, shot.picks as AiJob['picks'], note, model, undefined, q || undefined, from ? Number(from.slice(2)) : undefined);
      const g = await makeComparePicture(lead, roomId, shot.picks as AiJob['picks'], note, model, (w) => { if (w.progress) useStore.getState().setCmpShot(i, { progress: w.progress }); }, q || undefined, from ? Number(from.slice(2)) : undefined);
      useStore.getState().setCmpShot(i, { status: 'done', url: g.resultUrl ?? undefined, version: g.version, generationId: g.id });
      // was: void refreshPictures(lead, roomId);   (the picture is not a version of the room until "Keep this")
    } catch (e) {
      useStore.getState().setCmpShot(i, { status: 'failed', error: (e as Error)?.message || 'Could not make this picture.' });
    }
  };
  // DISABLED: compare-keep-one — "Keep this" saved ONE compared picture as the next version and dropped the others;
  // replaced by keepAll below (every picture becomes a version, in order). Was:
  // /** "Keep this": that option becomes the category's single choice and its picture the next version; the rest are dropped. */
  // const keepShot = async (i: number) => {
  //   const st = useStore.getState(), run = st.cmpRun, lead = st.lead;
  //   const shot = run?.shots[i];
  //   if (!run || !shot || shot.status !== 'done' || shot.version == null || !lead || !shot.generationId) return;
  //   // the server first: the picture becomes the room's next AI version (its number differs from the copy's)
  //   let aiV: number;
  //   try { aiV = await keepCompared(lead, roomId, shot.generationId, run.setId ?? null, (useStore.getState().versions[roomId] ?? []).length); }
  //   catch (e) { useStore.getState().notify((e as Error)?.message || 'We could not keep this picture. Please try again.'); return; }
  //   st.applyMany({ [run.objectId]: shot.choice }, `${run.objectId}:compare-keep`);
  //   // was: useStore.getState().generateVersion('', `ai${shot.version}`);
  //   useStore.getState().generateVersion('', `ai${aiV}`);
  //   const list = useStore.getState().versions[roomId] ?? [];
  //   const vid = list[list.length - 1]?.id ?? '';
  //   if (vid && shot.picks?.length) useStore.getState().noteSent(roomId, vid, shot.picks);
  //   // the compared options, kept on the version (PDF kit and History list them offline)
  //   const compared: Compared = { setId: run.setId ?? null, category: run.cat, options: run.shots.map((x, j) => { const l = optionLabel(data, x.choice, own(run.objectId)); return { label: l.line, price: l.amount ?? null, imageUrl: x.url ?? null, kept: j === i }; }) };
  //   useStore.setState((x) => ({ versions: { ...x.versions, [roomId]: (x.versions[roomId] ?? []).map((v) => (v.id === vid ? { ...v, compared } : v)) } }));
  //   void keepCandidate(run.setId ?? null, roomId, shot.generationId ?? null, list.length)   /* was: shot.version (the copy's number) */.catch(() => { /* offline: the version is kept anyway */ });
  //   useStore.setState({ compareSet: null, cmpRun: null });
  //   setOv(null);
  //   useStore.getState().notify(`Saved as V${list.length}`);
  //   if (lead) await refreshPictures(lead, roomId);
  //   // was: useStore.getState().setViewAi(roomId, shot.version);
  //   useStore.getState().setViewAi(roomId, aiV);
  // };
  /** Compare keeps all: every done picture becomes a normal version of the room, in order (V2, V3, V4…), each labelled
   *  with its product and built on the version the compare started from; the last one is left selected and on show.
   *  Same save path as the old "Keep this" (POST /api/compare?action=keep, db/compare.mjs promote -> generations.kept_from),
   *  once per picture, one after another so the numbers follow the order. A picture already saved is skipped (a retry). */
  const keepAll = async () => {
    const st0 = useStore.getState(), run = st0.cmpRun, lead = st0.lead;
    if (!run || run.roomId !== roomId || !lead || st0.roomId !== roomId) return;
    const todo = run.shots.map((x, i) => ({ x, i })).filter(({ x }) => x.status === 'done' && x.generationId && x.version != null && x.kept == null);
    if (!todo.length) return;
    // the starting point of every picture: the version on show when compare began (kept on the run for a later retry)
    const baseIdx = run.base ?? st0.verCur[roomId] ?? 0;
    const baseChoices = run.baseChoices ?? { ...(st0.choices[roomId] ?? {}) };
    if (run.base == null) useStore.setState((x) => (x.cmpRun ? { cmpRun: { ...x.cmpRun, base: baseIdx, baseChoices } } : {}));
    let lastAi: number | null = null;
    const saved: number[] = [];
    for (const { x: shot, i } of todo) {
      let aiV: number;
      try { aiV = await keepCompared(lead, roomId, shot.generationId!, run.setId ?? null, (useStore.getState().versions[roomId] ?? []).length); }
      catch (e) { useStore.getState().notify((e as Error)?.message || 'We could not save one of the pictures. Please try again.'); continue; }
      // each version = the starting choices + this option (not the previous compare picture's)
      useStore.setState((x) => ({ verCur: { ...x.verCur, [roomId]: Math.min(baseIdx, Math.max(0, (x.versions[roomId] ?? []).length - 1)) }, choices: { ...x.choices, [roomId]: { ...baseChoices } } }));
      useStore.getState().applyMany({ [run.objectId]: shot.choice }, `${run.objectId}:compare-keep`);
      const label = optionLabel(data, shot.choice, own(run.objectId)).line;
      useStore.getState().generateVersion(label, `ai${aiV}`);
      const list = useStore.getState().versions[roomId] ?? [];
      const vid = list[list.length - 1]?.id ?? '';
      if (vid && shot.picks?.length) useStore.getState().noteSent(roomId, vid, shot.picks);
      // the compared options, kept on each version (PDF kit and History list them offline); kept = this version's option
      const compared: Compared = { setId: run.setId ?? null, category: run.cat, options: run.shots.map((o, j) => { const l = optionLabel(data, o.choice, own(run.objectId)); return { label: l.line, price: l.amount ?? null, imageUrl: o.url ?? null, kept: j === i }; }) };
      useStore.setState((x) => ({ versions: { ...x.versions, [roomId]: (x.versions[roomId] ?? []).map((v) => (v.id === vid ? { ...v, compared } : v)) } }));
      useStore.getState().setCmpShot(i, { kept: list.length });
      saved.push(list.length); lastAi = aiV;
    }
    if (!saved.length) return;
    const after = useStore.getState().cmpRun;
    const allSaved = !!after && after.shots.every((x) => x.kept != null);
    // the compare is over once anything is saved (Generate no longer offers "3 pictures"); a failed one can still be retried
    // all saved: the cards show "Saved as V…" for a moment, then the room with the newest version selected
    useStore.setState({ compareSet: null });
    useStore.getState().notify(saved.length === 1 ? `Saved as V${saved[0]}` : `Saved as ${saved.map((n) => `V${n}`).join(', ')}`);
    if (allSaved) window.setTimeout(() => { if (useStore.getState().cmpRun === after) { useStore.setState({ cmpRun: null }); setOv((o) => (o === 'cmpres' ? null : o)); } }, 1200);
    await refreshPictures(lead, roomId);
    if (lastAi != null) useStore.getState().setViewAi(roomId, lastAi);
  };
  /** The AI picture for a saved version (uploads the visitor's own photo first when the server has no copy). */
  const sendToAi = async (vid: string, number: number, picks: AiJob['picks'], note: string, quick: string, from?: number) => {
    const lead = useStore.getState().lead;
    if (!lead || !vid || !picks.length) return;
    // an own photo with no copy on the server (picked before the server was up, or the tab was reloaded): send it now
    if (custom && !hasPhoto(lead.id, roomId)) {
      try {
        const blob = await (await fetch(assets.photo.src)).blob();
        await saveOriginal(lead, new File([blob], 'photo.png', { type: blob.type || 'image/png' }), roomId);
      } catch { /* no copy: the quick preview stays */ }
      if (!hasPhoto(lead.id, roomId)) return;
    }
    let q = '';
    // a demo room has no on-device preview: say why its photo does not change
    const noQuick = !custom && !drawn.length;
    if (navigator.onLine && !(await aiStatus()).on) { if (noQuick) useStore.getState().notify('AI previews are off, so the photo stays as it is.'); return; }    // switch off: nothing more (not even the picture conversion)
    try { q = await quickJpeg(quick, navigator.onLine ? 1600 : 1024); } catch { /* the AI works without it */ }
    await startAi({ leadId: lead.id, roomId, vid, label: `V${number}`, picks, note, quick: q, ...(from ? { base: from } : {}) });
    if (noQuick && !from && useStore.getState().aiFailed[vid] && !limitHit.has(vid)) useStore.getState().notify('Could not make this picture. Please try again.');
  };
  const aiRun = s.aiRun[roomId] ?? null;
  const discard = () => { s.discardPending(); s.notify('Changes discarded'); };
  // leaving (Back, another room, another version) with pending changes asks first
  const after = useRef<null | (() => void)>(null);
  const guard = (then: () => void) => { if (!pending) return then(); after.current = then; setOv('leave'); };

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && ov) close(() => setOv(null)); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const closeOv = () => close(() => setOv(null));
  useEffect(() => { if ((s.selectedId || s.drawMode || s.chooser) && s.viewAi) s.setViewAi(roomId, null); }, [s.selectedId, s.drawMode, s.chooser]); // eslint-disable-line react-hooks/exhaustive-deps
  const aiOf = (i: number) => { const k = versions[i]?.ai; return k ? Number(k.slice(2)) : null; };
  const showAsVersion = (g: number) => { s.setViewAi(roomId, g); useStore.getState().adoptViewed(); s.setViewAi(roomId, g); };
  const loadVersion = (i: number) => guard(() => { s.openVersion(i); s.setViewAi(roomId, aiOf(i)); });
  // swipe the photo to move between versions (V1, V2 …): left = next, right = previous
  const swipe = useRef<{ x: number; y: number; t: number; id: number } | null>(null);
  const swiped = useRef(false);
  const [slide, setSlide] = useState('');
  const swipeStart = (e: React.PointerEvent) => {
    swiped.current = false;
    const t = e.target as HTMLElement;
    const busy = !e.isPrimary || s.drawMode || ov === 'compare' || !!t.closest('.ov,.gen,.compare-ui,.layer,[data-pan="1"] .frame');
    swipe.current = busy ? null : { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId };
  };
  const swipeEnd = (e: React.PointerEvent) => {
    const a = swipe.current;
    swipe.current = null;
    if (!a || a.id !== e.pointerId) return;
    const dx = e.clientX - a.x, dy = e.clientY - a.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5 || Date.now() - a.t > 700) return;
    swiped.current = true;
    const at = viewing != null && viewingAt >= 0 ? viewingAt : cur;
    const to = at + (dx < 0 ? 1 : -1);
    if (to < 0 || to >= versions.length) return;
    guard(() => { setSlide(dx < 0 ? ' slide-next' : ' slide-prev'); s.openVersion(to); s.setViewAi(roomId, aiOf(to)); });
  };
  const leaveTo = () => guard(() => s.go(custom ? 'how' : 'setup'));
  const own = (oid: string) => data.typeOf(roomId, oid)?.id;
  const label = (oid: string) => nameOf(data, assets, oid, drawn.find((d) => d.id === oid)?.label);
  const catName = (oid: string) => data.categoryOf(roomId, oid)?.name ?? label(oid);
  /** For the designs strip and list: the category's name, also for a drawn "All Laminate" area (its category), never the zone label. */
  const shownCat = (oid: string) => data.categoryOf(roomId, oid)?.name ?? data.dataset.categories.find((c) => c.id === drawn.find((d) => d.id === oid)?.cat)?.name ?? label(oid);
  /** "Welmica Wood-look · Oak G-006": the chosen product (or type › variant) by its real name, for the version chips. */
  const productName = (oid: string) => {
    const c = choices[oid];
    if (!c) return fullLine(c, data, own(oid));
    const t = data.types.get(c.type ?? own(oid) ?? '');
    const parts: string[] = [];
    if (c.product) parts.push(data.catalogue.products.find((p) => p.id === c.product)?.name ?? c.product);
    else if (t) parts.push(t.name);
    if (c.variant) parts.push(t?.variants.find((y) => y.id === c.variant)?.name ?? c.variant);
    return parts.length > 1 ? parts.join(' · ') : fullLine(c, data, own(oid));
  };

  // most recent first (from the undo history)
  const order: string[] = [];
  for (let i = s.undo.length - 1; i >= 0; i--) for (const it of s.undo[i].items) if (s.undo[i].roomId === roomId && !order.includes(it.objectId)) order.push(it.objectId);
  const changed = Object.keys(choices).sort((a, b) => (order.indexOf(a) + 1 || 1e9) - (order.indexOf(b) + 1 || 1e9));
  const n = changed.length + requests.length;

  // categories: everything this kind of room offers, what the room has first; badge = changed objects
  const objects = data.objectsOf(room);
  const kind = data.kindOf(roomId);
  // each demo area shows its own categories (dataset.roomKinds[].categories, set in the admin); an own photo named by
  // its room type ("Kitchen", "Master bedroom") gets that area's list, any other name every category
  const catKind = kind ?? (custom ? (() => {
    const z = sizeKindOf(roomId, rooms.find((r) => r.id === roomId)?.name ?? '');
    const id = z === 'master' ? 'bedroom' : z;
    return data.dataset.roomKinds.find((k) => k.id === id);   // "Other" (no room type): every category
  })() : undefined);
  // a category with no active types (all archived) is hidden from the visitor (showroom catalogue)
  const all = data.dataset.categories.filter((c) => typesOf(c).length > 0).filter((c) => !catKind?.categories?.length || catKind.categories.includes(c.id));
  const mineOf = (c: DataCategory) => objects.filter((o) => data.categoryOf(roomId, o.id)?.id === c.id);
  // demo rooms: only what this photo has, so every button opens something (BUG-REPORT.md: "Floor does not open");
  // own photos: every category, the visitor draws the part
  const cats = custom ? all : all.filter((c) => mineOf(c).length);
  // a workspace with a Temple category: two groups at the top of the category bar. Primary = the temples only, Secondary =
  // every other category. Without both (no temples in this catalogue or for this room, or nothing else) the bar is as before.
  // a workspace's own layout (category.group) wins; without one: Temple alone is Primary
  const laidOut = cats.some((c) => c.group);
  const isPrimary = (c: DataCategory) => (laidOut ? c.group === 'primary' : c.id === 'temples');
  const primary = cats.filter(isPrimary), secondary = cats.filter((c) => !isPrimary(c));
  const grouped = primary.length > 0 && secondary.length > 0;
  const shown = grouped ? (group === 'primary' ? primary : secondary) : cats;
  // badge = changed objects of this category (a drawn part without a category counts under its chosen type's)
  const kOf = (c: DataCategory) => (custom ? drawn.filter((d) => choices[d.id] && (d.cat ?? data.categoryOfType.get(choices[d.id].type ?? '')) === c.id).length : mineOf(c).filter((o) => choices[o.id]).length);
  const openCat = (c: DataCategory) => {
    if (custom) {
      // own photo with the AI on: the category's editor opens at once for the WHOLE of it (the AI finds the floor itself);
      // marking one part is optional (the Draw tool). AI off: the sheet that leads with drawing (BUG-REPORT #19).
      const aiOn = (() => { try { return localStorage.getItem('eye_ai_on') === '1'; } catch { return false; } })();
      if (!aiOn) { setMarkCat(c); setOv('mark'); return; }
      const whole = drawn.find((d) => d.whole && d.cat === c.id);
      if (whole) s.select(whole.id);
      else s.addDrawn({ id: `area-${drawn.length + 1}`, label: `All ${c.name}`, cat: c.id, whole: true });
      return;
    }
    const mine = mineOf(c);
    if (!mine.length) return s.notify(`No ${c.name.toLowerCase()} to change in this room yet`);
    // only one sheet at a time: a category tap closes any other open sheet (View all, Finish, size, budget…)
    setOv(null);
    // an object category (Furniture, Curtains & rugs, Electric, Decor, Bedroom…) ALWAYS opens its picker, even with one
    // object in the room, and never an object's editor directly; Floor / Wall / Ceiling open their editor at once
    if (isMultiCategory(c.id)) s.setChooser(c.id);
    else s.select(mine[0].id);
  };
  const edit = (oid: string) => { setOv(null); s.select(oid); };

  // the AI pictures made earlier for this room (this visit or an earlier one)
  useEffect(() => { if (s.lead && (!custom || hasPhoto(s.lead.id, roomId))) void refreshPictures(s.lead, roomId); }, [roomId, s.lead?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // what the AI gets: the catalogue choices (or drawn areas on an own photo) and the visitor's notes
  // ch: the choices to send (compare: the room's choices with one option swapped in); default the room's own
  function aiInput(ch: Record<string, Choice> = choices) {
    const { picks, skipped, keys } = custom ? toAreaPicks(assets, ch, drawn, data)
      : (({ picks, skipped }) => ({ picks, skipped, keys: picks.map((p) => p.objectKey) }))(toPicks(roomId, ch, (oid) => own(oid), data));
    // a drawn part's custom build (no catalogue item) goes with its own area, not in the room-wide note
    const inArea = (oid: string) => custom && drawn.some((d) => d.id === oid) && !(ch[oid]?.type && ch[oid]?.variant);
    const note = [...requests, ...changed.filter((oid) => ch[oid]?.note && !inArea(oid)).map((oid) => `${label(oid)}: ${ch[oid].note}`),
      ...changed.filter((oid) => ch[oid] && hasUploads(ch[oid]) && !inArea(oid)).map((oid) => `${label(oid)}: own design (${Object.keys(ch[oid].uploads!).join(', ')} from the visitor's picture)`)].join('; ').slice(0, 300);
    return { picks, skipped, keys, note };
  }

  // The theme picked before the room opened: V1 stays the original photo, V2 is the AI's redesign of the whole room in
  // that theme at the visitor's budget (db/restyle.mjs), generated from the pictures of the theme's catalogue products
  // (src/themeItems.ts). V2 also holds those products, so they show under Your designs.
  const wanted = custom ? s.themeFor[roomId] : s.pendingLook && s.roomId === roomId ? s.look : null;
  // DISABLED: Interior Design Style — no theme picture (restyle) is made when a room opens; restore by using the old line
  // useEffect(() => { if (wanted) void applyTheme(wanted); }, [roomId, wanted]); // eslint-disable-line react-hooks/exhaustive-deps
  const themesOn = false as boolean;   // DISABLED: Interior Design Style
  useEffect(() => { if (themesOn && wanted) void applyTheme(wanted); }, [roomId, wanted]); // eslint-disable-line react-hooks/exhaustive-deps
  async function applyTheme(themeId: string) {
    const st = useStore.getState();
    // Taken before any await, and only by the first call: React's development mode runs the effect twice, which made
    // V2 and V3 (and paid for two pictures).
    if (custom ? !st.themeFor[roomId] : !st.pendingLook) return;
    useStore.setState((x) => (custom ? { themeFor: Object.fromEntries(Object.entries(x.themeFor).filter(([k]) => k !== roomId)) } : { pendingLook: false }));
    const picked = restyleOf({ theme: themeId, budget: st.budget });
    if (!picked) return;
    if (!navigator.onLine || !(await aiStatus()).on) { st.notify('AI previews are off, so the theme picture was not made.'); return; }
    if (useStore.getState().roomId !== roomId) return;
    const name = st.rooms.find((r) => r.id === roomId)?.name ?? room.name;
    const items = themeItems(data, custom ? null : room, name, themeId, picked.budget);
    const { areas, choices: start } = custom ? themeAreas(items, data) : { areas: [], choices: slotChanges(data, room, items) };
    useStore.setState((x) => ({ drawn: { ...x.drawn, [roomId]: [...(x.drawn[roomId] ?? []), ...areas] }, choices: { ...x.choices, [roomId]: start } }));
    useStore.getState().generateVersion(picked.theme.name);
    const list = useStore.getState().versions[roomId] ?? [];
    const vid = list[list.length - 1]?.id ?? '';
    const products = items.map((i) => {
      const col = i.colour ? data.colours.get(i.colour) : undefined;
      return { area: { label: data.types.get(i.type)?.name ?? i.slot, whole: true }, type: i.type, variant: i.variant, colour: i.colour, colourName: col?.name, hex: col?.hex, surfaceName: i.surface ? data.surfaces.get(i.surface)?.name : undefined };
    });
    await sendToAi(vid, list.length, [{ restyle: { theme: themeId, budget: picked.budget, size: st.roomSizes[roomId] ?? 'Medium' } }, ...products], '', '');
    if (useStore.getState().aiFailed[vid] && !limitHit.has(vid)) useStore.getState().notify(`Could not make the ${picked.theme.name} picture. Please try again.`);
  }

  // compare needs two versions (V1 + a generated one) or an AI picture; pending changes are not a version
  const canCompare = versions.length > 1;
  const compare = () => {
    if (!canCompare) { setOv(null); s.notify('Make a change first, then compare.'); return; }
    setOv('compare');
  };

  return (
    <>
      <div className="top">
        <button className="ib" onClick={leaveTo} aria-label="Back" data-testid="back"><Ic n="back" /></button>
        {(() => {
          const title = <><img src={custom ? assets.photo.src : `${DATA}/rooms/${roomId}/thumb.webp`} alt="" /><span>{custom ? (rooms.find((r) => r.id === roomId)?.name ?? 'Your photo') : roomLabel(kind?.id ?? '', rooms.find((r) => r.id === roomId)?.name ?? room.name)}</span></>;
          return custom && myRooms.length > 1
            ? <button className="title sw" onClick={() => setOv('rooms')} aria-label="Switch room" data-testid="room-switch">{title}<Ic n="M7 10l5 5 5-5" s={14} /></button>
            : <span className="title">{title}</span>;
        })()}
        {/* DISABLED: client-home (main) + top-share-icon — the two lines from main, replaced by the one Finish & share below. Was:
        {/ * DISABLED: client-home — the top-right "Finish visit" button for a Client (auth.ts isClient); the menu (Sign out) and Finish & share stay. Was: <StaffMenu inline /><button … data-testid="top-share">… * /}
        {staff ? <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><StaffMenu inline />{!client && <button className="ib" onClick={() => setOv('exit')} aria-label="Finish visit" data-testid="top-share"><Ic n="exit" /></button>}</span> : <span style={{ width: 38 }} />}
        */}
        {/* DISABLED: top-share-icon — staff had a separate "Finish visit" icon here (and visitors a 38 px spacer); replaced by
            the one Finish & share button below (staff: wrapped in data-testid=top-share so older tests still reach it). Was:
        {staff ? <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><StaffMenu inline /><button className="ib" onClick={() => setOv('exit')} aria-label="Finish visit" data-testid="top-share"><Ic n="exit" /></button></span> : <span style={{ width: 38 }} />} */}
        {staff && <StaffMenu inline />}
        {(() => {
          const fin = <button className="fs-top" onClick={() => setOv('exit')} aria-label="Finish & share" data-testid="finish-share"><Ic n="M4 12v7a1 1 0 001 1h14a1 1 0 001-1v-7M12 3v12M8 7l4-4 4 4" s={16} /><span>Finish<span className="fs-more"> &amp; share</span></span></button>;
          return staff && !client ? <span className="fs-wrap" data-testid="top-share">{fin}</span> : fin;
        })()}
      </div>
      <div className="vers" data-testid="versions">
        {versions.map((v, i) => (
          <button key={i} className={`${i === cur && (viewing == null || viewing === aiOf(i)) ? 'on' : ''}${v.ai ? ' ai' : ''}`} title={v.ai ? 'AI preview' : v.label} onClick={() => { if (i !== cur) loadVersion(i); else s.setViewAi(roomId, viewing === aiOf(i) ? null : aiOf(i)); }} data-testid={`ver-${i + 1}`}>V{i + 1}{v.ai && <small aria-label="AI"> ✦</small>}</button>
        ))}
        {aiRun && <span className="ai-run" role="status" aria-live="polite" title={aiRun.current ? `AI working on: ${aiRun.current}` : 'AI preview on its way'} data-testid="ai-progress"><span className="spinner" aria-hidden="true" />{aiRun.queued ? 'AI when online' : `AI · ${Math.min(aiRun.done + 1, aiRun.total)} of ${aiRun.total} ${aiRun.total === 1 ? 'change' : 'changes'}`}</span>}
        <button className="hist" onClick={() => setOv('history')} data-testid="history-open"><Ic n="M12 7v5l3 2M3.5 12a8.5 8.5 0 1 0 2.5-6M3 4v4h4" s={13} />History</button>
      </div>
      <div className={`photo${slide}`} style={{ ['--ar' as string]: room.size[0] / room.size[1] }} data-testid="photo-swipe"
        onPointerDownCapture={swipeStart} onPointerUpCapture={swipeEnd} onPointerCancelCapture={() => { swipe.current = null; }}
        onClickCapture={(e) => { if (swiped.current) { swiped.current = false; e.stopPropagation(); e.preventDefault(); } }}
        onAnimationEnd={(e) => { if (e.animationName.startsWith('slide-')) setSlide(''); }}>
        {stage}
        {!s.drawMode && <div className="ov">{/* hidden while drawing: a tap near the corner must not open another screen */}
          {custom && <button onClick={() => { s.setDrawCat(null); s.setDrawMode(true); }} data-testid="tool-draw"><Ic n="pen" s={15} />Draw</button>}
          {canCompare && <button onClick={compare} aria-label="Compare" title="Compare" data-testid="tool-compare"><Ic n="cmp" s={17} /></button>}
          <button onClick={() => { setDraft(''); setOv('prompt'); }} aria-label="Describe a change" title="Describe a change" data-testid="prompt-open"><Ic n="M4 5h16v11H9l-5 4z" s={17} /></button>
          <button onClick={() => window.dispatchEvent(new Event('eye:guide'))} aria-label="How it works" title="How it works" data-testid="guide-open"><b aria-hidden="true">?</b></button>
        </div>}
        {/* DISABLED: generate-button (single) — replaced: the same button, plus "· 3 pictures" while a category compares
        {pending > 0 && !s.compare && !s.drawMode && (
          <div className="gen" data-testid="pending">
            <button className="go" onClick={generate} disabled={busy} data-testid="generate"><Ic n="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z" s={14} />{busy ? 'Generating…' : 'Generate preview'}<small>· {pending}<span> {pending === 1 ? 'change' : 'changes'}</span></small></button>
            <button className="no" onClick={discard} disabled={busy} data-testid="discard">Discard</button>
          </div>
        )} */}
        {/* GUEST ACCESS: out of free designs -> the Call / WhatsApp card in Generate's place */}
        {guestOut && (pending > 0 || cmpSet) && !s.compare && !s.drawMode && <GuestOut limit={quota?.limit ?? 3} />}
        {/* was: {(pending > 0 || cmpSet) && !s.compare && !s.drawMode && ( */}
        {!guestOut && (pending > 0 || cmpSet) && !s.compare && !s.drawMode && (
          <div className="gen" data-testid="pending">
            {guestLeft != null && <span className={`guest-left${guestTooMany ? ' warn' : ''}`} role="status" data-testid="guest-left">{guestTooMany ? `${guestLeftLine(guestLeft)}: pick up to ${guestLeft} to compare` : guestLeftLine(guestLeft)}</span>}
            <button className="go" onClick={() => void generate()} disabled={busy} data-testid="generate" data-pictures={cmpSet ? cmpSet.options.length : 1}><Ic n="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z" s={14} />{busy ? 'Generating…' : 'Make my picture'}{cmpSet
              ? <small data-testid="generate-pictures">· {cmpSet.options.length}<span> pictures</span></small>
              : <small>· {pending}<span> {pending === 1 ? 'change' : 'changes'}</span></small>}</button>
            <button className="no" onClick={discard} disabled={busy} data-testid="discard">Discard</button>
          </div>
        )}
        {cmpRun && ov !== 'cmpres' && !s.drawMode && (
          <button className="cmp-reopen" onClick={() => setOv('cmpres')} data-testid="compare-results-open">See {cmpRun.shots.length} pictures</button>
        )}
      </div>
      <div className={`edits${!aiChanges && n === 0 ? ' empty' : ''}`} data-testid="design-strip">
        <div className="eh"><b>{aiChanges ? `${viewingName} · changes` : mine}<span data-testid="strip-count">{aiChanges ? aiChanges.length : n}</span></b><span className="acts"><button className="meta" onClick={() => setOv('size')} title={`Room size: ${sizeLine}`} data-testid="room-size">{sizeLine.replace(/ \(.*$/, '')}</button>{/* DISABLED: Budget step — the room screen's budget chip (every option shows). Was: <button className={`meta${s.budget ? '' : ' unset'}`} onClick={() => setOv('budget')} title="Your budget" data-testid="budget-chip">{s.budget ? tierName(s.budget) : 'Budget?'}</button> */}{n > 0 && <button onClick={() => setOv('all')} data-testid="design-all">View all ›</button>}{/* DISABLED: finish-share-desk — Finish & share moved to the top bar (fs-top). Was: <button className="fs fs-desk" onClick={() => setOv('exit')} data-testid="finish-share"><Ic n="M4 12v7a1 1 0 001 1h14a1 1 0 001-1v-7M12 3v12M8 7l4-4 4 4" s={13} />Finish &amp; share</button> */}</span></div>
        <div className="row">
          {aiChanges && aiChanges.map((c, i) => <span key={i} className="chip" data-testid={`ai-chip-${i}`}>{c.hex && <i style={{ width: 14, height: 14, borderRadius: 7, background: c.hex, display: 'inline-block' }} />}{c.label} · {c.line.split(' · ').pop()}</span>)}
          {!aiChanges && n === 0 && <span className="chip empty" data-testid="side-hint">{custom ? 'Tap a category below, then draw around the part' : 'Tap a category below'}</span>}
          {!aiChanges && changed.map((oid) => (
            <button key={oid} className="chip" onClick={() => s.select(oid)} data-testid={`chip-${oid}`}>
              {/* DISABLED: chip-zone-label — chips showed the zone label ("All Laminate · G-006"). Was: <ChoicePic c={choices[oid]} data={data} own={own(oid)} size={24} />{catName(oid)} · {fullLine(choices[oid], data, own(oid)).split(' · ').pop()} */}
              <ChoicePic c={choices[oid]} data={data} own={own(oid)} size={24} /><span className="cn" title={`${shownCat(oid)}: ${fullLine(choices[oid], data, own(oid))}`}>{productName(oid)}</span>
            </button>
          ))}
          {!aiChanges && requests.map((r, i) => <button key={`r${i}`} className="chip" onClick={() => setOv('all')}>✏️ {r.slice(0, 24)}{r.length > 24 ? '…' : ''}</button>)}
        </div>
        {/* bigger screens: the full list instead of chips (CSS shows one or the other) */}
        <div className="list elist" data-testid="design-list">
          {aiChanges && aiChanges.map((c, i) => (
            <div className="lr" key={`ac${i}`} data-testid={`ai-change-${i}`}>
              <span className="ib" style={{ width: 46, height: 46, borderRadius: 10, background: c.hex ?? undefined }}>{c.hex ? null : <Ic n="pen" />}</span>
              <div className="t"><b>{c.label}</b>{c.line}</div>
            </div>
          ))}
          {aiChanges && !aiChanges.length && <p className="sub" style={{ padding: '6px 0' }}>This picture was made before changes were listed.</p>}
          {!aiChanges && changed.map((oid) => (
            <div className="lr" key={oid}>
              <ChoicePic c={choices[oid]} data={data} own={own(oid)} />
              {/* DISABLED: list-zone-label — was: <div className="t"><b>{catName(oid)}{label(oid) !== catName(oid) ? ` · ${label(oid)}` : ''}</b>{fullLine(choices[oid], data, own(oid))}</div> */}
              <div className="t"><b>{shownCat(oid)}{label(oid) !== shownCat(oid) && !/^All /.test(label(oid)) ? ` · ${label(oid)}` : ''}</b>{fullLine(choices[oid], data, own(oid))}</div>
              <button className="ib" onClick={() => s.select(oid)} aria-label={`Change ${label(oid)}`} data-testid={`el-edit-${oid}`}><Ic n="pen" s={16} /></button>
              <button className="ib" onClick={() => { s.setChoice(oid, undefined, `${oid}:remove`); s.notify(`${catName(oid)} back to original`, true); }} aria-label={`Remove ${label(oid)}`} data-testid={`el-x-${oid}`}><Ic n="x" s={16} /></button>
            </div>
          ))}
          {!aiChanges && requests.map((r, i) => (
            <div className="lr" key={`r${i}`}>
              <span className="ib" style={{ width: 46, height: 46, borderRadius: 10 }}><Ic n="pen" /></span>
              <div className="t"><b>Your request</b>{r}</div><span style={{ width: 34 }} />
              <button className="ib" onClick={() => s.removeRequest(i)} aria-label="Remove request"><Ic n="x" s={16} /></button>
            </div>
          ))}
          {!aiChanges && n === 0 && <p className="sub" style={{ padding: '6px 0' }}>{custom ? 'Tap a category below, draw around the part, then pick' : 'Tap a category below to change something'}</p>}
        </div>
      </div>
      {(
        <nav className={`catbar${grouped ? ' grouped' : ''}`} aria-label="Categories" data-testid="dock">
          {grouped && (
            <div className="catgroups" role="tablist" aria-label="Category groups" data-testid="cat-groups">
              {([['primary', 'Primary', primary], ['secondary', 'Secondary', secondary]] as const).map(([id, label, list]) => {
                const n = list.reduce((t, c) => t + kOf(c), 0);   // changes already made in that group
                return (
                  <button key={id} role="tab" aria-selected={group === id} className={`cg${group === id ? ' on' : ''}`} onClick={() => setGroup(id)} data-testid={`group-${id}`}>
                    {label}{n > 0 && <b>{n}</b>}
                  </button>
                );
              })}
            </div>
          )}
          {(grouped ? (t: ReactNode) => <div className="catrow">{t}</div> : (t: ReactNode) => t)(shown.map((c) => {
            const k = kOf(c);
            return (
              <button key={c.id} className={`cat${k ? ' ch' : ''}`} onClick={() => openCat(c)} data-testid={`cat-${c.id}`}>
                {/* DISABLED: category-tile-tooltip — the hover tooltip covered the next tile; the label is on the tile. Was: title={custom ? `${c.name}: draw the part, then pick` : `${c.name}: ${mineOf(c).length} in this room`} */}
                {/* DISABLED: dock-icon-by-name — was: <span className="ic"><LineIcon name={c.icon} size={20} /></span>{c.name}{k > 0 && <b>{k}</b>} */}
                <span className="ic"><CategoryIcon cat={c} size={20} /></span><span className="nm">{c.name}</span>{k > 0 && <b>{k}</b>}
              </button>
            );
          }))}
          {/* DISABLED: finish-share-bar — the bottom bar shows only categories; Finish & share is in the top bar (fs-top). Was:
          <button className="cat fs-bar" onClick={() => setOv('exit')} data-testid="finish-share-bar">
            <span className="ic"><Ic n="M4 12v7a1 1 0 001 1h14a1 1 0 001-1v-7M12 3v12M8 7l4-4 4 4" s={20} /></span>Finish &amp; share
          </button> */}
        </nav>
      )}
      {editor}
      {ov && overlay(ov, out)}
      {s.toast && !ov && !editing && (
        <div className="toast" role="status" data-testid="undo-toast"><span>{s.toast}</span>
          {s.toastUndo && <button onClick={() => { s.undoStep(); useStore.setState({ toast: null, toastUndo: false }); }} data-testid="undo-toast-btn">Undo</button>}
        </div>
      )}
    </>
  );

  function overlay(ov: Exclude<Ov, null>, out: boolean) {
    const wrap = (inner: ReactNode, card = false) => (
      <div className={`layer${out ? ' out' : ''}`} style={card ? { justifyContent: 'center' } : undefined}>
        <div className="dim" onClick={closeOv} />{inner}
      </div>
    );
    const X = <button className="x" onClick={closeOv} aria-label="Close" data-testid="design-close"><Ic n="x" s={16} /></button>;
    if (ov === 'prompt') {
      const text = draft.trim();
      const canMake = (() => { try { return localStorage.getItem('eye_ai_on') === '1'; } catch { return false; } })() && navigator.onLine && !cmpSet && !guestOut;
      const save = () => { s.addRequest(text); setOv(null); s.notify('Request saved with your design'); };
      const make = () => { s.addRequest(text); setOv(null); void generate(text); };
      return wrap(
      <div className="sheet" role="dialog" aria-label="Describe a change" data-testid="prompt">
        <div className="sh"><b>Describe a change</b>{X}</div>
        <textarea value={draft} maxLength={300} onChange={(e) => setDraft(e.target.value)} placeholder="e.g. Make the wall behind the sofa sage green and add a brass floor lamp" data-testid="prompt-text" autoFocus />
        <p className="note" style={{ margin: '6px 0 10px' }}>{canMake ? 'Saved with your design. Create picture shows it on your photo now.' : 'Saved with your design. Our team uses it, and it goes with your AI picture.'}</p>
        <button className="btn pri" disabled={!text} onClick={canMake ? make : save} data-testid="prompt-generate">{canMake ? 'Create picture' : 'Save request'}</button>
        {canMake && <button className="btn sec" style={{ marginTop: 8 }} disabled={!text} onClick={save} data-testid="prompt-save">Save for later</button>}
      </div>,
      );
    }
    if (ov === 'leave') return wrap(
      <div className="sheet" role="dialog" aria-label="Unsaved changes" data-testid="leave">
        <div className="sh"><b>You have {pending} unsaved {pending === 1 ? 'change' : 'changes'}</b>{X}</div>
        <p className="sub" style={{ margin: '-4px 0 12px' }}>Save them as a new version before you go?</p>
        <div className="stack">
          <button className="btn pri" onClick={async () => { const t = after.current; setOv(null); await generate(); t?.(); }} data-testid="leave-generate">Generate preview</button>
          <button className="btn sec" onClick={() => { const t = after.current; setOv(null); s.discardPending(); t?.(); }} data-testid="leave-discard">Discard</button>
          <button className="btn sec" onClick={() => { after.current = null; closeOv(); }} data-testid="leave-keep">Keep editing</button>
        </div>
      </div>, true,
    );
    if (ov === 'mark' && markCat) {
      const all = drawn.find((d) => d.whole && d.cat === markCat.id);
      // Without the AI the studio cannot know where "all the floor" is in an uploaded photo, so a whole-room choice is saved
      // but the photo does not change (BUG-REPORT #19): then drawing is the main way, and the sheet says so plainly.
      const aiOn = (() => { try { return localStorage.getItem('eye_ai_on') === '1'; } catch { return false; } })();
      const what = markCat.name.toLowerCase();
      const allBtn = (cls: string) => <button className={`btn ${cls}`} style={cls === 'sec' ? { marginTop: 8 } : undefined} data-testid="mark-all" onClick={() => { setOv(null); if (all) s.select(all.id); else s.addDrawn({ id: `area-${drawn.length + 1}`, label: `All ${markCat.name}`, cat: markCat.id, whole: true }); }}>{aiOn ? `Change all ${what}` : 'Choose for the whole room'}</button>;
      const oneBtn = (cls: string) => <button className={`btn ${cls}`} style={cls === 'sec' ? { marginTop: 8 } : undefined} data-testid="mark-one" onClick={() => { setOv(null); s.setDrawCat({ id: markCat.id, name: markCat.name }); s.setDrawMode(true); }}>{aiOn ? 'Mark just one part' : `Draw around the ${what}`}</button>;
      return wrap(
        <div className="sheet" role="dialog" aria-label={markCat.name} data-testid="mark-sheet">
          <div className="sh"><b>{markCat.name}</b>{X}</div>
          {aiOn
            ? <p className="note" style={{ margin: '4px 0 12px' }}>Change everything of this kind in your photo, or mark just one part (for example one chair).</p>
            : <p className="note" style={{ margin: '4px 0 12px' }} data-testid="mark-note">Draw around the {what} to see the change on your photo. Or choose for the whole room without drawing: it is saved in your designs, but the photo stays as it is.</p>}
          {aiOn ? <>{allBtn('pri')}{oneBtn('sec')}</> : <>{oneBtn('pri')}{allBtn('sec')}</>}
        </div>,
      );
    }
    if (ov === 'size') return wrap(
      <div className="sheet" role="dialog" aria-label="Room size" data-testid="size-sheet">
        <div className="sh"><b>Room size · {roomName}</b>{X}</div>
        <p className="sizeline" data-testid="size-sheet-line">{sizeLine}</p>
        <SizePick roomId={roomId} name={roomName} value={roomSize} onPick={(z) => { s.setRoomSize(roomId, z); setOv(null); }} />
        <p className="note">A typical size for this kind of room. Our team uses it for your quote.</p>
      </div>,
    );
    // DISABLED: budget-labels — the budget sheet (Low / Mid / High) is not shown to customers; was: if (ov === 'budget') return wrap(
    if (false && ov === 'budget') return wrap(
      <div className="sheet" role="dialog" aria-label="Your budget" data-testid="budget-sheet">
        <div className="sh"><b>Your budget</b>{X}</div>
        <BudgetPick value={s.budget} label="" onPick={(b) => { s.setBudget(b); setOv(null); s.notify(`Budget: ${tierName(b)}. ${b === 'luxury' ? 'Every option is shown.' : 'The most affordable options are shown.'}`); }} />
        <p className="note">Low shows the 3 most affordable options, Mid 6, High all of them.</p>
      </div>,
    );
    if (ov === 'rooms') return wrap(
      <div className="sheet" role="dialog" aria-label="Your rooms" data-testid="rooms-sheet">
        <div className="sh"><b>Your rooms</b>{X}</div>
        <div className="list">
          {myRooms.map((r) => (
            <button className="lr" key={r.id} onClick={() => { setOv(null); if (r.id !== roomId) guard(() => s.setRoom(r.id)); }} data-testid={`room-${r.id}`} style={{ width: '100%', textAlign: 'left' }}>
              {s.customThumbs[r.id] ? <img src={s.customThumbs[r.id]} alt="" style={{ width: 46, height: 46, borderRadius: 10, objectFit: 'cover' }} /> : <span className="hexpic" />}
              <div className="t"><b>{r.name}</b>{r.id === roomId ? 'On screen' : `${Object.keys(s.choices[r.id] ?? {}).length} changes`}</div>
            </button>
          ))}
        </div>
      </div>,
    );
    if (ov === 'all') return wrap(
      <div className="sheet" role="dialog" aria-label="Your designs" data-testid="design-sheet">
        <div className="sh"><b>{mine} ({n})</b>{X}</div>
        <p className="sizeline" data-testid="designs-size">{roomName} · {sizeLine}{/* DISABLED: budget-labels — was: {s.budget ? ` · ${tierName(s.budget)} budget` : ''} */}</p>
        <div className="list">
          {changed.map((oid) => (
            <div className="lr" key={oid} data-testid={`dr-${oid}`}>
              <ChoicePic c={choices[oid]} data={data} own={own(oid)} />
              <div className="t"><b>{catName(oid)}{label(oid) !== catName(oid) ? ` · ${label(oid)}` : ''}</b>{fullLine(choices[oid], data, own(oid))}</div>
              <button className="ib" onClick={() => edit(oid)} aria-label={`Change ${label(oid)}`} data-testid={`dr-edit-${oid}`}><Ic n="pen" s={16} /></button>
              <button className="ib" onClick={() => { s.setChoice(oid, undefined, `${oid}:remove`); s.notify(`${catName(oid)} back to original`, true); }} aria-label={`Remove ${label(oid)}`} data-testid={`dr-x-${oid}`}><Ic n="x" s={16} /></button>
            </div>
          ))}
          {requests.map((r, i) => (
            <div className="lr" key={`r${i}`} data-testid={`dr-req-${i}`}>
              <span className="ib" style={{ width: 46, height: 46, borderRadius: 10 }}><Ic n="pen" /></span>
              <div className="t"><b>Your request</b>{r}</div><span style={{ width: 34 }} />
              <button className="ib" onClick={() => s.removeRequest(i)} aria-label="Remove request" data-testid={`req-x-${i}`}><Ic n="x" s={16} /></button>
            </div>
          ))}
          {!n && <p className="sub" style={{ padding: '10px 0' }}>No designs yet.</p>}
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button className="btn sec" onClick={compare} disabled={!canCompare} title={canCompare ? undefined : 'Make a change first'} data-testid="design-compare">{canCompare ? 'Compare' : 'Make a change first'}</button>
          <button className="btn pri" onClick={() => setOv('exit')} data-testid="tool-save">Finish</button>
        </div>
      </div>,
    );
    if (ov === 'ai') {
      const { picks, skipped, keys, note } = aiInput();
      const rows = changed.map((oid) => ({ oid, label: `${catName(oid)}${label(oid) !== catName(oid) ? ` · ${label(oid)}` : ''}`, line: fullLine(choices[oid], data, own(oid)) }));
      return wrap(<AiSheet roomId={roomId} custom={custom} hasPhoto={!!s.lead && hasPhoto(s.lead.id, roomId)} rows={rows} picks={picks} keys={keys} skipped={custom ? skipped : skipped.map(catName)} note={note} X={X}
        onDone={(k) => { showAsVersion(Number(k.slice(2))); setOv(null); }} />);
    }
    if (ov === 'history') return <History assets={assets} data={data} out={out} onClose={closeOv} onContinue={(i) => { setOv(null); /* a tap on a version opens it at once: no "unsaved changes" question */ if (pending) s.discardPending(); if (i !== cur) { s.openVersion(i); s.setViewAi(roomId, aiOf(i)); } else s.setViewAi(roomId, aiOf(i)); }} onShowAi={(g) => { setOv(null); if (pending) s.discardPending(); showAsVersion(g); }} />;
    if (ov === 'cmpres') return <CompareShots data={data} ownType={cmpRun ? own(cmpRun.objectId) : undefined} ar={room.size[0] / room.size[1]} out={out} onClose={closeOv} onRetry={(i) => void makeShot(i).then(saveRun).then(keepAll)} />;   // DISABLED: compare-keep-one — was: onKeep={(i) => void keepShot(i)} onRetry={(i) => void makeShot(i).then(saveRun)}
    if (ov === 'compare') return <Compare assets={assets} data={data} versions={versions} cur={cur} dirty={dirty} choices={choices} out={out} onClose={closeOv} />;
    return wrap(<Finish assets={assets} data={data} onClose={closeOv} />);
  }
}

/** Composite a set of choices into an image (for compare). Cached per design. */
const shots = new Map<string, Promise<string>>();
export function shotOf(assets: RoomAssets, data: StudioData, choices: Record<string, Choice>, drawn: ReturnType<typeof useStore.getState>['drawn'][string]): Promise<string> {
  // the photo is part of the key: every uploaded photo is called 'custom'
  const k = `${assets.room.id}|${assets.photo.src}|${key(choices)}|${JSON.stringify(drawn?.map((d) => [d.id, d.polygon, d.strokes]) ?? [])}`;
  if (!shots.has(k)) {
    if (!Object.keys(choices).length) { shots.set(k, Promise.resolve(assets.photo.src)); return shots.get(k)!; }
    const [W, H] = assets.room.size;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const quick = () => composite(c.getContext('2d')!, assets, data, layerSpecs(assets, choices, drawn ?? [])).then(() => new Promise<string>((ok) => c.toBlob((b) => ok(b ? URL.createObjectURL(b) : c.toDataURL('image/jpeg', 0.9)), 'image/jpeg', 0.9)));
    // a ready look in a demo room: its pre-made AI picture
    shots.set(k, isCustom(assets.room.id) || drawn?.length ? quick() : loadLooks(assets.room.id).then((f) => lookImage(data, assets.room, choices, f) ?? quick()));
  }
  return shots.get(k)!;
}

function Compare({ assets, data, versions, cur, dirty, choices, out, onClose }: { assets: RoomAssets; data: StudioData; versions: Version[]; cur: number; dirty: boolean; choices: Record<string, Choice>; out: boolean; onClose(): void }) {
  const drawn = useStore((s) => s.drawn[assets.room.id]);
  const ai = useStore((s) => s.ai[assets.room.id]) ?? NO_AI;
  const opts = versions.map((_, i) => ({ v: String(i), n: `V${i + 1}` }));
  if (dirty) opts.push({ v: 'now', n: 'Now' });
  const [sel, setSel] = useState(() => {
    const focus = useStore.getState().compareAi;
    if (focus && opts.some((o) => o.v === focus)) return { b: '0', a: focus };            // opened from an AI picture: Original vs that picture
    const last = String(versions.length - 1);
    const p = dirty ? { b: last, a: 'now' } : { b: String(Math.max(0, cur - 1)), a: String(cur) };
    if (p.a === p.b) p.b = p.a === '0' ? '1' : '0';
    return p;
  });
  useEffect(() => { useStore.setState({ compareAi: null }); }, []);
  const aiUrl = (k: string) => { const id = versions[Number(k)]?.ai ?? versions[Number(k)]?.from ?? k; return ai.find((g) => `ai${g.version}` === id)?.resultUrl ?? undefined; };
  const imgOf = (k: string): Promise<string> => { const u = aiUrl(k); return u ? Promise.resolve(u) : shotOf(assets, data, of(k), drawn); };
  const [x, setX] = useState(50);
  const [ar, setAr] = useState(() => assets.room.size[0] / assets.room.size[1]);   // the picture's own aspect (tablet + computer window)
  const [src, setSrc] = useState<{ b?: string; a?: string }>({});
  const of = (k: string): Record<string, Choice> => (k === 'now' ? choices : versions[+k]?.choices ?? {});
  useEffect(() => {
    let live = true;
    imgOf(sel.b).then((b) => live && setSrc((s) => ({ ...s, b })));
    imgOf(sel.a).then((a) => live && setSrc((s) => ({ ...s, a })));
    return () => { live = false; };
  }, [sel.a, sel.b]); // eslint-disable-line react-hooks/exhaustive-deps
  // our own version menu (a short bottom sheet on phones): thumbnail, V-number, what changed; newest on top
  const [menu, setMenu] = useState<null | { k: 'a' | 'b'; x: number; y: number }>(null);
  const [focus, setFocus] = useState(0);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const root = useRef<HTMLDivElement>(null);
  const own = (oid: string) => data.typeOf(assets.room.id, oid)?.id;
  const catOf = (oid: string) => { const c = data.categoryOf(assets.room.id, oid); return c && ['floor', 'wall', 'ceiling'].includes(c.id) ? c.name : nameOf(data, assets, oid, drawn?.find((d) => d.id === oid)?.label); };
  const what = (v: string) => {
    if (v === 'now') return 'Not saved yet';
    if (v.startsWith('ai')) { const g = ai.find((x) => `ai${x.version}` === v); return `AI picture · ${MODEL_NAMES[g?.providerUsed ?? ''] ?? g?.providerUsed ?? ''}`; }
    const i = +v; if (!i) return 'Original';
    const lab = versions[i].label; if (lab && lab !== 'Saved') return lab;
    const a = versions[i - 1].choices, b = versions[i].choices;
    const diff = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    if (!diff.length) return 'Saved';
    const d = diff[0], t = `${catOf(d)} · ${b[d] ? shortChoice(b[d], data, own(d)) : 'Original'}`;
    return diff.length > 1 ? `${t} +${diff.length - 1}` : t;
  };
  const rows = [...opts].reverse();
  const openMenu = (k: 'a' | 'b', el: HTMLElement) => {
    const r0 = root.current!.getBoundingClientRect(), r1 = el.getBoundingClientRect();
    setMenu({ k, x: r1.left + r1.width / 2 - r0.left, y: r1.bottom - r0.top + 6 });
    setFocus(Math.max(0, rows.findIndex((o) => o.v === sel[k])));
    rows.forEach((o) => { if (!thumbs[o.v]) imgOf(o.v).then((u) => setThumbs((t) => ({ ...t, [o.v]: u }))); });
  };
  const choose = (v: string) => { if (!menu || sel[menu.k === 'a' ? 'b' : 'a'] === v) return; setSel({ ...sel, [menu.k]: v }); setMenu(null); };
  useEffect(() => {
    if (!menu) return;
    const other = sel[menu.k === 'a' ? 'b' : 'a'];
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopImmediatePropagation(); setMenu(null); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setFocus((f) => { let n = f; for (let k = 0; k < rows.length; k++) { n = (n + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length; if (rows[n].v !== other) break; } return n; });
      } else if (e.key === 'Enter') { e.preventDefault(); choose(rows[focus].v); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (k: 'a' | 'b') => (
    <button className="vpill" onClick={(e) => (menu?.k === k ? setMenu(null) : openMenu(k, e.currentTarget))} aria-haspopup="listbox" aria-expanded={menu?.k === k}
      aria-label={`${k === 'b' ? 'Before' : 'After'} version: ${opts.find((o) => o.v === sel[k])?.n}`} data-value={sel[k]} data-testid={`cmp-${k}`}>
      {opts.find((o) => o.v === sel[k])?.n}<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  );
  return (
    <div ref={root} className={`cmpfull${out ? ' out' : ''}`} role="dialog" aria-label="Compare versions" data-testid="compare-ui" style={{ ['--ar' as string]: ar }}>
      {/* the window on tablets + computers (display:contents on phones, so the phone layout is unchanged) */}
      <div className="cmpwin" data-testid="cmp-win">
      <div className="top"><span style={{ width: 38 }} /><span className="title" style={{ color: '#fff' }}><span>Compare</span></span>
        <button className="ib cx" onClick={onClose} aria-label="Close" data-testid="compare-close"><Ic n="x" /></button></div>
      {/* the Before / After version pickers in a bar ABOVE the picture (they used to sit on top of it, hiding the room) */}
      <div className="cmpbar" data-testid="cmp-bar">
        <span className="vsel b"><small>Before</small>{pick('b')}</span><span className="vsel a"><small>After</small>{pick('a')}</span>
      </div>
      <div className="cmpbox" style={{ ['--x' as string]: `${x}%` }}>
        {src.b && <img src={src.b} alt="Before" onLoad={(e) => { const i = e.currentTarget; if (i.naturalWidth && i.naturalHeight) setAr(i.naturalWidth / i.naturalHeight); }} />}{src.a && <img className="aft" src={src.a} alt="After" />}
        <span className="ln" /><span className="hd"><Ic n="lr" s={16} /></span>
        <input type="range" min={0} max={100} value={x} onChange={(e) => setX(+e.target.value)} aria-label="Slide to compare" />
        {/* was (pickers over the picture): <span className="vsel b"><small>Before</small>{pick('b')}</span><span className="vsel a"><small>After</small>{pick('a')}</span> */}
      </div>
      <p className="cmpnote">Drag left and right to compare · a version can’t be on both sides</p>
      </div>
      {menu && (
        <div className="vmwrap" onPointerDown={(e) => { if (e.target === e.currentTarget) setMenu(null); }} data-testid="cmp-menu-wrap">
          <div className="vmenu" role="listbox" aria-label={menu.k === 'b' ? 'Before version' : 'After version'} style={{ ['--mx' as string]: `${menu.x}px`, ['--my' as string]: `${menu.y}px` }} data-testid="cmp-menu">
            {rows.map((o, i) => {
              const other = sel[menu.k === 'a' ? 'b' : 'a'] === o.v, on = sel[menu.k] === o.v;
              return (
                <button key={o.v} role="option" aria-selected={on} aria-disabled={other} disabled={other} className={`vrow${on ? ' on' : ''}${i === focus ? ' kb' : ''}`} onClick={() => choose(o.v)} onPointerEnter={() => !other && setFocus(i)} data-testid={`cmp-opt-${o.v}`}>
                  {thumbs[o.v] ? <img src={thumbs[o.v]} alt="" /> : <span className="vth" />}
                  <span className="vt"><b>{o.n}</b><span>{what(o.v)}</span></span>
                  {other ? <em>{menu.k === 'b' ? 'On After' : 'On Before'}</em> : on ? <svg className="ck" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg> : null}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function QrCode({ text }: { text: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return <div className="qr" role="img" aria-label="QR code of your design link" data-qr={text} dangerouslySetInnerHTML={{ __html: qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }) }} />;
}

/** "Riya’s living room · 360Eye" (or "360Eye · Living room" without a name). */
export const caption = (first: string, room: string) => (first ? `${first}’s ${room.toLowerCase()} · 360Eye` : `360Eye · ${room}`);

/** The design photo as a JPG download: the photo as it is, and a dark band under it with the light logo and the room name. */
export async function downloadDesign(assets: RoomAssets, data: StudioData, choices: Record<string, Choice>, drawn: ReturnType<typeof useStore.getState>['drawn'][string], first: string, aiSrc?: string | null) {
  const [W, H] = assets.room.size;
  /* DISABLED: download-band — the old saved image: the AI picture stretched into the room photo's W x H box (its own shape
     was lost) and a thin band with the 360Eye logo + caption only (no products). Replaced by designImage.ts (picture at its
     own shape + a product bar with name and code per line + the showroom owner's logo). Restore: put this back and drop
     the makeDesignImage lines below.
  const c = document.createElement('canvas');
  const band = Math.round(H * 0.09);
  c.width = W; c.height = H + band;
  const g = c.getContext('2d')!;
  const pic = document.createElement('canvas'); pic.width = W; pic.height = H;
  // the version's AI picture when there is one, else the studio's own preview
  const shot = aiSrc ? await loadImage(aiSrc).catch(() => null) : null;
  if (shot) g.drawImage(shot, 0, 0, W, H);
  else { await composite(pic.getContext('2d')!, assets, data, layerSpecs(assets, choices, drawn ?? [])); g.drawImage(pic, 0, 0); }
  g.fillStyle = '#0E0E10'; g.fillRect(0, H, W, band);
  const lh = band * 0.66, mark = new Image();
  mark.src = URL.createObjectURL(new Blob([logoSvg.replace(/fill="#[0-9A-Fa-f]{6}"/g, 'fill="#F3EFE8"')], { type: 'image/svg+xml' })); // one-colour light logo on dark
  await mark.decode().catch(() => {});
  if (mark.width) g.drawImage(mark, band * 0.3, H + (band - lh) / 2, lh * 0.69, lh);
  URL.revokeObjectURL(mark.src);
  g.fillStyle = '#F3EFE8'; g.font = `600 ${Math.round(band * 0.3)}px -apple-system, system-ui, sans-serif`; g.textBaseline = 'middle';
  g.fillText(caption(first, useStore.getState().rooms.find((r) => r.id === assets.room.id)?.name ?? assets.room.name), band * 0.3 + lh * 0.69 + band * 0.25, H + band / 2);
  */
  // the version's AI picture when there is one (at its own shape), else the studio's own preview (the photo's W x H)
  // any failure (picture not loading, canvas too big) says so instead of leaving the button on "Saving…" with no file
  try {
  const shot = aiSrc ? await loadImage(aiSrc).catch(() => null) : null;
  let photo: HTMLImageElement | HTMLCanvasElement | null = shot;
  if (!photo) { const pic = document.createElement('canvas'); pic.width = W; pic.height = H; await composite(pic.getContext('2d')!, assets, data, layerSpecs(assets, choices, drawn ?? [])); photo = pic; }
  const roomName = useStore.getState().rooms.find((r) => r.id === assets.room.id)?.name ?? assets.room.name;
  const lines = await designLines(data, assets, roomName, choices, drawn ?? []).catch(() => []);
  // DISABLED: design-image-v2 (caption title) — const { canvas: c } = await makeDesignImage(photo, { title: caption(first, roomName), lines, logoSvg });
  const { canvas: c } = await makeDesignImage(photo, { title: designTitle(first, roomName), lines, logoSvg });
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.9));
  if (!blob) throw new Error('no image');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `360eye-${assets.room.id}-design.jpg`;
  document.body.appendChild(a); a.click(); a.remove();   // in the page: Firefox / iPad Safari ignore a detached link
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  useStore.getState().notify('Image saved');
  } catch (e) { console.error('save image failed', e); useStore.getState().notify('We could not save the image. Please try again.'); }
}

/** The visitor's first name (empty before the details screen and after New visitor). */
export const firstOf = firstName;

/** The link the visitor takes home opens the design page: s=1, and the first name only (never phone or email). */
export const shareLink = (path: string, first: string) => (path === '/' ? path : `${path}${path.includes('?') ? '&' : '?'}s=1${first ? `&n=${encodeURIComponent(first.slice(0, 20))}` : ''}`);

/** The room a take-home link opens: this room, or, on the visitor's own photo (never part of a link), the first catalogue
 *  room with choices, else the first catalogue room. So QR / Copy / WhatsApp always carry the ?s=1 design page. */
export const linkRoomOf = (roomId: string, choices: Record<string, Record<string, Choice>>, rooms: { id: string }[]) =>
  !isCustom(roomId) ? roomId
    : Object.keys(choices).find((r) => !isCustom(r) && Object.keys(choices[r] ?? {}).length) ?? rooms.find((r) => !isCustom(r.id))?.id ?? roomId;

/** Finish this visit: QR and link to the design, WhatsApp to the client, copy, new visitor. */
function Finish({ assets, data, onClose }: { assets: RoomAssets; data: StudioData; onClose(): void }) {
  const choices = useStore((s) => s.choices);
  const lead = useStore((s) => s.lead);
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const staff = useStaff();
  const client = isClient(useAuth((st) => st.user));
  const t = useRef(0);
  const rooms = useStore((s) => s.rooms);
  // was: encodeDesign(assets.room.id, choices, data) -> "/" (the bare site) on the visitor's own photo
  useEffect(() => { let live = true; encodeDesign(linkRoomOf(assets.room.id, choices, rooms), choices, data).then((p) => live && setLink(location.origin + shareLink(p, firstOf(lead?.name)))); return () => { live = false; window.clearTimeout(t.current); }; }, [assets, choices, data, lead, rooms]);
  const first = firstOf(lead?.name);
  const drawn = useStore((s) => s.drawn[assets.room.id]);
  const [saving, setSaving] = useState(false);
  /* DISABLED: design-image-v1 (saveImage) — only the version's own AI picture (not a picture opened from the list, the
     version being edited, a kept Compare option or a ready look): the download could differ from the screen.
  const saveImage = async () => { setSaving(true); const st = useStore.getState(), id = assets.room.id, v = st.versions[id]?.[st.verCur[id] ?? 0];
    await downloadDesign(assets, data, choices[id] ?? {}, drawn ?? [], first, v?.ai ? st.ai[id]?.find((x) => `ai${x.version}` === v.ai)?.resultUrl : null); setSaving(false); }; */
  // the picture on the room screen now (designImage.ts shownPicture) with every product of that version
  const saveImage = async () => { setSaving(true); try { const s = await shownPicture(data, assets); await downloadDesign(assets, data, s.choices, s.drawn ?? drawn ?? [], first, s.url); } finally { setSaving(false); } };
  const wa = () => {
    const id = assets.room.id, st = useStore.getState(), nm = st.rooms.find((r) => r.id === id)?.name ?? assets.room.name;
    const msg = `Hi ${first || 'there'}, here is your ${BRAND} interior design (${nm}, ${roomSizeLine(id, nm, st.roomSizes[id] ?? 'Medium')}): ${link}`;
    st.flagVisit('wa');   // lead score signal (auth.ts suggestScore)
    window.open(`https://wa.me/${lead?.phone ? `91${lead.phone}` : ''}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); } catch { useStore.getState().notify('Could not copy. Long-press the link to copy it.'); return; }
    setCopied(true);
    t.current = window.setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="sheet" style={{ textAlign: 'center' }} role="dialog" aria-label="Finish this visit" data-testid="takehome">
      <div className="sh"><b>{client ? 'Share your design' : 'Finish this visit'}</b><button className="x" onClick={onClose} aria-label="Close" data-testid="finish-close"><Ic n="x" s={16} /></button></div>
      <p className="sub" style={{ margin: '-4px 0 0' }}>Share {first || 'the client'}’s design. They scan or open the link.</p>
      <StaffLogo h={34} className="logo-qr" />
      {link ? <QrCode text={link} /> : <div className="qr" />}
      <div className="link" data-testid="design-link">{link}</div>
      <div className="stack">
        <button className="btn pri" onClick={wa} disabled={!link} data-testid="share"><Ic n="wa" s={17} />Send to client on WhatsApp</button>
        <button className="btn sec" onClick={copy} disabled={!link} data-testid="copy-link"><Ic n="copy" s={16} />{copied ? 'Copied ✓' : 'Copy link'}</button>
        <button className="btn sec" onClick={saveImage} disabled={saving} data-testid="save-image"><Ic n="M12 4v11M7 10l5 5 5-5M5 20h14" s={16} />{saving ? 'Saving…' : 'Save image'}</button>
        {/* DISABLED: Design kit PDF — was: <KitButtons data={data} roomId={assets.room.id} link={link} /> */}
        {/* DISABLED: client-home — "Start a new visitor" for a Client. Was: {staff && <button … data-testid="tool-new">Start a new visitor</button>} */}
        {staff && !client && <button className="btn sec" onClick={() => window.dispatchEvent(new CustomEvent('eye:new-visitor'))} data-testid="tool-new">Start a new visitor</button>}
      </div>
      {isCustom(assets.room.id) && <p className="note">Your photo is not part of the link: it shows the other rooms’ designs.</p>}
    </div>
  );
}

