export function checkChanges(base: Buffer, result: Buffer, items: { i: number; text: string }[], doFetch?: typeof fetch): Promise<{ i: number; done: boolean }[] | null>;
export function stressPrompt(prompt: string, missed: string[]): string;
