export function catalogueFiles(root?: string): string[];
export function currentRev(sql: any): Promise<number>;
export function publishOnce(sql: any, state?: { rev?: number }, root?: string): Promise<'unchanged' | 'empty' | 'same' | 'written'>;
export function startPublisher(sql: any, opts?: { root?: string; everyMs?: number }): { state: { rev?: number }; tick: () => Promise<void>; stop: () => void };
