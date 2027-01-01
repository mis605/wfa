// Ubah backup Supabase (hasil supabase/scripts/backup.mjs) + daftar user TAC menjadi SQL untuk D1.
//   node scripts/impor-d1.mjs <backup.sql> [user-tac.json] > <luar-repo>/d1-data.sql
//   npx wrangler d1 execute wfa-db --remote --file=<luar-repo>/d1-data.sql
// user-tac.json: [{ id, name, email, departemen }]. Yang belum ada di WFA masuk NONAKTIF, tanpa atasan.
// HANYA untuk sebelum cutover: data absen/pengajuan di D1 dihapus lalu diisi ulang (akun login tidak).
// Keluaran berisi DATA PRIBADI: jangan disimpan di dalam repo.
import { readFileSync } from 'node:fs';

const [backup, tac] = process.argv.slice(2);
if (!backup) throw new Error('Pemakaian: node scripts/impor-d1.mjs <backup.sql> [user-tac.json]');

const data = {};
for (const m of readFileSync(backup, 'utf8').matchAll(/insert into public\.(\w+) [^\n]*?(\$q[0-9a-f]+\$)(.*?)\2::jsonb\);/gs)) {
  data[m[1]] = JSON.parse(m[3]);
}
if (!data.karyawan?.length) throw new Error('Backup tidak berisi karyawan.');

const keWib = (v) => new Date(new Date(v).getTime() + 7 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
const nilai = (kolom, v) => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'object') v = JSON.stringify(v);
  else if (/[+Z]\d*:?\d*$/.test(v) && /^\d{4}-\d\d-\d\dT/.test(v)) v = keWib(v); // timestamptz -> WIB
  else if (kolom === 'waktu') v = v.slice(0, 19).replace('T', ' ');
  return `'${String(v).replace(/'/g, "''")}'`;
};
const sisip = (t, r) => `INSERT INTO ${t} (${Object.keys(r).join(', ')}) VALUES (${Object.entries(r).map(([k, v]) => nilai(k, v)).join(', ')});`;

const out = ['email_outbox', 'absensi', 'permohonan', 'login_log', 'riwayat_perubahan', 'superuser', 'karyawan'].map((t) => `DELETE FROM ${t};`);
for (const t of ['karyawan', 'superuser', 'absensi', 'permohonan', 'email_outbox', 'login_log', 'riwayat_perubahan']) {
  for (const r of data[t] ?? []) out.push(sisip(t, r));
}

let baru = 0;
if (tac) {
  const ada = new Set(data.karyawan.map((k) => k.email));
  for (const u of JSON.parse(readFileSync(tac, 'utf8'))) {
    const email = String(u.email ?? '').trim().toLowerCase();
    if (!email.endsWith('@gos.co.id') || ada.has(email)) continue;
    ada.add(email); baru++;
    out.push(sisip('karyawan', { id: crypto.randomUUID(), nrk: `TAC-${u.id}`, nama: u.name || email, email, departemen: u.departemen || '', aktif: false }));
  }
}
console.log(out.join('\n'));
console.error(Object.entries(data).map(([t, r]) => `${t} ${r.length}`).join(', '), `| dari TAC (nonaktif): ${baru}`);
