export const MAX_REFS: number; export const MAX_EDITS: number; export const CUSTOM_MAX: number; export const SURFACE_CATEGORIES: string[]; export const FINISH_CATEGORIES: string[];
export function cleanCustom(t: unknown): string;
export function sizeText(e: any): string | null;
export function editLine(e: any, ref: string | null): string;
export function buildPrompt(a: { roomType?: string | null; edits: any[]; customText?: unknown }): { prompt: string; refs: string[]; lines: string[] };
