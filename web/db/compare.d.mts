export const MAX_ITEMS: number;
export interface CompareItem { generationId: string | null; label: string; price: number | null; choice: unknown; imageUrl: string | null }
export function cleanItems(items: unknown): CompareItem[];
export function setIdOf(roomId: string, category: string, items: CompareItem[]): string;
export function saveCompare(sql: any, room: { id: string; clientId: string }, body: { category: unknown; items: unknown }): Promise<string>;
export function keepCompare(sql: any, room: { id: string; clientId: string }, body: { id: unknown; generationId: unknown; version: unknown }): Promise<boolean>;
export function comparesForRooms(sql: any, store: any, roomIds: string[]): Promise<Map<string, any[]>>;
