// Tes skema + RLS + fungsi bisnis. Jalan di Postgres WASM (pglite), tanpa Docker:  npm install && npm test
// Peran & auth.jwt() Supabase ditiru secukupnya; migration yang dites adalah file asli di ../migrations.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';

const db = new PGlite();
const mig = new URL('../migrations/', import.meta.url);

before(async () => {
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users (id uuid default gen_random_uuid(), email text, last_sign_in_at timestamptz);
    create table auth.sessions (id uuid default gen_random_uuid(), user_id uuid);
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    grant usage on schema public, auth to anon, authenticated, service_role;
    grant execute on function auth.jwt() to anon, authenticated;
  `);
  for (const f of readdirSync(mig).filter(f => f.endsWith('.sql')).sort())
    await db.exec(readFileSync(new URL(f, mig), 'utf8'));
  // a = atasan dari b,c ; x = atasan dari d ; su = superuser ; z = nonaktif
  await db.exec(`
    insert into karyawan (nrk, nama, email, email_atasan, aktif) values
      ('1','A','a@t.id','su@t.id',true), ('2','B','b@t.id','a@t.id',true), ('3','C','c@t.id','a@t.id',true),
      ('4','D','d@t.id','x@t.id',true), ('5','X','x@t.id','su@t.id',true), ('6','SU','su@t.id','',true),
      ('7','Z','z@t.id','a@t.id',false);
    insert into superuser values ('su@t.id');
  `);
});

// Jalankan fn sebagai user (email) dengan peran authenticated; selalu kembali ke postgres.
async function as(email, fn) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ email })]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const q = async (sql, p) => (await db.query(sql, p)).rows;
const nrks = async (sql) => (await q(sql)).map(r => r.nrk).sort().join(',');
const gagal = (promise, pola) => assert.rejects(promise, pola);

test('hitung_status & sisa_menit_kerja (aturan waktu)', async () => {
  const [r] = await q(`select hitung_status('08:00') a, hitung_status('08:01') b, hitung_status('08:15') c, hitung_status('08:16') d,
                              sisa_menit_kerja('08:00','16:30') e, sisa_menit_kerja('08:00','17:00') f, sisa_menit_kerja('08:00','17:01') g`);
  assert.deepEqual(r, { a: 'Tepat Waktu', b: 'Terlambat Ringan', c: 'Terlambat Ringan', d: 'Terlambat', e: 30, f: 0, g: -1 });
});

test('visibilitas karyawan: diri sendiri, anak buah, rekan sejawat, superuser', async () => {
  assert.equal(await as('b@t.id', () => nrks('select nrk from karyawan')), '2,3,7');    // diri + rekan (nonaktif tetap tampil sebagai rekan), bukan atasan/d
  assert.equal(await as('a@t.id', () => nrks('select nrk from karyawan')), '1,2,3,5,7'); // diri + anak buah (termasuk nonaktif) + rekan sejawat (x)
  assert.equal(await as('su@t.id', () => nrks('select nrk from karyawan')), '1,2,3,4,5,6,7');
  assert.equal(await as('stranger@t.id', () => nrks('select nrk from karyawan')), '');   // bukan karyawan = tak lihat apa pun
  assert.equal(await as('z@t.id', () => nrks('select nrk from karyawan')), '');          // nonaktif = tertutup
});

test('anon tidak bisa baca apa pun; authenticated tidak bisa baca outbox/superuser', async () => {
  await db.exec('set role anon');
  await gagal(db.query('select * from karyawan'), /permission denied/);
  await db.exec('reset role');
  await as('su@t.id', async () => {
    await gagal(db.query('select * from email_outbox'), /permission denied/);
    await gagal(db.query('select * from superuser'), /permission denied/);
  });
});

test('tulis langsung ke absensi/permohonan ditolak; karyawan hanya oleh atasan', async () => {
  await as('b@t.id', async () => {
    await gagal(db.query(`insert into absensi (nrk,tanggal,jam_masuk,status) values ('2','2026-01-01','08:00','Tepat Waktu')`), /permission denied/);
    await gagal(db.query(`update permohonan set status='Approved'`), /permission denied/);
    await gagal(db.query(`insert into karyawan (nrk,nama,email,email_atasan) values ('9','N','n@t.id','a@t.id')`), /row-level security/);
  });
  await as('a@t.id', async () => {
    await db.query(`insert into karyawan (nrk,nama,email,email_atasan) values ('9','N','n@t.id','a@t.id')`);
    await gagal(db.query(`update karyawan set email_atasan='x@t.id' where nrk='9'`), /row-level security/); // tak boleh oper ke tim lain
    await db.query(`update karyawan set aktif=false where nrk='9'`);                                        // nonaktifkan boleh
  });
});

test('absen masuk/keluar', async () => {
  await as('b@t.id', async () => {
    const [r] = await q(`select * from absen_masuk('WFA','tes')`);
    assert.equal(r.nrk, '2'); assert.equal(r.tipe, 'WFA'); assert.ok(r.status);
    await gagal(db.query(`select absen_masuk('WFO')`), /sudah melakukan absen masuk/);
    await gagal(db.query(`select absen_keluar()`), /Belum bisa absen keluar. Sisa waktu/);
    await gagal(db.query(`select absen_masuk('Salah')`), /tidak valid|sudah melakukan/);
  });
  assert.equal(await as('c@t.id', () => nrks('select nrk from absensi')), '2');      // rekan melihat absen b
  assert.equal(await as('d@t.id', () => nrks('select nrk from absensi')), '');       // tim lain tidak
  await as('stranger@t.id', () => gagal(db.query(`select absen_masuk('WFO')`), /tidak terdaftar/));
  await as('c@t.id', () => gagal(db.query(`select absen_keluar()`), /belum melakukan absen masuk/));
  // jalur sukses keluar: majukan jam masuk b jadi 00:00 lalu mundurkan "sekarang" lewat fungsi murni sudah dites di atas
  await db.exec(`update absensi set jam_masuk='00:00' where nrk='2'`);
  const [{ s }] = await q(`select sisa_menit_kerja('00:00', date_trunc('second', now() at time zone 'Asia/Jakarta')::time) s`);
  if (s <= 0) await as('b@t.id', async () => {
    const [r] = await q(`select * from absen_keluar('pulang')`);
    assert.ok(r.jam_keluar); assert.equal(r.keterangan, 'pulang');
    await gagal(db.query(`select absen_keluar()`), /sudah melakukan absen keluar/);
  });
});

test('permohonan: ajukan, privasi, proses oleh atasan, notifikasi', async () => {
  let id;
  await as('b@t.id', async () => {
    const [r] = await q(`select * from ajukan_permohonan('WFA', array['2026-06-01','2026-06-02']::date[], 'urusan')`);
    id = r.id; assert.equal(r.status, 'Approved'); assert.equal(r.email_atasan, 'a@t.id');
    await gagal(db.query(`select ajukan_permohonan('WFA', '{}'::date[])`), /minimal satu tanggal/);
  });
  assert.equal((await q(`select count(*)::int n from email_outbox where jenis='permohonan_baru'`))[0].n, 1);

  assert.equal((await as('c@t.id', () => q('select * from permohonan'))).length, 0);           // rekan tak lihat isi/catatan
  assert.equal((await as('c@t.id', () => q('select * from permohonan_harian'))).length, 2);    // tapi lihat jadwalnya
  assert.equal((await as('d@t.id', () => q('select * from permohonan_harian'))).length, 0);    // tim lain tidak
  assert.equal((await as('a@t.id', () => q('select * from permohonan'))).length, 1);           // atasan lihat

  await as('c@t.id', () => gagal(db.query(`select proses_permohonan($1,'Rejected')`, [id]), /bukan atasan/));
  await as('a@t.id', async () => {
    const [r] = await q(`select * from proses_permohonan($1,'Rejected','tidak cocok')`, [id]);
    assert.equal(r.status, 'Rejected');
  });
  assert.equal((await as('b@t.id', () => q('select * from permohonan_harian'))).length, 0);    // ditolak = hilang dari kalender
  await as('c@t.id', () => db.query(`select tandai_notified($1)`, [id]));                      // bukan pemilik: tak berefek
  assert.equal((await q(`select notified_user from permohonan where id=$1`, [id]))[0].notified_user, false);
  await as('b@t.id', () => db.query(`select tandai_notified($1)`, [id]));
  assert.equal((await q(`select notified_user from permohonan where id=$1`, [id]))[0].notified_user, true);
  assert.equal((await q(`select count(*)::int n from email_outbox where jenis='permohonan_diproses'`))[0].n, 1);
});

test('nrk_berikutnya: melihat semua karyawan, hanya untuk karyawan aktif', async () => {
  await db.exec(`insert into karyawan (nrk,nama,email,email_atasan) values ('99','Tim Lain','lain@t.id','x@t.id')`);
  assert.equal((await as('a@t.id', () => q('select nrk_berikutnya() n')))[0].n, '100'); // a (atasan) tak melihat nrk 99, tetap 100
  assert.equal((await as('b@t.id', () => q('select nrk_berikutnya() n')))[0].n, null);   // staf tanpa anak buah: tidak
  assert.equal((await as('stranger@t.id', () => q('select nrk_berikutnya() n')))[0].n, null);
});

test('login_log: berhasil & gagal tercatat, email asing tidak, tertutup dari API', async () => {
  await as('b@t.id', () => db.query(`select catat_login('Chrome tes')`));
  await db.exec('set role anon');
  await db.query(`select catat_login_gagal('B@T.ID ', 'Chrome tes')`);
  await db.query(`select catat_login_gagal('b@t.id')`);        // dalam 10 detik: tidak dicatat ganda
  await db.query(`select catat_login_gagal('asing@x.id')`);    // bukan karyawan: tidak dicatat
  await gagal(db.query('select * from login_log'), /permission denied/);
  await gagal(db.query(`select catat_login()`), /permission denied/);
  await db.exec('reset role');
  const rows = await q('select email, nama, berhasil from login_log order by id');
  assert.deepEqual(rows, [{ email: 'b@t.id', nama: 'B', berhasil: true }, { email: 'b@t.id', nama: 'B', berhasil: false }]);
  assert.equal((await as('su@t.id', () => q('select * from login_log'))).length, 2);   // superuser boleh baca
  assert.equal((await as('b@t.id', () => q('select * from login_log'))).length, 0);    // lainnya: tak ada baris
});

test('riwayat_perubahan: tercatat otomatis, hanya superuser yang membaca', async () => {
  await db.exec(`delete from riwayat_perubahan`);
  await as('su@t.id', () => db.query(`update karyawan set email_atasan='x@t.id', jabatan='Staff' where nrk='3'`));
  await db.query(`select set_config('request.jwt.claims', '', false)`);                      // koneksi Dashboard: tanpa identitas JWT
  await db.exec(`update karyawan set departemen='IT' where nrk='3'`);
  await as('a@t.id', () => db.query(`insert into karyawan (nrk,nama,email,email_atasan) values ('77','Baru','baru@t.id','a@t.id')`));
  const r = await q(`select oleh, aksi, kunci, detail from riwayat_perubahan order by id`);
  assert.deepEqual(r.map(x => [x.oleh, x.aksi, x.kunci]), [['su@t.id','ubah','3'], ['dashboard/sistem','ubah','3'], ['a@t.id','tambah','77']]);
  assert.deepEqual(r[0].detail, { email_atasan: { dari: 'a@t.id', ke: 'x@t.id' }, jabatan: { dari: '', ke: 'Staff' } });
  assert.equal(r[2].detail.nama, 'Baru');
  assert.equal((await as('su@t.id', () => q('select * from riwayat_perubahan'))).length, 3);
  assert.equal((await as('a@t.id', () => q('select * from riwayat_perubahan'))).length, 0);
  // tandai_notified tidak membuat catatan; perubahan status membuatnya
  await db.exec(`delete from riwayat_perubahan`);
  const [{ id }] = await as('b@t.id', () => q(`select id from ajukan_permohonan('WFA', array['2026-07-01']::date[], 'x')`));
  await as('b@t.id', () => db.query(`select tandai_notified($1)`, [id]));
  assert.equal((await q('select * from riwayat_perubahan')).length, 0);
  await as('x@t.id', () => db.query(`select proses_permohonan($1,'Rejected')`, [id])).catch(() => {});
});

test('admin_daftar_akun & service_role', async () => {
  await db.exec(`insert into auth.users (email) values ('a@t.id')`);
  assert.deepEqual((await as('su@t.id', () => q('select email from admin_daftar_akun()'))).map(r => r.email), ['a@t.id']);
  await as('a@t.id', () => gagal(db.query('select * from admin_daftar_akun()'), /Hanya superuser/));
  await db.exec('set role service_role');
  assert.ok((await q('select count(*)::int n from karyawan'))[0].n > 5);   // service_role melewati RLS
  await db.exec('reset role');
});

test('pengerasan: staf bukan atasan tak bisa tambah karyawan; atasan tak bisa ubah NRK/email', async () => {
  await as('b@t.id', () => gagal(db.query(`insert into karyawan (nrk,nama,email,email_atasan) values ('55','Palsu','palsu@t.id','b@t.id')`), /row-level security/));
  await as('a@t.id', async () => {
    await gagal(db.query(`update karyawan set email='baru-b@t.id' where nrk='2'`), /superuser/);
    await gagal(db.query(`update karyawan set nrk='222' where nrk='2'`), /superuser/);
    await db.query(`update karyawan set jabatan='Lead' where nrk='2'`);             // ubah biasa tetap boleh
  });
  await as('su@t.id', () => db.query(`update karyawan set jabatan='Lead2' where nrk='2'`));
});

test('pengerasan: batas input, throttle log, blok ganti email, cabut sesi', async () => {
  await as('b@t.id', async () => {
    await gagal(db.query(`select ajukan_permohonan('WFA', array(select d::date from generate_series('2026-01-01'::date,'2026-03-01'::date,'1 day') d), '')`), /Maksimal 31/);
    await gagal(db.query(`select ajukan_permohonan('WFA', array['2026-07-01']::date[], repeat('x', 501))`), /maksimal 500/);
    await gagal(db.query(`select ajukan_permohonan('WFA', array['2026-07-01', null]::date[], '')`), /tidak valid/);
  });
  // throttle catat_login: dua panggilan beruntun = satu baris
  await db.exec('delete from login_log');
  await as('c@t.id', async () => { await db.query(`select catat_login('x')`); await db.query(`select catat_login('x')`); });
  assert.equal((await q("select count(*)::int n from login_log where email='c@t.id'"))[0].n, 1);
  // batas global login gagal: 60 per menit
  await db.exec(`insert into login_log (email, berhasil) select 'x'||g||'@t.id', false from generate_series(1,60) g`);
  await db.exec('set role anon'); await db.query(`select catat_login_gagal('b@t.id')`); await db.exec('reset role');
  assert.equal((await q("select count(*)::int n from login_log where email='b@t.id'"))[0].n, 0);
  // email akun Auth tak boleh berubah
  await db.exec(`insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000001', 'u@t.id')`);
  await gagal(db.query(`update auth.users set email='mis@t.id' where email='u@t.id'`), /tidak boleh diubah/);
  await db.exec(`update auth.users set last_sign_in_at = now() where email='u@t.id'`);   // kolom lain tetap boleh
  // cabut sesi hanya untuk service_role
  await db.exec(`insert into auth.sessions (user_id) values ('00000000-0000-0000-0000-000000000001')`);
  await as('su@t.id', () => gagal(db.query(`select cabut_sesi('u@t.id')`), /permission denied/));
  await db.exec('set role service_role'); await db.query(`select cabut_sesi('U@t.id')`); await db.exec('reset role');
  assert.equal((await q('select count(*)::int n from auth.sessions'))[0].n, 0);
});

