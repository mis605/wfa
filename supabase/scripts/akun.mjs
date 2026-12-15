// Kelola akun login (Supabase Auth) untuk karyawan. Hanya dijalankan MIS di komputer sendiri.
//   node akun.mjs sinkron  [--keluar <file.csv>]    buat akun untuk karyawan aktif yang belum punya akun
//   node akun.mjs reset <email> [--keluar <file.csv>] reset password satu orang
//   node akun.mjs reset --semua [--keluar <file.csv>] reset password SEMUA karyawan aktif (hari peralihan; hati-hati)
// Password acak, dicetak/ditulis ke file CSV (simpan di luar git, bagikan lewat saluran aman, lalu hapus).
// Akun yang dibuat/direset ditandai wajib_ganti: aplikasi memaksa ganti password saat login pertama.
// Kunci service_role diambil dari CLI Supabase yang sudah login, hanya di memori proses ini.
import { randomInt } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { BASE, kunciService } from './_kunci.mjs';

const DOMAIN = '@gos.co.id';
const args = process.argv.slice(2);
const aksi = args[0];
const keluar = args.includes('--keluar') ? args[args.indexOf('--keluar') + 1] : null;

const svc = kunciService();
const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' };

// Tanpa karakter mirip (0/O, 1/l/I) supaya mudah dibaca & diketik.
const ALFABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const buatPassword = () => Array.from({ length: 12 }, () => ALFABET[randomInt(ALFABET.length)]).join('');

async function api(path, opts = {}) {
  const r = await fetch(BASE + path, { ...opts, headers: H });
  if (!r.ok) throw new Error(`${path} -> ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? null : r.json();
}

const karyawan = (await api('/rest/v1/karyawan?select=nrk,nama,email&aktif=eq.true&order=nrk')).filter(k => {
  if (!k.email.endsWith(DOMAIN)) { console.warn(`LEWATI (bukan ${DOMAIN}): ${k.email}`); return false; }
  return true;
});
const akun = new Map((await api('/auth/v1/admin/users?per_page=1000')).users.map(u => [u.email, u]));

async function set(k, ada) {
  const password = buatPassword();
  // email_confirm: true juga saat reset, agar akun yang sempat didaftarkan pihak lain (belum terkonfirmasi) tetap bisa login
  const body = { password, user_metadata: { wajib_ganti: true }, email_confirm: true };
  if (ada) {
    await api(`/auth/v1/admin/users/${ada.id}`, { method: 'PUT', body: JSON.stringify(body) });
    await api('/rest/v1/rpc/cabut_sesi', { method: 'POST', body: JSON.stringify({ p_email: k.email }) }); // sesi lama tak berlaku lagi
  } else await api('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ ...body, email: k.email }) });
  return { nrk: k.nrk, nama: k.nama, email: k.email, password, hasil: ada ? 'direset' : 'dibuat' };
}

// Sel CSV aman: kutip digandakan; awalan = + - @ diberi ' agar tidak dieksekusi Excel sebagai rumus
const csvSel = (v) => { const s = String(v).replace(/"/g, '""'); return `"${/^[=+\-@]/.test(s) ? "'" + s : s}"`; };

let target;
if (aksi === 'sinkron') target = karyawan.filter(k => !akun.has(k.email));
else if (aksi === 'reset' && args[1] === '--semua') target = karyawan;
else if (aksi === 'reset' && args[1] && !args[1].startsWith('--')) {
  target = karyawan.filter(k => k.email === args[1].toLowerCase());
  if (!target.length) { console.error('Email tidak ditemukan di karyawan aktif (atau bukan ' + DOMAIN + ').'); process.exit(1); }
} else { console.error('Pakai: sinkron | reset <email> | reset --semua   [--keluar file.csv]'); process.exit(1); }

const hasil = [];
for (const k of target) hasil.push(await set(k, akun.get(k.email)));
console.log(`${hasil.length} akun diproses (${hasil.filter(h => h.hasil === 'dibuat').length} dibuat, ${hasil.filter(h => h.hasil === 'direset').length} direset).`);
if (keluar) {
  writeFileSync(keluar, 'nrk,nama,email,password,hasil\n' + hasil.map(h => [h.nrk, h.nama, h.email, h.password, h.hasil].map(csvSel).join(',')).join('\n'));
  console.log('Daftar password ditulis ke', keluar, '(simpan di luar git, hapus setelah dibagikan).');
} else if (hasil.length === 1) console.log(`PASSWORD ${hasil[0].email}: ${hasil[0].password}`);
else if (hasil.length) console.log('Tambahkan --keluar <file.csv> untuk menyimpan daftar password.');
