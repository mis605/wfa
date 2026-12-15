// Dipakai akun.mjs & backup.mjs: ambil kunci service_role dari CLI Supabase yang sudah login.
// Hanya di memori proses; tidak pernah ditulis ke disk atau dicetak.
import { execSync } from 'node:child_process';

export const REF = 'vableyqpgdotigsjtxbl';
export const BASE = `https://${REF}.supabase.co`;
const ROOT = new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

export function kunciService() {
  const keys = JSON.parse(execSync(`npx supabase projects api-keys --remote=${REF}`, { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter(l => l.startsWith('{')).pop()).keys;
  return keys.find(k => k.id === 'service_role').api_key;
}
