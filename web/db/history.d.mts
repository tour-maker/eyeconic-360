export function cleanPhone(s: unknown): string; export function phoneOk(s: string): boolean; export function emailOk(s: string): boolean;
export function findHistory(sql: any, store: any, phone: unknown, email: unknown): Promise<any[]>;

export function designsForVisitor(sql: any, phone: unknown, email: unknown): Promise<{ clientId: string; roomKey: string; roomName: string; data: any; updatedAt: string }[]>;
export function adminHistory(sql: any, store: any, phone: string, email: string): Promise<any[]>;
