// Google sign-in (Google Identity Services): the browser sends Google's ID token (a JWT); this checks it with node:crypto
// only. No client secret is needed. Keys come from Google's JWKS (cached ~1 hour); env GOOGLE_TEST_JWKS (a JSON JWKS
// string) replaces the fetch so tests can sign tokens with their own RSA key.
//   verifyGoogleToken(jwt) -> {sub, email, name, picture} | throws (Error with code 'bad_token')
import { createPublicKey, verify } from 'node:crypto';

export const DEFAULT_CLIENT_ID = '1073758307060-ilmob1ql8dcpq9qp10tpqsn1evs9qodt.apps.googleusercontent.com';
export const googleClientId = () => process.env.GOOGLE_CLIENT_ID || DEFAULT_CLIENT_ID;
const CERTS = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
const SKEW = 60;
let cache = null;   // {keys, at}

async function keys(force = false) {
  if (process.env.GOOGLE_TEST_JWKS) return JSON.parse(process.env.GOOGLE_TEST_JWKS).keys ?? [];
  if (!force && cache && Date.now() - cache.at < 3600e3) return cache.keys;
  const r = await fetch(CERTS, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error('Google keys: HTTP ' + r.status);
  const j = await r.json();
  cache = { keys: Array.isArray(j?.keys) ? j.keys : [], at: Date.now() };
  return cache.keys;
}

const bad = (why) => Object.assign(new Error('bad token: ' + why), { code: 'bad_token' });
const part = (s) => { try { return JSON.parse(Buffer.from(s, 'base64url').toString('utf8')); } catch { throw bad('not json'); } };

export async function verifyGoogleToken(jwt, clientId = googleClientId()) {
  if (typeof jwt !== 'string' || jwt.length > 8000) throw bad('missing');
  const [h, p, s] = jwt.split('.');
  if (!h || !p || !s) throw bad('shape');
  const head = part(h), claims = part(p);
  if (head.alg !== 'RS256') throw bad('alg');
  let jwk = (await keys()).find((k) => k.kid === head.kid);
  if (!jwk && !process.env.GOOGLE_TEST_JWKS) jwk = (await keys(true)).find((k) => k.kid === head.kid);   // Google rotated its keys
  if (!jwk) throw bad('unknown key');
  let ok = false;
  try { ok = verify('RSA-SHA256', Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(s, 'base64url')); } catch { ok = false; }
  if (!ok) throw bad('signature');
  if (!ISSUERS.has(claims.iss)) throw bad('iss');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(clientId)) throw bad('aud');
  const now = Date.now() / 1000;
  if (typeof claims.exp !== 'number' || claims.exp + SKEW < now) throw bad('expired');
  if (typeof claims.iat === 'number' && claims.iat - SKEW > now) throw bad('iat');
  if (claims.email_verified !== true && claims.email_verified !== 'true') throw bad('email not verified');
  if (typeof claims.email !== 'string' || !claims.email.includes('@')) throw bad('email');
  return { sub: String(claims.sub ?? ''), email: claims.email.trim().toLowerCase(), name: typeof claims.name === 'string' ? claims.name.slice(0, 80) : '',
    picture: typeof claims.picture === 'string' && /^https:\/\//.test(claims.picture) ? claims.picture : null };
}
