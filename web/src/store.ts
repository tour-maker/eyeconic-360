// Store (Zustand): the single source of truth for rooms, selection, choices, history and the session.
import { create } from 'zustand';
import { isEmpty, type StudioData } from './data';
import { keepLead, loadLead, saveLead, type Lead } from './lead';
import type { RoomSize } from './roomSize';
import type { Tier } from './tier';
import type { AiGen, AiRoom, EarlierDesign } from './aiClient';
import type { Choice } from './types';

export type Theme = 'light' | 'dark';
/** Dark only, whatever the device setting. */
const initialTheme = (): Theme => 'dark';

/** A brush stroke in photo pixels: the painted area is every point within r of the line. */
export interface Stroke { r: number; points: [number, number][] }
/** An area the visitor drew themselves: an outline (polygon) and/or brush strokes. */
export interface DrawnArea { id: string; label: string; cat?: string; whole?: boolean; polygon?: [number, number][]; strokes?: Stroke[] }
export type DrawTool = 'outline' | 'brush';

export type Step4 = 'type' | 'variant' | 'finish' | 'colour';

/** One undo step: one object, or several at once (a ready look, a suggestion). */
interface Step { roomId: string; items: { objectId: string; before: Choice | undefined; after: Choice | undefined }[]; label: string; text?: string }
/** The last change, for the island ("Floor -> Italian marble"), the design strip and the undo toast. */

/** details -> how to start -> choose a room -> design (take home is a sheet over it) */
/** The visitor's own photos: room ids custom, custom-2, custom-3 … */
export const isCustom = (id: string | null | undefined) => !!id && (id === 'custom' || id.startsWith('custom-'));

/** The visitor's first name, first letter capitalised ("harsh dave" -> "Harsh"); '' when there is none. */
export const firstName = (name?: string | null) => { const f = (name ?? '').trim().split(/\s+/)[0] ?? ''; return f ? f.charAt(0).toLocaleUpperCase() + f.slice(1) : ''; };

/** Same choices, whatever the key order. */
export const verKey = (c: Record<string, unknown> | undefined) => JSON.stringify(Object.keys(c ?? {}).sort().map((k) => [k, c![k]]));

export type Screen = 'details' | 'how' | 'rooms' | 'setup' | 'room' | 'shared';
/** A saved version of a room's design (V1 the photo with the chosen theme, then V2, V3… the visitor's changes). */
/** A version = the original photo + its choices (one layer per changed part). Generate preview starts from the version on
 *  show: new version = its choices + the pending changes; later versions stay as they are. */
export interface Version { label: string; choices: Record<string, Choice>; /** the AI picture made for this version ('ai3'), when the AI made it */ ai?: string;
  /** stable id, so an AI picture that arrives later finds its version */ id?: string; /** made by editing this AI picture ('ai3'): shown until its own is ready */ from?: string; /** index of the version it was built on */ base?: number;
  /** what this version changed against the version it was built on, saved when it was made (null = back to the original) */ changed?: Record<string, Choice | null>;
  /** the products sent with its AI picture (aiClient picks), saved when they were sent: the design kit lists exactly these */ sent?: unknown[];
  /** made by "Keep this" in Compare: the options that were compared (the PDF kit and History list them offline) */ compared?: Compared }
/** The options compared for a kept version (kept = the one that became this version). */
export interface Compared { setId: string | null; category: string; options: { label: string; price?: number | null; imageUrl?: string | null; kept: boolean }[] }
/** The AI working on a version in the background ("AI 2 of 5"). */
export interface AiRun { vid: string; done: number; total: number; current: string; queued?: boolean }
/** Compare: up to 3 options of ONE category (one object / drawn area) to see side by side. options[0] is the category's
 *  saved single choice; Generate makes one AI picture per option (with every other choice as it is). */
export interface CompareSet { roomId: string; objectId: string; cat: string; options: Choice[] }
/** One picture of a compare run: waiting, being made, done (its picture) or failed. */
export interface CmpShot { choice: Choice; status: 'waiting' | 'running' | 'done' | 'failed'; url?: string; version?: number; error?: string; picks?: unknown[]; /** the server generation id of its AI picture */ generationId?: string; /** the server's progress while it is made */ progress?: { done: number; total: number; current: string }; /** compare keeps all: the room version (V-n) this picture was saved as */ kept?: number }
/** The pictures made for a compare set (not versions: "Keep this" makes one the next version, the others are dropped). */
export interface CmpRun { roomId: string; objectId: string; cat: string; shots: CmpShot[]; /** the saved compare set (compareClient), null until saved / offline */ setId?: string | null; /** compare keeps all: the version index the pictures are built on, and its choices */ base?: number; baseChoices?: Record<string, Choice> }

