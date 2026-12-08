export interface LeadRecord { id: string; name: string; phone: string; email: string; consent: true; room: string; choices: string[]; budget?: string; sizes?: string[]; createdAt: string; updatedAt: string; deletedAt?: string }
export const RESTORE_DAYS: number;
export function saveLead(sql: any, lead: LeadRecord): Promise<void>;
export function listLeads(sql: any): Promise<(LeadRecord & { score: string | null; scoreNote: string | null; scoreSuggested: string | null; scoredAt: string | null; staffUserId: number | null; staffName: string | null; staffEmail: string | null })[]>;
export function listDeleted(sql: any): Promise<(LeadRecord & { deletedAt: string })[]>;
export function deleteLeads(sql: any, ids: string[]): Promise<number>;
export function restoreLeads(sql: any, ids: string[]): Promise<number>;
export function purgeLeads(sql: any, ids: string[]): Promise<number>;
export function purgeExpired(sql: any): Promise<unknown>;
