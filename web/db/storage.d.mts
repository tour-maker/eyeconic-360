export function storage(): { bucket: string; publicUrl: string; url(key: string): string; size(key: string): Promise<number | null>; put(key: string, body: Buffer | Uint8Array | string): Promise<unknown> };
export function contentType(key: string): string;
