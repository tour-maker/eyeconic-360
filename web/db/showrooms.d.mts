export type Role = 'super' | 'admin' | 'staff' | 'editor';
export interface AdminUser { id: number; email: string | null; role: Role; showroomId: string | null; name: string | null; phone: string | null }
export interface Person { name?: string; phone?: string; email?: string }
export interface Branding { logoUrl?: string; skin?: string; colours?: { primary?: string; accent?: string } }
export interface Showroom { id: string; name: string; branding: Branding; activeConfigId: number | null; active: boolean; owner: { name: string | null; phone: string | null; email: string | null } }
export interface CatalogueConfig { id: number; showroomId: string; name: string; createdAt: string; updatedAt: string; dataset?: any }
export const MASTER: string;
export const SESSION_HOURS: number;
export function showroomsOn(): boolean;
export class ScopeError extends Error { status: number; constructor(status: number, message: string) }
export function hashPassword(pw: string): Promise<string>;
export function verifyPassword(pw: string, stored: string): Promise<boolean>;
export function checkNewPassword(pw: unknown): void;
export function login(sql: any, email: string, pw: string): Promise<{ token: string; user: AdminUser } | null>;
export function sessionUser(sql: any, token: string | undefined): Promise<AdminUser | null>;
export function googleMember(sql: any, uid: number | null | undefined, email: string): Promise<AdminUser | null>;
export function logout(sql: any, token: string | undefined): Promise<unknown> | null;
export function listUsers(sql: any, showroomId?: string | null): Promise<AdminUser[]>;
export function createUser(sql: any, u: { email?: string; password?: string; role?: Role; showroomId?: string | null; name?: string; phone?: string }): Promise<AdminUser>;
export function getUser(sql: any, id: unknown): Promise<AdminUser>;
export function updateUser(sql: any, id: unknown, p: Person): Promise<AdminUser>;
export function deleteUser(sql: any, id: unknown): Promise<AdminUser>;
export function staffMatch(sql: any, who: { phone?: unknown; email?: unknown }, showroomId: unknown): Promise<{ name: string | null; role: Role } | null>;
export function staffHashes(sql: any, showroomId: unknown): Promise<{ salt: string; hashes: string[] }>;
export function normPhone(p: unknown): string;
export function idHash(kind: string, v: string | null): string | null;
export function offlineSalt(): string;
export function offlineHash(salt: string, kind: string, v: string): string;
export function tempPassword(): string;
export function slugOf(name: string): string;
export function resetPassword(sql: any, userId: number, password: string): Promise<void>;
export function listShowrooms(sql: any, only?: string | null): Promise<Showroom[]>;
export function getShowroom(sql: any, id: unknown): Promise<Showroom>;
export function createShowroom(sql: any, s: { id?: string; name: string; branding?: Branding; owner?: Person }): Promise<Showroom>;
export function updateOwner(sql: any, id: string, p: { name?: string; phone?: string; email?: string }): Promise<Showroom>;
export function cleanAiLimits(a: unknown): { total?: number } | null;
export function aiLimits(sql: any, clientId: string, slug?: unknown): Promise<{ id: string; total?: number; today: number; totalUsed: number } | null>;
export function aiHistory(sql: any, store: any, id: string, limit?: number): Promise<{ total: number | null; used: number; left: number | null; items: any[] }>;
export function aiUsage(sql: any, only?: string | null): Promise<Record<string, { today: number; total: number }>>;
export function cleanLayout(l: unknown): { primary: string[]; secondary: string[] } | null;
export function applyLayout<T>(dataset: T, layout: unknown): T;
export function updateShowroom(sql: any, id: string, s: { name?: string; branding?: Branding }): Promise<Showroom>;
export function getBranding(sql: any, showroomId: string | null | undefined): Promise<{ showroomId: string; name: string; logoUrl: string | null; skin: string | null; colours: { primary: string | null; accent: string | null } }>;
export function listConfigs(sql: any, showroomId?: string | null): Promise<CatalogueConfig[]>;
export function getConfig(sql: any, id: unknown): Promise<CatalogueConfig & { dataset: any }>;
export function createConfig(sql: any, showroomId: string, name: string, dataset: any): Promise<CatalogueConfig>;
export function saveConfig(sql: any, id: number, dataset: any): Promise<CatalogueConfig>;
export function renameConfig(sql: any, id: number, name: string): Promise<CatalogueConfig>;
export function configByName(sql: any, showroomId: string, name: string): Promise<CatalogueConfig | null>;
export function deleteConfig(sql: any, id: unknown): Promise<{ id: number; showroomId: string; name: string }>;
export function setActiveConfig(sql: any, showroomId: string, configId: number | null): Promise<Showroom>;
export function showroomDataset(sql: any, slug: string, loadMaster: () => Promise<any>): Promise<any | null>;
export function tagLead(sql: any, leadId: string, slug: unknown): Promise<void>;
export function leadIdsIn(sql: any, showroomId: string, ids?: string[] | null): Promise<Set<string>>;
export function leadShowrooms(sql: any): Promise<Record<string, string>>;
