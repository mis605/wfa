import test from 'node:test';
import assert from 'node:assert/strict';
import { d1 } from './db.mjs';
import { jalankan, hitungStatus, sisaMenit, wib } from '../worker/api.js';
import { buatHash } from '../worker/auth.js';
import { prosesAntrean, pengirim } from '../worker/email.js';

const HASH = await buatHash('rahasia123');

async function siapkan() {
  const db = d1();
  const orang = [ // nrk, email, atasan, aktif
    ['1', 'mis', '', 1], ['2', 'bos', '', 1], ['3', 'ani', 'bos', 1], ['4', 'budi', 'bos', 1], ['5', 'cici', '', 1], ['6', 'non', 'bos', 0],
  ];
  for (const [nrk, n, atasan, aktif] of orang) {
    db.raw.prepare('INSERT INTO karyawan (id, nrk, nama, email, email_atasan, aktif) VALUES (?, ?, ?, ?, ?, ?)')
      .run(`id-${n}`, nrk, n, `${n}@gos.co.id`, atasan ? `${atasan}@gos.co.id` : '', aktif);
    db.raw.prepare('INSERT INTO akun (email, hash, wajib_ganti) VALUES (?, ?, 0)').run(`${n}@gos.co.id`, HASH);
  }
  db.raw.exec("INSERT INTO superuser (email) VALUES ('mis@gos.co.id')");
  const ctx = { db, appUrl: 'https://x/', ip: '1.1.1.1', kirimAntrean() {} };
  const masuk = async (n) => {
    const { token } = await jalankan(ctx, 'login', { email: `${n}@gos.co.id`, password: 'rahasia123' });
    return (nama, args = {}) => jalankan(ctx, nama, args, token);
  };
  return { db, ctx, masuk };
}

test('aturan waktu', () => {
  assert.equal(hitungStatus('08:00:00'), 'Tepat Waktu');
  assert.equal(hitungStatus('08:00:01'), 'Terlambat Ringan');
  assert.equal(hitungStatus('08:15:00'), 'Terlambat Ringan');
  assert.equal(hitungStatus('08:15:01'), 'Terlambat');
  assert.equal(sisaMenit('08:00:00', '16:59:00'), 1);
  assert.equal(sisaMenit('08:00:00', '17:00:00'), 0);
});

test('login: password salah ditolak, dibatasi setelah 10 kali', async () => {
  const { ctx, db } = await siapkan();
  const coba = (password) => jalankan(ctx, 'login', { email: 'ani@gos.co.id', password });
  for (let i = 0; i < 10; i++) await assert.rejects(coba('salah'), /salah/);
  await assert.rejects(coba('rahasia123'), /Terlalu banyak/);
  assert.equal(db.raw.prepare('SELECT count(*) AS n FROM login_log').get().n, 10);
  await assert.rejects(jalankan(ctx, 'karyawanSemua', {}), /Sesi berakhir/);
  await assert.rejects(jalankan(ctx, 'constructor', {}), /Tidak ditemukan/);
});

test('nonaktif tidak bisa apa-apa', async () => {
  const { masuk } = await siapkan();
  const non = await masuk('non');
  await assert.rejects(non('karyawanSemua'), /karyawan aktif/);
  assert.equal((await non('karyawanByEmail', { email: 'non@gos.co.id' })).aktif, false);
});

test('visibilitas: diri, anak buah, rekan satu atasan; superuser semua', async () => {
  const { masuk } = await siapkan();
  const nrk = async (n) => (await (await masuk(n))('karyawanSemua')).map((k) => k.nrk).sort();
  assert.deepEqual(await nrk('ani'), ['3', '4', '6']);
  assert.deepEqual(await nrk('bos'), ['2', '3', '4', '6']);
  assert.deepEqual(await nrk('cici'), ['5']);
  assert.equal((await nrk('mis')).length, 6);
});

