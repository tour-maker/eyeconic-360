export type Permission = 'openAdmin' | 'seeAllHistory' | 'manageTeam' | 'scoreVisit' | 'ownVisitor';
export const ROLES: string[];
export function can(role: string | null | undefined, permission: Permission): boolean;
export function rolesWith(permission: Permission): string[];