interface State {
  data: StudioData | null;
  rooms: { id: string; name: string }[];
  roomId: string;
  selectedId: string | null;
  /** category filter for the hotspots (null = all) */
  category: string | null;
  /** a category whose objects are being chosen from (panel open, no object yet) */
  chooser: string | null;
  /** panel step per object, so rotating or reopening keeps the place */
  steps: Record<string, Step4>;
  /** room-wide requests typed in the prompt box (saved with the lead until AI is connected) */
  requests: Record<string, string[]>;
  /** the last change, for the island ("Floor -> Marble · Indian") */
  /** "Your design" sheet */
  /** bottom sheet height */
  theme: Theme;
  /** welcome screen first; a design link opens straight into its room */
  screen: Screen;
  /** the visitor's details (step 1) */
  lead: Lead | null;
  /** this visit, for the staff's end-of-visit lead score (auth.ts suggestScore): when it started, PDF kit made, WhatsApp shared */
  visit: { at: number; kit: boolean; wa: boolean };
  flagVisit(k: 'kit' | 'wa'): void;
  /** roomId -> objectId -> choice */
  choices: Record<string, Record<string, Choice>>;
  drawn: Record<string, DrawnArea[]>;
  undo: Step[];
  redo: Step[];
  log: Record<string, string[]>;
  visitorId: string;
  startedAt: string;
  compare: boolean;
  drawMode: boolean;
  /** Own photo: the category the visitor tapped before drawing (its items are offered for the drawn area). */
  drawCat: { id: string; name: string } | null;
  setDrawCat(c: { id: string; name: string } | null): void;
  drawTool: DrawTool;
  toast: string | null;
  /** the toast carries an Undo button (undoes the last step) */
  toastUndo: boolean;
  /** room size and theme (ready look id) picked before the room opens; the theme is applied once the room loads */
  size: 'Small' | 'Medium' | 'Large';
  /** per room: Small / Medium / Large (src/roomSize.ts; missing = Medium) */
  roomSizes: Record<string, RoomSize>;
  setRoomSize(roomId: string, size: RoomSize): void;
  /** the visitor's budget (Value / Premium / Luxury), saved with the lead; null = not asked yet */
  budget: Tier | null;
  setBudget(b: Tier): void;
  look: string | null;
  pendingLook: boolean;
  /** uploaded photos: the theme picked for each, until its V2 is made */
  themeFor: Record<string, string>;
  versions: Record<string, Version[]>;
  verCur: Record<string, number>;
  /** true once a design link in the URL has been read */
  ready: boolean;

