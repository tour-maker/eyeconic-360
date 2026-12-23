// Who may do what, in one place. An allow-list: a role that is not named here gets nothing.
// Used by the API (api/auth.ts) and by the pages (src/auth.ts), so the screen and the server agree.
export const ROLES = ['guest', 'client', 'staff', 'admin', 'super'];   // 'editor' lives only in workspaces (api/_showrooms.ts)
const PERMISSIONS = {
  openAdmin: ['admin', 'super'],        // /admin, the team list, settings reading
  seeAllHistory: ['admin', 'super'],
  manageTeam: ['super'],                // add / change people and guest limits
  scoreVisit: ['staff', 'admin', 'super'],
  ownVisitor: ['guest', 'client'],      // they are their own visitor: no staff home
};
export const can = (role, permission) => !!PERMISSIONS[permission]?.includes(role);
export const rolesWith = (permission) => [...(PERMISSIONS[permission] ?? [])];
