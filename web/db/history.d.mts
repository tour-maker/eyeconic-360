export function cleanPhone(s: unknown): string; export function phoneOk(s: string): boolean; export function emailOk(s: string): boolean;
export function findHistory(sql: any, store: any, phone: unknown, email: unknown): Promise<any[]>;

export function adminHistory(sql: any, store: any, phone: string, email: string): Promise<any[]>;
