export const SURFACES: string[];
export function slugOf(zone: unknown): string;
export function matchFor(zone: unknown): { category?: string; types?: string[] } | null;
export function groupOptions(rows: any[], url: (k: string) => string): any[];
export function optionsFor(sql: any, store: any, zone: string): Promise<any[]>;
