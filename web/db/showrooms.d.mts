export interface AdminUser { id: number; email: string; role: 'super' | 'admin'; showroomId: string | null }
export interface Branding { logoUrl?: string; colours?: { primary?: string; accent?: string } }
export interface Showroom { id: string; name: string; branding: Branding; activeConfigId: number | null; active: boolean }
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
export function logout(sql: any, token: string | undefined): Promise<unknown> | null;
export function listUsers(sql: any, showroomId?: string | null): Promise<AdminUser[]>;
export function createUser(sql: any, u: { email: string; password: string; role?: 'super' | 'admin'; showroomId?: string | null }): Promise<AdminUser>;
export function resetPassword(sql: any, userId: number, password: string): Promise<void>;
export function listShowrooms(sql: any, only?: string | null): Promise<Showroom[]>;
export function getShowroom(sql: any, id: unknown): Promise<Showroom>;
export function createShowroom(sql: any, s: { id: string; name: string; branding?: Branding }): Promise<Showroom>;
export function updateShowroom(sql: any, id: string, s: { name?: string; branding?: Branding }): Promise<Showroom>;
export function getBranding(sql: any, showroomId: string | null | undefined): Promise<{ showroomId: string; name: string; logoUrl: string | null; colours: { primary: string | null; accent: string | null } }>;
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
