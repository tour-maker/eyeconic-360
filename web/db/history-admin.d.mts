export function choiceChanges(choices: unknown): { label: string; line: string; hex: string | null }[];
export function timeline(gens: any[], design: any, store: any): any[];
export function adminTimeline(sql: any, store: any, phone: unknown, email: unknown, leadIds?: string[]): Promise<{ rooms: any[]; designs: any[] }>;
