import type { StaffSession, StaffRole } from './staffSession.mjs';
export const SCORES: ('hot' | 'warm' | 'cold')[];
export function missing(e: unknown): boolean;
export class AuthError extends Error { status: number; code?: string; constructor(status: number, message: string, code?: string) }
export interface Person { id: number; name: string; email: string; role: StaffRole; disabled: boolean; createdAt: string | null; lastSeenAt: string | null; imageLimit: number | null; imageUsed: number; phone?: string | null }
export function signInPerson(sql: any, g: { sub: string; email: string; name: string }, opts?: { canCreate?: () => boolean }): Promise<StaffSession | null>;
export function stillAllowed(sql: any, s: StaffSession): Promise<StaffSession | null>;
export function listStaff(sql: any): Promise<Person[]>;
export function addStaff(sql: any, p: { name: unknown; email: unknown; role: unknown; imageLimit?: unknown; phone?: unknown; resetCount?: boolean }): Promise<Person>;
export function updateStaff(sql: any, me: StaffSession, p: { id: unknown; name?: unknown; role?: unknown; disabled?: unknown; imageLimit?: unknown; phone?: unknown; resetCount?: boolean }): Promise<Person>;
export function checkImageQuota(sql: any, me: StaffSession, n?: number, reserved?: number): Promise<void>;
export interface Quota { limited: boolean; limit: number | null; used: number; left: number | null; role: string | null }
export function quotaOf(sql: any, me: StaffSession | null): Promise<Quota>;
export function guestSettings(sql: any): Promise<{ limit: number }>;
export function saveGuestSettings(sql: any, p: { limit: unknown }): Promise<{ limit: number }>;
export function markGuestHot(sql: any, uid: number): Promise<void>;
export function withPicture<T>(sql: any, me: StaffSession, fn: () => Promise<T>): Promise<T>;
export function onePerPerson<T>(uid: number | null | undefined, fn: () => Promise<T>): Promise<T>;
export const GUEST_LIMIT_DEFAULT: number;
export const PHONE_360EYE: string;
export function tagLeadStaff(sql: any, leadId: string, uid: number | null | undefined): Promise<boolean>;
export function tagRoomStaff(sql: any, roomId: string, uid: number | null | undefined): Promise<boolean>;
export function tagDesignStaff(sql: any, clientId: string, roomKey: string, uid: number | null | undefined): Promise<boolean>;
export function staffHistory(sql: any, store: any, uid: number | null, all?: boolean): Promise<any[]>;
export function scoreLead(sql: any, me: StaffSession, p: { leadId: unknown; score: unknown; note?: unknown; suggested?: unknown; signals?: unknown }): Promise<boolean>;
export function tagGeneratedBy(sql: any, generationId: string | number, uid: number | null | undefined): Promise<boolean>;
export function pictureStory(sql: any, store: any, id: unknown): Promise<any>;
export function pictureStats(sql: any, o?: { days?: number }): Promise<any>;
export function pictureHistory(sql: any, store: any, o?: { group?: string; person?: unknown; offset?: number; limit?: number }): Promise<any>;
export function pictureLog(sql: any, store: any, opts?: { kind?: string; days?: number; offset?: number; limit?: number }): Promise<any>;