test('absen: sekali sehari, keluar minimal 9 jam', async () => {
  const { masuk, db } = await siapkan();
  const ani = await masuk('ani');
  await assert.rejects(ani('absenKeluar'), /belum melakukan absen masuk/);
  assert.equal((await ani('absenMasuk', { tipe: 'WFA' })).nrk, '3');
  await assert.rejects(ani('absenMasuk'), /sudah melakukan absen masuk/);
  db.raw.prepare('UPDATE absensi SET jam_masuk = ?').run(wib().slice(11));
  await assert.rejects(ani('absenKeluar'), /minimal 9 jam/);
  db.raw.exec("UPDATE absensi SET jam_masuk = '00:00:00'");
  if (wib().slice(11) >= '09:00:00') assert.ok((await ani('absenKeluar')).jam_keluar);
  assert.equal((await (await masuk('cici'))('absensiHariIni', { nrk: '3' })), null);
});

test('permohonan: auto Approved, hanya atasan yang menolak, isi tertutup untuk rekan', async () => {
  const { masuk } = await siapkan();
  const ani = await masuk('ani'), budi = await masuk('budi'), bos = await masuk('bos');
  await assert.rejects((await masuk('cici'))('ajukanPermohonan', { tanggal: ['2027-01-04'] }), /Atasan Anda belum diatur/);
  await assert.rejects(ani('ajukanPermohonan', { tanggal: ['2027-02-30'] }), /Tanggal tidak valid/);
  await assert.rejects(ani('ajukanPermohonan', { tanggal: Array(32).fill('2027-01-04') }), /Maksimal 31/);
  const { id } = await ani('ajukanPermohonan', { tanggal: ['2027-01-04', '2027-02-01'] });
  assert.equal((await ani('permohonanById', { id })).status, 'Approved');
  assert.equal(await budi('permohonanById', { id }), null);
  assert.deepEqual((await budi('jadwalBulan', { dari: '2027-01-01', sampai: '2027-01-31' })).map((x) => x.tanggal), ['2027-01-04']);
  await assert.rejects(budi('prosesPermohonan', { id, status: 'Rejected' }), /bukan atasan/);
  await bos('prosesPermohonan', { id, status: 'Rejected', catatan: 'tidak' });
  assert.equal((await ani('permohonanById', { id })).status, 'Rejected');
});

test('admin: hanya superuser; atur atasan, NRK, akun; tercatat di riwayat', async () => {
  const { masuk, db } = await siapkan();
  const mis = await masuk('mis'), bos = await masuk('bos');
  for (const nama of ['ubahKaryawan', 'tambahKaryawan', 'aturAkun', 'daftarAkun', 'riwayatLogin', 'superuserDaftar']) {
    await assert.rejects(bos(nama, { id: 'id-cici', email: 'cici@gos.co.id' }), /superuser/);
  }
  const ani = await masuk('ani');
  await ani('absenMasuk');
  await mis('ubahKaryawan', { id: 'id-cici', patch: { email_atasan: 'bos@gos.co.id' } });
  await mis('ubahKaryawan', { id: 'id-ani', patch: { nrk: '30' } });
  assert.equal(db.raw.prepare('SELECT nrk FROM absensi').get().nrk, '30');
  await assert.rejects(mis('ubahKaryawan', { id: 'id-mis', patch: { aktif: false } }), /akun sendiri/);
  const r = await mis('aturAkun', { email: 'ani@gos.co.id' });
  assert.equal(r.hasil, 'direset');
  await assert.rejects(ani('karyawanSemua'), /Sesi berakhir/);
  assert.equal((await mis('riwayatPerubahan')).length, 3);
  await assert.rejects(mis('aturLihatSemua', { email: 'mis@gos.co.id', nyala: false }), /terkunci/);
});

test('ganti password', async () => {
  const { masuk, ctx } = await siapkan();
  const ani = await masuk('ani');
  await assert.rejects(ani('gantiPassword', { lama: 'salah', baru: 'barubaru123' }), /lama salah/);
  await ani('gantiPassword', { lama: 'rahasia123', baru: 'barubaru123' });
  assert.ok((await jalankan(ctx, 'login', { email: 'ani@gos.co.id', password: 'barubaru123' })).token);
});

