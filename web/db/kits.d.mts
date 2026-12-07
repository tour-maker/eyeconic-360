export interface KitRecord { id: string; clientId: string; pages: number; rooms: string; size: number; storageKey?: string | null; url?: string | null; pdf?: Buffer | null }
export interface KitListItem { id: string; clientId: string; createdAt: string; pages: number; rooms: string; size: number; url: string | null }
export function saveKit(sql: any, kit: KitRecord): Promise<'saved' | 'no-lead' | 'deleted'>;
export function getKit(sql: any, id: string): Promise<{ id: string; clientId: string; url: string | null; pdf: Buffer | null } | null>;
export function listKits(sql: any, clientIds: string | string[]): Promise<KitListItem[]>;
