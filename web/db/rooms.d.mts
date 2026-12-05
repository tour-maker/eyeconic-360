export const ROOM_TYPES: string[];
export const MAX_UPLOAD: number;
export function prepare(buf: Buffer): Promise<{ ext: string; work: Buffer; width: number; height: number }>;
export function createRoom(sql: any, store: any, a: { clientId: string; source: 'demo' | 'upload'; demoRoom?: string; roomType?: string | null; tagSource: string; original: Buffer; originalExt: string; work: Buffer; width: number; height: number; zones?: { id: string; zone: string; label?: string; mask?: Buffer; bbox?: number[]; source?: string }[] }): Promise<{ id: string; token: string }>;
export function getRoom(sql: any, store: any, id: string, token: string): Promise<any | null>;
export function setTag(sql: any, store: any, id: string, token: string, roomType: string): Promise<any | null>;
export function setAutoTag(sql: any, id: string, roomType: string): Promise<void>;
export function addImage(sql: any, store: any, key: string, body: Buffer, kind: string, extra?: { width?: number; height?: number; model?: string; prompt?: string }): Promise<string>;
export function hashToken(t: string): string;
