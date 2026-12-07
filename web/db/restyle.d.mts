export type Budget = 'value' | 'premium' | 'luxury';
export const THEMES: { id: string; name: string; look: string }[];
export const BUDGETS: Record<Budget, string>;
export const BUDGET_NAMES: Record<Budget, string>;
export function restyleOf(pick: { theme?: string; budget?: string | null } | null | undefined): { theme: { id: string; name: string; look: string }; budget: Budget } | null;
export function restylePrompt(o: { roomType?: string | null; theme: { name: string; look: string }; budget: Budget }): string;
