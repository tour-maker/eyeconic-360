// /api/auth/<x> on the VPS (and Vite / the local server). Vercel serves only the file's own path, /api/auth?action=<x>:
// when the path form answers 404 (Vercel's "not found" page), the same call is sent again in the action form.
const ACTION: Record<string, string> = { 'staff?action=update': 'staff-update' };
export async function authFetch(path: string, init?: RequestInit): Promise<Response> {
  const r = await fetch(`/api/auth/${path}`, init);
  if (r.status !== 404 || (r.headers.get('content-type') || '').includes('application/json')) return r;
  const action = ACTION[path] ?? path.split(/[/?]/)[0];
  return fetch(`/api/auth?action=${encodeURIComponent(action)}`, init);
}