test('sakelar lihat semua: superuser bisa mematikan, MIS terkunci, hak admin tetap', async () => {
  await db.exec(`
    insert into superuser (email) values ('mis@gos.co.id');
    insert into absensi (nrk, tanggal, jam_masuk, status) values ('1','2026-05-05','08:00','Tepat Waktu'), ('4','2026-05-05','08:00','Tepat Waktu');
    insert into permohonan (nrk, tipe, tanggal, status, email_atasan) values ('4','WFA',array['2026-05-05']::date[],'Approved','x@t.id');
  `);
  const lihat = () => Promise.all([
    nrks("select nrk from absensi where tanggal = '2026-05-05'"),
    nrks("select nrk from permohonan where tanggal = array['2026-05-05']::date[]"),
    nrks("select nrk from permohonan_harian where nrk = '4'"),
    q('select count(*)::int n from karyawan').then(r => r[0].n),
  ]);
  await as('b@t.id', () => gagal(db.query(`select atur_lihat_semua('su@t.id', false)`), /superuser/));
  await as('b@t.id', () => gagal(db.query('select * from superuser_daftar()'), /superuser/));
  const jumlah = (await q('select count(*)::int n from karyawan'))[0].n;
  await as('su@t.id', async () => {
    assert.deepEqual((await lihat()).slice(0, 2), ['1,4', '4']);
    await db.query(`select atur_lihat_semua('SU@t.id', false)`);
    assert.deepEqual(await lihat(), ['1', '', '', jumlah]); // tak lihat d; daftar karyawan (Admin) tetap utuh
    assert.equal((await q('select is_superuser() s'))[0].s, true);
    await gagal(db.query(`select atur_lihat_semua('mis@gos.co.id', false)`), /terkunci/);
    await db.query(`select atur_lihat_semua('su@t.id', true)`);
    assert.deepEqual((await lihat()).slice(0, 2), ['1,4', '4']);
  });
  await gagal(db.query(`update superuser set lihat_semua = false where email = 'mis@gos.co.id'`), /mis_selalu_lihat_semua/);
  assert.equal((await q("select count(*)::int n from riwayat_perubahan where tabel = 'superuser' and aksi = 'ubah'"))[0].n, 2);
});