  init(data: StudioData, rooms: { id: string; name: string }[], roomId: string | null, choices: Record<string, Record<string, Choice>>): void;
  start(roomId: string): void;
  go(screen: Screen): void;
  setLead(l: Lead): void;
  setRoom(id: string): void;
  /** Open one object (or close with null). Leaves any category picker: each category keeps to itself. */
  select(id: string | null): void;
  /** A tile of the open category picker: opens its object (the picker stays under it; saving or closing the editor goes to the room screen). */
  selectInChooser(id: string): void;
  setCategory(id: string | null): void;
  setChooser(id: string | null): void;
  setStep(objectId: string, step: Step4): void;
  addRequest(text: string): void;
  removeRequest(i: number): void;
  setTheme(t: Theme): void;
  setChoice(objectId: string, choice: Choice | undefined, label: string): void;
  /** change several objects in one undo step; text is what the island says ("Look: Modern") */
  applyMany(changes: Record<string, Choice | undefined>, label: string, text?: string): void;
  undoStep(): void;
  redoStep(): void;
  addDrawn(area: DrawnArea): void;
  /** The drawn area being moved / reshaped (draw mode opened on it), else null. */
  editArea: string | null;
  editDrawn(id: string): void;
  updateDrawn(id: string, shape: Pick<DrawnArea, 'polygon' | 'strokes'>): void;
  /** Give an outlined part its category (asked after drawing without one); its editor then opens for that category. */
  setDrawnCat(id: string, cat: string, label: string): void;
  setCompare(on: boolean): void;
  setDrawMode(on: boolean): void;
  setDrawTool(t: DrawTool): void;
  /** open the visitor's own image (already registered in the loader as room "custom") */
  openCustom(name: string): void;
  /** open several of the visitor's own photos (ids custom, custom-2, …), the first one on screen */
  openCustoms(list: { id: string; name: string; thumb?: string }[]): void;
  /** small pictures of the visitor's own photos (kept in this tab only) */
  customThumbs: Record<string, string>;
  /** AI pictures per room (done ones, oldest first), the picture Compare should open on, and the visitor's earlier work from the server */
  ai: Record<string, AiGen[]>;
  compareAi: string | null;
  /** the AI picture shown in the main view (instead of the studio's own preview), or null */
  viewAi: { roomId: string; version: number } | null;
  setViewAi(roomId: string, version: number | null): void;
  /** per room: the AI working in the background on a version (null when idle) */
  aiRun: Record<string, AiRun | null>;
  /** versions (by id) whose AI picture could not be made: an own photo then shows the quick preview for them */
  aiFailed: Record<string, boolean>;
  setAiRun(roomId: string, run: AiRun | null): void;
  /** link an AI picture that arrived later to its version (by version id) */
  linkAi(roomId: string, vid: string, ai: string): void;
  /** keep the products sent with a version's AI picture on that version (the design kit lists them) */
  noteSent(roomId: string, vid: string, sent: unknown[]): void;
  earlier: AiRoom[];
  /** the visitor's designs from earlier visits (quick-preview versions, api/history designs) */
  earlierDesigns: EarlierDesign[];
  /** the one category with several options to compare (null = none) */
  compareSet: CompareSet | null;
  setCompareSet(c: CompareSet | null): void;
  /** the compare pictures being made / made (null = none) */
  cmpRun: CmpRun | null;
  setCmpShot(i: number, patch: Partial<CmpShot>): void;
  /** first name from a shared design link (…&n=Riya), shown on the design page only */
  sharedName: string;
  notify(msg: string, undo?: boolean): void;
  /** replace the room's choices with a version's, as one undo step */
  loadChoices(target: Record<string, Choice>, label: string): void;
  saveVersion(label: string): void;
  /** Generate preview: the pending changes become one new version (V2, V3…) */
  generateVersion(label?: string, ai?: string): void;
  /** show a saved version (its choices, no pending changes) */
  openVersion(i: number): void;
  /** an AI picture is on show and the visitor starts changing it: it becomes the current version */
  /** every AI picture of the room that is no version yet becomes one */
  adoptPictures(roomId: string): void;
  adoptViewed(): void;
  /** throw away the pending changes: back to the current version */
  discardPending(): void;
  newVisitor(): void;
}

const newId = () => `s_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}_${Math.random().toString(36).slice(2, 7)}`;

let toastTimer: number | undefined;

