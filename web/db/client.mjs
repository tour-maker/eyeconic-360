// Connections for the db/ scripts. Settings come from the environment, or from web/.env.
//   DATABASE_URL  Supabase > Connect > Session pooler URI (keep it secret)
import { readFileSync, existsSync } from 'node:fs';
import postgres from 'postgres';

/** Read web/.env into process.env once (values already in the environment win). */
export function loadEnv() {
  const env = new URL('../.env', import.meta.url);
  if (!existsSync(env)) return;
  for (const line of readFileSync(env, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || m[1] in process.env) continue;
    process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
}

export function need(name, hint = '') {
  loadEnv();
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. Add it to web/.env${hint ? ` (${hint})` : ''}.`);
  return v;
}

export const databaseUrl = () => need('DATABASE_URL', 'Supabase > Connect > Session pooler');

/** prepare: false works with Supabase's pooler (transaction mode) as well as direct connections. */
export const connect = () => postgres(databaseUrl(), { prepare: false, max: 4, onnotice: () => {} });
