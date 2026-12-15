// Backup data Supabase -> satu file SQL yang bisa dipulihkan (tanpa Docker).
//   node backup.mjs [folder-tujuan]       (default: D:\WebApp\JS\WFA\backup, di luar repo git)
// Isi: semua baris tabel public. Struktur tabel tidak ikut (ada di supabase/migrations).
// Akun login (auth.users) tidak ikut: buat ulang dengan akun.mjs. File berisi DATA PRIBADI:
// jangan masuk git / folder publik. Disimpan 12 backup terbaru.
// Pulihkan: terapkan migration ke database kosong, lalu jalankan file ini:
//   npx supabase db query --remote --yes -f <file.sql>
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const REF = 'vableyqpgdotigsjtxbl', BASE = `https://${REF}.supabase.co`;
const ROOT = new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const dir = process.argv[2] || 'D:/WebApp/JS/WFA/backup';
const TABEL = ['karyawan', 'superuser', 'absensi', 'permohonan', 'email_outbox', 'login_log', 'riwayat_perubahan']; // urut FK

const svc = JSON.parse(execSync(`npx supabase projects api-keys --remote=${REF}`, { cwd: ROOT, encoding: 'utf8' })
  .split('\n').filter(l => l.startsWith('{')).pop()).keys.find(k => k.id === 'service_role').api_key;
const H = { apikey: svc, Authorization: `Bearer ${svc}` };

async function semuaBaris(t) {
  const out = [];
  for (let dari = 0; ; dari += 1000) {
    const r = await fetch(`${BASE}/rest/v1/${t}?select=*&order=${t === 'superuser' ? 'email' : 'id'}`, { headers: { ...H, Range: `${dari}-${dari + 999}`, 'Range-Unit': 'items' } });
    if (!r.ok) throw new Error(`${t}: ${r.status} ${(await r.text()).slice(0, 150)}`);
    const rows = await r.json();
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

const bagian = ['-- Backup AttendHQ ' + new Date().toISOString(), 'begin;', 'set session_replication_role = replica; -- jangan picu audit saat memulihkan'];
const hitung = {};
for (const t of TABEL) {
  const rows = await semuaBaris(t);
  hitung[t] = rows.length;
  if (!rows.length) continue;
  const tag = 'q' + randomBytes(6).toString('hex'); // pembatas string unik agar isi data tak bisa memutusnya
  bagian.push(`insert into public.${t} overriding system value select * from jsonb_populate_recordset(null::public.${t}, $${tag}$${JSON.stringify(rows)}$${tag}$::jsonb);`);
}
bagian.push('commit;');

mkdirSync(dir, { recursive: true });
const stempel = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
const file = join(dir, `wfa-backup-${stempel}.sql`);
writeFileSync(file, bagian.join('\n'));
const lama = readdirSync(dir).filter(f => /^wfa-backup-.*\.sql$/.test(f)).sort().reverse().slice(12);
lama.forEach(f => unlinkSync(join(dir, f)));
console.log('Backup selesai:', file, JSON.stringify(hitung), lama.length ? `(${lama.length} backup lama dihapus)` : '');
