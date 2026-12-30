export function museKeys(): string[];
export function sizeFor(w: number, h: number): string;
export function edit(o: { room: Buffer; refs: Buffer[]; prompt: string; width: number; height: number }): Promise<{ image: Buffer; model: string }>;
