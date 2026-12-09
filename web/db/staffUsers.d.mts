import type { StaffSession, StaffRole } from './staffSession.mjs';
export const SCORES: ('hot' | 'warm' | 'cold')[];
export function missing(e: unknown): boolean;
export class AuthError extends Error { status: number; code?: string; constructor(status: number, message: string, code?: string) }
export interface Person { id: number; name: string; email: string; role: StaffRole; disabled: boolean; createdAt: string | null; lastSeenAt: string | null; imageLimit: number | null; imageUsed: number; phone?: string | null }
export function signInPerson(sql: any, g: { sub: string; email: string; name: string }): Promise<StaffSession | null>;
export function stillAllowed(sql: any, s: StaffSession): Promise<StaffSession | null>;
export function listStaff(sql: any): Promise<Person[]>;
export function addStaff(sql: any, p: { name: unknown; email: unknown; role: unknown; imageLimit?: unknown; phone?: unknown }): Promise<Person>;
export function updateStaff(sql: any, me: StaffSession, p: { id: unknown; name?: unknown; role?: unknown; disabled?: unknown; imageLimit?: unknown; phone?: unknown }): Promise<Person>;
export function checkImageQuota(sql: any, me: StaffSession): Promise<void>;
export function tagLeadStaff(sql: any, leadId: string, uid: number | null | undefined): Promise<boolean>;
export function tagRoomStaff(sql: any, roomId: string, uid: number | null | undefined): Promise<boolean>;
export function tagDesignStaff(sql: any, clientId: string, roomKey: string, uid: number | null | undefined): Promise<boolean>;
export function staffHistory(sql: any, store: any, uid: number | null, all?: boolean): Promise<any[]>;
export function scoreLead(sql: any, me: StaffSession, p: { leadId: unknown; score: unknown; note?: unknown; suggested?: unknown; signals?: unknown }): Promise<boolean>;
export function tagGeneratedBy(sql: any, generationId: string | number, uid: number | null | undefined): Promise<boolean>;
