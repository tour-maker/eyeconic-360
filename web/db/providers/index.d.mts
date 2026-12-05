export const PROVIDERS: Record<string, any>;
export function aiSettings(sql: any): Promise<{ default: string; enabled: string[] }>;
export function available(sql: any, providers?: Record<string, any>): Promise<{ id: string; name: string; default: boolean }[]>;
