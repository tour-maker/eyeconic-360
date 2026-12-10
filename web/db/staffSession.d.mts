export type StaffRole = 'guest' | 'client' | 'staff' | 'admin' | 'super';
export interface StaffSession { uid: number | null; email: string; name: string; role: StaffRole }
export const STAFF_COOKIE: string;
export const STAFF_DAYS: number;
export const ROLES: StaffRole[];
export const ADMIN_ROLES: StaffRole[];
export function superAdmins(): string[];
export function isSuper(email: unknown): boolean;
export function signStaff(user: { uid?: number | null; email: string; name?: string; role: StaffRole }, days?: number): string;
export function verifyStaff(raw: unknown): StaffSession | null;
export function readStaff(req: Request): StaffSession | null;
export function sessionCookie(req: Request, user: { uid?: number | null; email: string; name?: string; role: StaffRole }): string;
export function clearCookie(req: Request): string;
