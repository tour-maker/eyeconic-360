export const ZONE_TYPES: string[]; export const SURFACES: string[];
export function parseJson(text: unknown): any[];
export function parseDetections(d: any[], w: number, h: number): Promise<{ id: string; zone: string; label: string; bbox: number[]; mask: Buffer; source: string }[]>;
export function detect(work: Buffer, w: number, h: number, doFetch?: typeof fetch): Promise<{ id: string; zone: string; label: string; bbox: number[]; mask: Buffer; source: string }[]>;
