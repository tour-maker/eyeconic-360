// Store (Zustand): the single source of truth for rooms, selection, choices, history and the session.
import { create } from 'zustand';
import type { Catalogue, Choice, Session } from './types';

export type Tab = 'options' | 'finish' | 'custom';

/** A shape the visitor drew around something without a gold dot. */
export interface DrawnArea { id: string; label: string; polygon: [number, number][] }

interface Step { roomId: string; objectId: string; before: Choice | undefined; after: Choice | undefined; label: string }

interface State {
  catalogue: Catalogue | null;
  rooms: { id: string; name: string }[];
  roomId: string;
  selectedId: string | null;
  tab: Tab;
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
  takeHome: boolean;
  toast: string | null;
  /** true once a design link in the URL has been read */
  ready: boolean;

  init(catalogue: Catalogue, rooms: { id: string; name: string }[], roomId: string | null, choices: Record<string, Record<string, Choice>>): void;
  setRoom(id: string): void;
  select(id: string | null, tab?: Tab): void;
  setTab(tab: Tab): void;
  setChoice(objectId: string, choice: Choice | undefined, label: string): void;
  undoStep(): void;
  redoStep(): void;
  addDrawn(area: DrawnArea): void;
  setCompare(on: boolean): void;
  setDrawMode(on: boolean): void;
  setTakeHome(on: boolean): void;
  notify(msg: string): void;
  newVisitor(): void;
}

const newId = () => `s_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}_${Math.random().toString(36).slice(2, 7)}`;

let toastTimer: number | undefined;

export const useStore = create<State>((set, get) => ({
  catalogue: null,
  rooms: [],
  roomId: '',
  selectedId: null,
  tab: 'options',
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
  toast: null,
  ready: false,

  init: (catalogue, rooms, roomId, choices) => set({ catalogue, rooms, roomId: roomId ?? rooms[0]?.id ?? '', choices, ready: true }),
  setRoom: (id) => set({ roomId: id, selectedId: null, compare: false, drawMode: false }),
  select: (id, tab) => set({ selectedId: id, tab: tab ?? 'options', drawMode: false }),
  setTab: (tab) => set({ tab }),
  setChoice: (objectId, choice, label) => {
    const { roomId, choices, undo, log } = get();
    const room = { ...(choices[roomId] ?? {}) };
    const before = room[objectId];
    if (choice) room[objectId] = choice;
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
    set({ drawn: { ...drawn, [roomId]: [...(drawn[roomId] ?? []), area] }, selectedId: area.id, tab: 'finish', drawMode: false });
  },
  setCompare: (on) => set({ compare: on, drawMode: false }),
  setDrawMode: (on) => set({ drawMode: on, compare: false, selectedId: on ? null : get().selectedId }),
  setTakeHome: (on) => set({ takeHome: on }),
  notify: (msg) => {
    window.clearTimeout(toastTimer);
    set({ toast: msg });
    toastTimer = window.setTimeout(() => set({ toast: null }), 3200);
  },
  newVisitor: () =>
    set((s) => ({
      roomId: s.rooms[0]?.id ?? '',
      selectedId: null,
      tab: 'options',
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
    })),
}));

/** Session file for one room, in the plan's structure (sessions/<sessionId>.json). */
export function sessionFor(roomId: string): Session {
  const s = useStore.getState();
  return {
    sessionId: `${s.visitorId}_${roomId}`,
    roomId,
    startedAt: s.startedAt,
    choices: s.choices[roomId] ?? {},
    history: s.log[roomId] ?? [],
    contact: null,
  };
}

// The address bar always holds the current design, so the link can be copied or shared at any time.
let linkTimer: number | undefined;
useStore.subscribe((s, prev) => {
  if (!s.catalogue || !s.roomId || !s.ready) return;
  if (s.choices === prev.choices && s.roomId === prev.roomId && s.ready === prev.ready) return;
  window.clearTimeout(linkTimer);
  linkTimer = window.setTimeout(async () => {
    const { encodeDesign } = await import('./link');
    const path = await encodeDesign(s.roomId, s.choices, s.catalogue!);
    if (path !== location.pathname + location.search) history.replaceState(null, '', path);
  }, 150);
});