test('email: tanpa SMTP tetap antre; dengan SMTP terkirim ke atasan; gagal diulang', async () => {
  const { masuk, db } = await siapkan();
  await (await masuk('ani'))('ajukanPermohonan', { tanggal: ['2027-01-04'] });
  const status = () => db.raw.prepare('SELECT status, attempts FROM email_outbox').get();
  const surat = [];
  const env = { SMTP_HOST: 'h', SMTP_PORT: '587', SMTP_USER: 'u', SMTP_PASS: 'p' };
  await prosesAntrean({ db, env: {}, appUrl: 'https://x/', kirim: pengirim({}, {}) });
  assert.equal(status().status, 'pending');
  await prosesAntrean({ db, env, appUrl: 'https://x/', kirim: async () => { throw new Error('putus'); } });
  assert.deepEqual({ ...status() }, { status: 'pending', attempts: 1 });
  await prosesAntrean({ db, env, appUrl: 'https://x/', kirim: async (s) => surat.push(s) });
  assert.equal(status().status, 'sent');
  assert.deepEqual(surat[0].to, ['bos@gos.co.id']);
  assert.match(surat[0].html, /https:\/\/x\/\?action=reject/);
});

test('lupa password: tautan sekali pakai, tidak membocorkan siapa terdaftar', async () => {
  const { ctx, db } = await siapkan();
  await assert.rejects(jalankan(ctx, 'lupaPassword', { email: 'ani@gos.co.id' }), /Email belum aktif/);
  const surat = [], janji = [];
  Object.assign(ctx, { kirim: async (s) => surat.push(s), tunggu: (p) => janji.push(p) });
  const minta = (email) => jalankan(ctx, 'lupaPassword', { email });
  for (const e of ['entah@gos.co.id', 'non@gos.co.id', 'ani@gos.co.id', 'ani@gos.co.id']) assert.equal(await minta(e), undefined);
  await Promise.all(janji);
  assert.equal(surat.length, 1);
  const token = /#reset=([0-9a-f]{64})/.exec(surat[0].html)[1];
  await assert.rejects(jalankan(ctx, 'pasangPassword', { token, baru: 'pendek' }), /minimal 8/);
  await jalankan(ctx, 'pasangPassword', { token, baru: 'barubaru123' });
  await assert.rejects(jalankan(ctx, 'pasangPassword', { token, baru: 'lagilagi123' }), /tidak berlaku/);
  assert.ok((await jalankan(ctx, 'login', { email: 'ani@gos.co.id', password: 'barubaru123' })).token);
  await minta('budi@gos.co.id');
  await Promise.all(janji);
  db.raw.exec('UPDATE reset SET kedaluwarsa = 0');
  const basi = /#reset=([0-9a-f]{64})/.exec(surat[1].html)[1];
  await assert.rejects(jalankan(ctx, 'pasangPassword', { token: basi, baru: 'barubaru123' }), /tidak berlaku/);
});

test('kirim tautan oleh admin: hanya superuser, gagal kirim dilaporkan', async () => {
  const { ctx, masuk, db } = await siapkan();
  ctx.kirim = async () => { throw new Error('535 auth'); };
  const mis = await masuk('mis');
  await assert.rejects((await masuk('bos'))('kirimTautan', { email: 'ani@gos.co.id' }), /superuser/);
  await assert.rejects(mis('kirimTautan', { email: 'ani@gos.co.id' }), /535 auth/);
  assert.equal(db.raw.prepare('SELECT count(*) AS n FROM reset').get().n, 0);
});

test('pembatas: IP lain tidak ikut terkunci; reset password membuka kunci', async () => {
  const { ctx, masuk } = await siapkan();
  const coba = (ip, password = 'rahasia123') => jalankan({ ...ctx, ip }, 'login', { email: 'ani@gos.co.id', password });
  for (let i = 0; i < 10; i++) await assert.rejects(coba('9.9.9.9', 'salah'), /salah/);
  await assert.rejects(coba('9.9.9.9'), /Terlalu banyak/);
  assert.ok((await coba('1.1.1.1')).token);
  const { password } = await (await masuk('mis'))('aturAkun', { email: 'ani@gos.co.id' });
  assert.ok((await coba('9.9.9.9', password)).token);
});

test('wajib ganti password dipaksa server', async () => {
  const { masuk, db } = await siapkan();
  db.raw.exec("UPDATE akun SET wajib_ganti = 1 WHERE email = 'ani@gos.co.id'");
  const ani = await masuk('ani');
  await assert.rejects(ani('absenMasuk'), /Ganti password/);
  await ani('gantiPassword', { lama: 'rahasia123', baru: 'barubaru123' });
  assert.ok(await ani('absenMasuk'));
});
