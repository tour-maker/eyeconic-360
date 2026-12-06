export const PROVIDERS: Record<string, any>;
export function aiSettings(sql: any): Promise<{ default: string; enabled: string[]; pipeline: boolean; dailyCap: number; perVisitor: number }>;
export function aiOn(sql: any, providers?: Record<string, any>): Promise<boolean>;
export function available(sql: any, providers?: Record<string, any>): Promise<{ id: string; name: string; default: boolean }[]>;