export const useStore = create<State>((set, get) => ({
  data: null,
  rooms: [],
  roomId: '',
  selectedId: null,
  category: null,
  chooser: null,
  customThumbs: {},
  ai: {},
  compareAi: null,
  viewAi: null,
  setViewAi: (roomId, version) => set({ viewAi: version == null ? null : { roomId, version } }),
  aiRun: {},
  aiFailed: {},
  setAiRun: (roomId, run) => set((s) => ({ aiRun: { ...s.aiRun, [roomId]: run } })),
  linkAi: (roomId, vid, ai) => set((s) => ({ versions: { ...s.versions, [roomId]: (s.versions[roomId] ?? []).map((v) => (v.id === vid ? { ...v, ai } : v)) } })),
  noteSent: (roomId, vid, sent) => set((s) => ({ versions: { ...s.versions, [roomId]: (s.versions[roomId] ?? []).map((v) => (v.id === vid ? { ...v, sent: JSON.parse(JSON.stringify(sent)) } : v)) } })),
  earlier: [],
  earlierDesigns: [],
  compareSet: null,
  setCompareSet: (compareSet) => set({ compareSet }),
  cmpRun: null,
  setCmpShot: (i, patch) => set((s) => (s.cmpRun ? { cmpRun: { ...s.cmpRun, shots: s.cmpRun.shots.map((x, j) => (j === i ? { ...x, ...patch } : x)) } } : {})),
  sharedName: '',
  steps: {},
  requests: {},
  theme: initialTheme(),
  screen: loadLead() ? 'how' : 'details',
  lead: loadLead(),
  visit: { at: Date.now(), kit: false, wa: false },
  flagVisit: (k) => set((s) => ({ visit: { ...s.visit, [k]: true } })),
  choices: {},
  drawn: {},
  undo: [],
  redo: [],
  log: {},
  visitorId: newId(),
  startedAt: new Date().toISOString(),
  compare: false,
  drawMode: false,
  drawCat: null,
  setDrawCat: (drawCat) => set({ drawCat }),
  drawTool: 'outline',
  toast: null,
  toastUndo: false,
  size: 'Medium',
  roomSizes: {},
  setRoomSize: (roomId, size) => set((s) => ({ size, roomSizes: { ...s.roomSizes, [roomId]: size } })),
  budget: (() => { const b = loadLead()?.budget; return b === 'value' || b === 'premium' || b === 'luxury' ? b : null; })(),
  setBudget: (budget) => {
    set({ budget });
    const l = get().lead;
    if (!l || l.budget === budget) return;
    const next = { ...l, budget, updatedAt: new Date().toISOString() };
    keepLead(next); saveLead(next); set({ lead: next });
  },
  look: null,
  pendingLook: false,
  themeFor: {},
  versions: {},
  verCur: {},
  ready: false,

  // a visitor may tap Start (or open their own photo) before the data arrives: keep what they chose
  init: (data, rooms, roomId, choices) =>
    set((s) => ({
      data,
      rooms: [...rooms, ...s.rooms.filter((r) => isCustom(r.id))],
      roomId: roomId ?? (s.screen === 'room' && s.roomId ? s.roomId : rooms[0]?.id ?? ''),
      choices: { ...choices, ...Object.fromEntries(Object.entries(s.choices).filter(([k]) => isCustom(k))) },
      ready: true,
      screen: roomId || s.screen === 'room' ? 'room' : s.screen,
    })),
  start: (roomId) => set({ roomId, screen: 'room', selectedId: null, category: null, chooser: null }),
  go: (screen) => set({ screen, selectedId: null, compare: false, drawMode: false }),
  setLead: (lead) => {
    saveLead(lead);
    const b = lead.budget;
    // a new visitor (not the same one saving again): the visit clock starts now
    if (get().lead?.id !== lead.id) set({ visit: { at: Date.now(), kit: false, wa: false } });
    set({ lead, screen: 'how', visitorId: lead.id, ...(b === 'value' || b === 'premium' || b === 'luxury' ? { budget: b } : {}) });
  },
  setRoom: (id) => set({ roomId: id, selectedId: null, chooser: null, category: null, compare: false, drawMode: false }),
  // a plain select (category bar, photo tap, chip, Escape) always drops the picker: a picker left over from another
  // category made finishing this object open that category's picker (BUG: Floor done -> Decor opened)
  select: (id) => { if (id) get().adoptViewed(); set({ selectedId: id, drawMode: false, chooser: null, category: null }); },
  selectInChooser: (id) => { get().adoptViewed(); set({ selectedId: id, drawMode: false }); },
  setCategory: (id) => set({ category: id, selectedId: null }),
  setChooser: (id) => { if (id) get().adoptViewed(); set({ chooser: id, selectedId: null, category: id, drawMode: false }); },
  setStep: (objectId, step) => set((s) => ({ steps: { ...s.steps, [objectId]: step } })),
  addRequest: (text) => { get().adoptViewed(); set((s) => ({ requests: { ...s.requests, [s.roomId]: [...(s.requests[s.roomId] ?? []), text.slice(0, 300)] } })); },
  removeRequest: (i) => set((s) => ({ requests: { ...s.requests, [s.roomId]: (s.requests[s.roomId] ?? []).filter((_, j) => j !== i) } })),
  setTheme: () => set({ theme: 'dark' }), // dark only
  setChoice: (objectId, choice, label) => get().applyMany({ [objectId]: choice }, label),
  applyMany: (changes, label, text) => {
    const { roomId, choices, undo, log } = get();
    const room = { ...(choices[roomId] ?? {}) };
    const items = Object.entries(changes).map(([objectId, choice]) => {
      const before = room[objectId];
      if (choice && !isEmpty(choice)) room[objectId] = choice;
      else delete room[objectId];
      return { objectId, before, after: choice };
    });
    if (!items.length) return;
    set({
      choices: { ...choices, [roomId]: room },
      undo: [...undo, { roomId, items, label, text }].slice(-200),
      redo: [],
      log: { ...log, [roomId]: [...(log[roomId] ?? []), label] },
    });
  },
  undoStep: () => {
    const { undo, redo, choices } = get();
    const step = undo[undo.length - 1];
    if (!step) return;
    const room = { ...(choices[step.roomId] ?? {}) };
    // undo takes back the last pending change only: saved versions are never touched (Generate preview clears the history)
    for (const it of step.items) {
      if (it.before) room[it.objectId] = it.before;
      else delete room[it.objectId];
    }
    set({ choices: { ...choices, [step.roomId]: room }, undo: undo.slice(0, -1), redo: [...redo, step], roomId: step.roomId });
  },
  redoStep: () => {
    const { undo, redo, choices } = get();
    const step = redo[redo.length - 1];
    if (!step) return;
    const room = { ...(choices[step.roomId] ?? {}) };
    for (const it of step.items) {
      if (it.after && !isEmpty(it.after)) room[it.objectId] = it.after;
      else delete room[it.objectId];
    }
    set({ choices: { ...choices, [step.roomId]: room }, redo: redo.slice(0, -1), undo: [...undo, step], roomId: step.roomId });
  },
  addDrawn: (area) => {
    const { roomId, drawn } = get();
    set({ drawn: { ...drawn, [roomId]: [...(drawn[roomId] ?? []), area] }, selectedId: area.id, drawMode: false, chooser: null, category: null });
  },
  setDrawnCat: (id, cat, label) => {
    const { roomId, drawn } = get();
    set({ drawn: { ...drawn, [roomId]: (drawn[roomId] ?? []).map((d) => (d.id === id ? { ...d, cat, label } : d)) }, selectedId: id, drawMode: false });
  },
  setDrawTool: (drawTool) => set({ drawTool }),
  editArea: null,
  editDrawn: (id) => {
    get().adoptViewed();
    const area = (get().drawn[get().roomId] ?? []).find((d) => d.id === id);
    if (!area || area.whole) return;
    set({ drawMode: true, editArea: id, drawTool: area.polygon ? 'outline' : 'brush', drawCat: null, compare: false, selectedId: null, chooser: null, category: null });
  },
  updateDrawn: (id, shape) => {
    const { roomId, drawn, choices } = get();
    const list = drawn[roomId] ?? [], old = list.find((d) => d.id === id);
    set({ drawMode: false, editArea: null, selectedId: id });
    if (!old || JSON.stringify([old.polygon, old.strokes]) === JSON.stringify([shape.polygon, shape.strokes])) return;
    set({ drawn: { ...drawn, [roomId]: list.map((d) => (d.id === id ? { id: d.id, label: d.label, cat: d.cat, ...shape } : d)) } });
    const c = choices[roomId]?.[id];
    if (c) get().setChoice(id, { ...c, shape: Date.now() }, `${id}:shape`);
  },
  openCustom: (name) => get().openCustoms([{ id: 'custom', name }]),
  openCustoms: (list) =>
    set((s) => {
      const strip = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).filter(([k]) => !isCustom(k)));
      const each = <T,>(v: () => T) => Object.fromEntries(list.map((r) => [r.id, v()]));
      return {
        rooms: [...s.rooms.filter((r) => !isCustom(r.id)), ...list.map(({ id, name }) => ({ id, name }))],
        customThumbs: Object.fromEntries(list.map((r) => [r.id, r.thumb ?? ''])),
        roomId: list[0].id,
        screen: 'room',
        selectedId: null,
        chooser: null,
        category: null,
        compare: false,
        drawMode: false,
        choices: { ...strip(s.choices), ...each(() => ({})) },
        drawn: { ...strip(s.drawn), ...each(() => []) },
        undo: s.undo.filter((u) => !isCustom(u.roomId)),
        ai: strip(s.ai),        // the photo before had its own pictures under the same room ids
        viewAi: null,
        redo: [],
        versions: { ...strip(s.versions), ...each(() => [{ label: 'Original', choices: {} }]) },
        verCur: { ...strip(s.verCur), ...each(() => 0) },
        requests: strip(s.requests),
        roomSizes: strip(s.roomSizes),
        pendingLook: false,
        themeFor: {},
        compareSet: null,
        cmpRun: null,
      };
    }),
  setCompare: (on) => set({ compare: on, drawMode: false }),
  setDrawMode: (on) => { if (on) get().adoptViewed(); set({ drawMode: on, editArea: null, compare: false, selectedId: on ? null : get().selectedId }); },
  notify: (msg, undo = false) => {
    window.clearTimeout(toastTimer);
    set({ toast: msg, toastUndo: undo });
    toastTimer = window.setTimeout(() => set({ toast: null, toastUndo: false }), undo ? 4000 : Math.max(3200, Math.min(9000, msg.length * 70)));   // a longer sentence stays long enough to read
  },
  loadChoices: (target, label) => {
    const now = get().choices[get().roomId] ?? {};
    const changes: Record<string, Choice | undefined> = {};
    for (const k of new Set([...Object.keys(now), ...Object.keys(target)])) if (JSON.stringify(now[k]) !== JSON.stringify(target[k])) changes[k] = target[k];
    if (Object.keys(changes).length) get().applyMany(changes, label);
  },
  generateVersion: (label = '', ai) => {
    get().saveVersion(label);
    if (ai) set((s) => { const list = [...(s.versions[s.roomId] ?? [])]; list[list.length - 1] = { ...list[list.length - 1], ai }; return { versions: { ...s.versions, [s.roomId]: list } }; });
    // the pending changes are now a version: undo starts again from here
    set((s) => ({ undo: s.undo.filter((u) => u.roomId !== s.roomId), redo: s.redo.filter((u) => u.roomId !== s.roomId) }));
  },
  openVersion: (i) => {
    const { roomId, versions, verCur, choices, undo, redo } = get();
    const v = (versions[roomId] ?? [])[i];
    if (!v) return;
    set({ choices: { ...choices, [roomId]: { ...v.choices } }, verCur: { ...verCur, [roomId]: i },
      undo: undo.filter((u) => u.roomId !== roomId), redo: redo.filter((u) => u.roomId !== roomId), selectedId: null, chooser: null });
  },
  // An "AI 3" picture from an earlier visit belongs to no version here, so editing it used to work on the version
  // underneath (often the original photo). It is made a version first; changes not generated yet come along.
  // An earlier room reopened: EVERY AI picture made for it is a version (V2, V3…, oldest first), not only the newest one,
  // so the versions row holds as many pictures as the Start screen's History counted.
  adoptPictures: (roomId) => {
    const { versions, ai } = get();
    const list: Version[] = versions[roomId] ?? [{ label: 'Original', choices: {} }];
    const urlOf = (key?: string) => (ai[roomId] ?? []).find((g) => `ai${g.version}` === key)?.resultUrl;
    const seen = new Set(list.map((v) => urlOf(v.ai)).filter(Boolean)), have = new Set(list.map((v) => v.ai));
    const added: Version[] = [];
    for (const g of [...(ai[roomId] ?? [])].sort((a, b) => a.version - b.version)) {
      if (!g.resultUrl || have.has(`ai${g.version}`) || seen.has(g.resultUrl)) continue;   // the same saved picture only once
      seen.add(g.resultUrl);
      added.push({ label: 'AI picture', choices: {}, id: `v${Date.now().toString(36)}${g.version}${Math.random().toString(36).slice(2, 6)}`, base: 0, changed: {}, ai: `ai${g.version}` });
    }
    if (!added.length) return;
    let next = [...list, ...added];
    if (next.length > 20) next = [next[0], ...next.slice(-19)];
    set({ versions: { ...versions, [roomId]: next } });
  },
  adoptViewed: () => {
    const { roomId, viewAi, versions, verCur, choices } = get();
    if (!viewAi || viewAi.roomId !== roomId) return;
    const ai = `ai${viewAi.version}`;
    let list: Version[] = versions[roomId] ?? [{ label: 'Original', choices: {} }];
    const cur = Math.min(verCur[roomId] ?? 0, list.length - 1);
    set({ viewAi: null });
    if (list[cur]?.ai === ai) return;
    const now = choices[roomId] ?? {}, was = list[cur]?.choices ?? {};
    const pending = Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(was[k])));
    let at = list.findIndex((v) => v.ai === ai);
    if (at < 0) {
      list = [...list, { label: 'AI picture', choices: {}, id: `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, base: cur, changed: {}, ai }];
      if (list.length > 20) list = [list[0], ...list.slice(-19)];
      at = list.length - 1;
      set({ versions: { ...versions, [roomId]: list } });
    }
    get().openVersion(at);
    if (Object.keys(pending).length) set((s) => ({ choices: { ...s.choices, [roomId]: { ...s.choices[roomId], ...pending } } }));
  },
  // DISABLED: discardPending (plain) — replaced: discarding also drops this room's compare options (they are pending changes too)
  // discardPending: () => get().openVersion(Math.min(get().verCur[get().roomId] ?? 0, (get().versions[get().roomId] ?? []).length - 1)),
  discardPending: () => { if (get().compareSet?.roomId === get().roomId) set({ compareSet: null }); get().openVersion(Math.min(get().verCur[get().roomId] ?? 0, (get().versions[get().roomId] ?? []).length - 1)); },
  saveVersion: (label) => {
    const { roomId, versions, verCur, choices } = get();
    // built on the version on show (its choices + the pending ones); appended, so later versions stay
    const id = `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const now = { ...(choices[roomId] ?? {}) }, was = (versions[roomId] ?? [])[verCur[roomId] ?? 0]?.choices ?? {};
    // what this version changes, kept with it now (the design kit's version page), so later edits cannot alter it
    const changed: Record<string, Choice | null> = {};
    for (const k of new Set([...Object.keys(now), ...Object.keys(was)])) if (JSON.stringify(now[k] ?? null) !== JSON.stringify(was[k] ?? null)) changed[k] = now[k] ?? null;
    let list: Version[] = [...(versions[roomId] ?? []), { label, choices: now, id, base: verCur[roomId] ?? 0, changed }];
    if (list.length > 20) list = [list[0], ...list.slice(-19)]; // the original photo and the 19 newest
    set({ versions: { ...versions, [roomId]: list }, verCur: { ...verCur, [roomId]: list.length - 1 } });
  },
  newVisitor: () => {
    saveLead(null);
    try { localStorage.removeItem('eye_session'); indexedDB.deleteDatabase('eye-session'); } catch { /* blocked */ }   // session.ts: the kept work
    set((s) => ({
      lead: null,
      rooms: s.rooms.filter((r) => !isCustom(r.id)),
      customThumbs: {},
      ai: {},
      aiRun: {},
      compareAi: null,
      viewAi: null,
      earlier: [],
      earlierDesigns: [],
      compareSet: null,
      cmpRun: null,
      roomId: s.rooms[0]?.id ?? '',
      selectedId: null,
      category: null,
      chooser: null,
      steps: {},
      requests: {},
      choices: {},
      drawn: {},
      undo: [],
      redo: [],
      log: {},
      visitorId: newId(),
      startedAt: new Date().toISOString(),
      visit: { at: Date.now(), kit: false, wa: false },
      compare: false,
      drawMode: false,
      versions: {},
      verCur: {},
      look: null,
      pendingLook: false,
      size: 'Medium' as const,
      roomSizes: {},
      budget: null,
      screen: 'details',
    }));
  },
}));

// The address bar always holds the current design, so the link can be copied or shared at any time.
let linkTimer: number | undefined;
useStore.subscribe((s, prev) => {
  if (!s.data || !s.roomId || !s.ready) return;
  if (s.choices === prev.choices && s.roomId === prev.roomId && s.ready === prev.ready && s.screen === prev.screen) return;
  window.clearTimeout(linkTimer);
  linkTimer = window.setTimeout(async () => {
    if (useStore.getState().screen !== 'room') {
      if (location.pathname !== '/' || location.search) history.replaceState(null, '', '/');
      return;
    }
    const { encodeDesign } = await import('./link');
    const path = await encodeDesign(s.roomId, s.choices, s.data!);
    if (path !== location.pathname + location.search) history.replaceState(null, '', path);
  }, 150);
});
