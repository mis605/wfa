// Ubah ekspor CSV SharePoint (Users/Absen/Request) menjadi satu file SQL transaksi.
// Pakai:  node impor-csv.mjs <folder-csv> <file-sql-keluaran>
// File keluaran berisi data pribadi: simpan DI LUAR git, hapus setelah dipakai.
// Dijalankan sekali (menolak jalan kalau tabel karyawan sudah berisi).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, out] = process.argv.slice(2);
if (!dir || !out) { console.error('Pakai: node impor-csv.mjs <folder-csv> <file-sql-keluaran>'); process.exit(1); }

function csv(file) {
  const t = readFileSync(join(dir, file), 'utf8').replace(/^\uFEFF/, '');
  const rows = []; let r = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { r.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; r.push(f); f = ''; rows.push(r); r = []; }
    else f += c;
  }
  if (f || r.length) { r.push(f); rows.push(r); }
  const h = rows.shift();
  return rows.filter(x => x.length > 1).map(x => Object.fromEntries(h.map((k, i) => [k, (x[i] ?? '').trim()])));
}
const s = v => `'${String(v).replace(/'/g, "''")}'`;
const em = v => s(v.toLowerCase());
const tgl = v => { if (!/^\d{4}-\d\d-\d\d$/.test(v)) throw new Error('Tanggal tidak valid: ' + v); return v; };

const users = csv('WFA Users.csv'), absen = csv('WFA Absen.csv'), req = csv('WFA Request.csv');
const nrks = new Set(users.map(u => u.NRK));
for (const r of [...absen, ...req]) if (!nrks.has(r.NRK)) throw new Error('NRK tidak ada di Users: ' + r.NRK);

const sql = [
  'begin;',
  `do $$ begin if exists (select 1 from public.karyawan) then raise exception 'karyawan sudah berisi data, impor dibatalkan'; end if; end $$;`,
  `insert into public.karyawan (nrk, nama, email, departemen, jabatan, aktif, email_atasan) values\n` +
    users.map(u => `(${s(u.NRK)},${s(u.Nama)},${em(u.Email)},${s(u.Departemen)},${s(u.Jabatan)},${u.Status_Aktif === 'Aktif'},${em(u.Email_Atasan)})`).join(',\n') + ';',
  `insert into public.absensi (nrk, tanggal, jam_masuk, jam_keluar, status, tipe, keterangan) values\n` +
    absen.map(a => `(${s(a.NRK)},${s(tgl(a.Tanggal))},${s(a.Jam_Masuk)},${a.Jam_Keluar ? s(a.Jam_Keluar) : 'null'},${s(a.Status)},${s(a.Tipe || 'WFO')},${s(a.Keterangan)})`).join(',\n') + ';',
  `insert into public.permohonan (nrk, tipe, tanggal, status, email_atasan, catatan_user, catatan_atasan, notified_user) values\n` +
    req.map(r => `(${s(r.NRK)},${s(r.Tipe || 'WFA')},array[${r.Tanggal_WFA.split(',').map(d => s(tgl(d.trim()))).join(',')}]::date[],${s(r.Status)},${em(r.Email_Atasan)},${s(r.Catatan_User)},${s(r.Catatan_Atasan)},${r.Notified_User.toLowerCase() === 'true'})`).join(',\n') + ';',
  `insert into public.superuser values ('mis@gos.co.id'),('anom@gos.co.id'),('farhansyah@gos.co.id');`,
  'commit;',
].join('\n');

writeFileSync(out, sql);
console.log(`karyawan=${users.length} absensi=${absen.length} permohonan=${req.length} -> ${out}`);
