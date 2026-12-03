// Store (Zustand): the single source of truth for rooms, selection, choices, history and the session.
import { create } from 'zustand';
import { isEmpty, type StudioData } from './data';
import { loadLead, saveLead, type Lead } from './lead';
import type { Choice } from './types';

export type Theme = 'light' | 'dark';
const initialTheme = (): Theme => {
  const saved = localStorage.getItem('theme');
  if (saved === 'light' || saved === 'dark') return saved;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
};

/** A brush stroke in photo pixels: the painted area is every point within r of the line. */
export interface Stroke { r: number; points: [number, number][] }
/** An area the visitor drew themselves: an outline (polygon) and/or brush strokes. */
export interface DrawnArea { id: string; label: string; polygon?: [number, number][]; strokes?: Stroke[] }
export type DrawTool = 'outline' | 'brush';

interface Step { roomId: string; objectId: string; before: Choice | undefined; after: Choice | undefined; label: string }

/** details -> how to start -> choose a room -> design (take home is a sheet over it) */
export type Screen = 'details' | 'how' | 'rooms' | 'room';

interface State {
  data: StudioData | null;
  rooms: { id: string; name: string }[];
  roomId: string;
  selectedId: string | null;
  /** category filter for the hotspots (null = all) */
  category: string | null;
  theme: Theme;
  /** welcome screen first; a design link opens straight into its room */
  screen: Screen;
  /** the visitor's details (step 1) */
  lead: Lead | null;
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
  drawTool: DrawTool;
  takeHome: boolean;
  toast: string | null;
  /** true once a design link in the URL has been read */
  ready: boolean;

  init(data: StudioData, rooms: { id: string; name: string }[], roomId: string | null, choices: Record<string, Record<string, Choice>>): void;
  start(roomId: string): void;
  go(screen: Screen): void;
  setLead(l: Lead): void;
  setRoom(id: string): void;
  select(id: string | null): void;
  setCategory(id: string | null): void;
  setTheme(t: Theme): void;
  setChoice(objectId: string, choice: Choice | undefined, label: string): void;
  undoStep(): void;
  redoStep(): void;
  addDrawn(area: DrawnArea): void;
  setCompare(on: boolean): void;
  setDrawMode(on: boolean): void;
  setDrawTool(t: DrawTool): void;
  /** open the visitor's own image (already registered in the loader as room "custom") */
  openCustom(name: string): void;
  setTakeHome(on: boolean): void;
  notify(msg: string): void;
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
  theme: initialTheme(),
  screen: loadLead() ? 'how' : 'details',
  lead: loadLead(),
  choices: {},
  drawn: {},
  undo: [],
  redo: [],
  log: {},
  visitorId: newId(),
  startedAt: new Date().toISOString(),
  compare: false,
  drawMode: false,
  drawTool: 'outline',
  takeHome: false,
  toast: null,
  ready: false,

  // a visitor may tap Start (or open their own photo) before the data arrives: keep what they chose
  init: (data, rooms, roomId, choices) =>
    set((s) => ({
      data,
      rooms: [...rooms, ...s.rooms.filter((r) => r.id === 'custom')],
      roomId: roomId ?? (s.screen === 'room' && s.roomId ? s.roomId : rooms[0]?.id ?? ''),
      choices: { ...choices, ...(s.choices.custom ? { custom: s.choices.custom } : {}) },
      ready: true,
      screen: roomId || s.screen === 'room' ? 'room' : s.screen,
    })),
  start: (roomId) => set({ roomId, screen: 'room', selectedId: null, category: null }),
  go: (screen) => set({ screen, selectedId: null, takeHome: false, compare: false, drawMode: false }),
  setLead: (lead) => {
    saveLead(lead);
    set({ lead, screen: 'how', visitorId: lead.id });
  },
  setRoom: (id) => set({ roomId: id, selectedId: null, compare: false, drawMode: false }),
  select: (id) => set({ selectedId: id, drawMode: false }),
  setCategory: (id) => set({ category: id, selectedId: null }),
  setTheme: (theme) => {
    localStorage.setItem('theme', theme);
    set({ theme });
  },
  setChoice: (objectId, choice, label) => {
    const { roomId, choices, undo, log } = get();
    const room = { ...(choices[roomId] ?? {}) };
    const before = room[objectId];
    if (choice && !isEmpty(choice)) room[objectId] = choice;
    else delete room[objectId];
    set({
      choices: { ...choices, [roomId]: room },
      undo: [...undo, { roomId, objectId, before, after: choice, label }].slice(-200),
      redo: [],
      log: { ...log, [roomId]: [...(log[roomId] ?? []), label] },
    });
  },
  undoStep: () => {
    const { undo, redo, choices } = get();
    const step = undo[undo.length - 1];
    if (!step) return;
    const room = { ...(choices[step.roomId] ?? {}) };
    if (step.before) room[step.objectId] = step.before;
    else delete room[step.objectId];
    set({ choices: { ...choices, [step.roomId]: room }, undo: undo.slice(0, -1), redo: [...redo, step], roomId: step.roomId });
  },
  redoStep: () => {
    const { undo, redo, choices } = get();
    const step = redo[redo.length - 1];
    if (!step) return;
    const room = { ...(choices[step.roomId] ?? {}) };
    if (step.after) room[step.objectId] = step.after;
    else delete room[step.objectId];
    set({ choices: { ...choices, [step.roomId]: room }, redo: redo.slice(0, -1), undo: [...undo, step], roomId: step.roomId });
  },
  addDrawn: (area) => {
    const { roomId, drawn } = get();
    set({ drawn: { ...drawn, [roomId]: [...(drawn[roomId] ?? []), area] }, selectedId: area.id, drawMode: false });
  },
  setDrawTool: (drawTool) => set({ drawTool }),
  openCustom: (name) =>
    set((s) => ({
      rooms: [...s.rooms.filter((r) => r.id !== 'custom'), { id: 'custom', name }],
      roomId: 'custom',
      screen: 'room',
      selectedId: null,
      category: null,
      compare: false,
      drawMode: false,
      choices: { ...s.choices, custom: {} },
      drawn: { ...s.drawn, custom: [] },
      undo: s.undo.filter((u) => u.roomId !== 'custom'),
      redo: [],
    })),
  setCompare: (on) => set({ compare: on, drawMode: false }),
  setDrawMode: (on) => set({ drawMode: on, compare: false, selectedId: on ? null : get().selectedId }),
  setTakeHome: (on) => set({ takeHome: on }),
  notify: (msg) => {
    window.clearTimeout(toastTimer);
    set({ toast: msg });
    toastTimer = window.setTimeout(() => set({ toast: null }), 3200);
  },
  newVisitor: () => {
    saveLead(null);
    set((s) => ({
      lead: null,
      rooms: s.rooms.filter((r) => r.id !== 'custom'),
      roomId: s.rooms[0]?.id ?? '',
      selectedId: null,
      category: null,
      choices: {},
      drawn: {},
      undo: [],
      redo: [],
      log: {},
      visitorId: newId(),
      startedAt: new Date().toISOString(),
      compare: false,
      drawMode: false,
      takeHome: false,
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
