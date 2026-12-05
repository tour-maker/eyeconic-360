export function startGeneration(sql: any, store: any, room: any, a: { selections: unknown; customText?: unknown; provider?: string }, deps?: any): Promise<{ id: string; version: number; status: string; _job: Promise<unknown> }>;
export function getGeneration(sql: any, store: any, id: string, token: string, hash: (t: string) => string): Promise<any | null>;
export function listGenerations(sql: any, store: any, roomId: string, token: string, hash: (t: string) => string): Promise<any[]>;
export function recoverStuck(sql: any): Promise<unknown>;
export function view(store: any, g: any): any;
