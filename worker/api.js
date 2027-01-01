// API aplikasi: POST /api/<nama> dengan body JSON. Semua aturan bisnis & hak akses ditegakkan di sini
// (padanan RLS + fungsi SQL di supabase/migrations). Tidak ada SQL dari klien.
import { buatHash, cocok, buatPassword, buatToken, sidik } from './auth.js';
import { esc, bingkai } from '../supabase/functions/kirim-email/kirim.mjs';

const DOMAIN = '@gos.co.id';
const TERKUNCI = 'mis@gos.co.id';
const UMUR_SESI = 30 * 86400000;

export class Tolak extends Error {
  constructor(pesan, status = 400) { super(pesan); this.status = status; }
}

const lc = (v) => String(v ?? '').trim().toLowerCase();
const teks = (v, maks = 200) => String(v ?? '').trim().slice(0, maks);
// Jam dinding WIB, "YYYY-MM-DD HH:MM:SS"
export const wib = (ms = Date.now()) => new Date(ms + 7 * 3600000).toISOString().slice(0, 19).replace('T', ' ');

export const hitungStatus = (jam) => (jam <= '08:00:00' ? 'Tepat Waktu' : jam <= '08:15:00' ? 'Terlambat Ringan' : 'Terlambat');
const detik = (jam) => jam.split(':').reduce((a, x) => a * 60 + Number(x), 0);
export const sisaMenit = (masuk, sekarang) => Math.ceil((9 * 3600 - (detik(sekarang) - detik(masuk))) / 60);

const q = (ctx, sql, ...v) => ctx.db.prepare(sql).bind(...v);
const semua = async (ctx, sql, ...v) => (await q(ctx, sql, ...v).all()).results;
const satu = (ctx, sql, ...v) => q(ctx, sql, ...v).first();
const audit = (ctx, tabel, aksi, kunci, detail) =>
  q(ctx, 'INSERT INTO riwayat_perubahan (oleh, tabel, aksi, kunci, detail) VALUES (?, ?, ?, ?, ?)',
    ctx.saya.email, tabel, aksi, kunci, JSON.stringify(detail)).run();

// Siapa boleh dilihat: lihat_semua, diri sendiri, anak buah langsung, rekan satu atasan.
// ?1 = lihat_semua, ?2 = email saya, ?3 = email atasan saya
const BISA_LIHAT = `(?1 = 1 OR k.email = ?2 OR k.email_atasan = ?2 OR (k.email_atasan <> '' AND k.email_atasan = ?3))`;
const lihat = (ctx) => [ctx.saya.lihatSemua ? 1 : 0, ctx.saya.email, ctx.saya.karyawan.email_atasan];
const bolehPermohonan = (ctx, p) =>
  ctx.saya.lihatSemua || p.email_atasan === ctx.saya.email || p.nrk === ctx.saya.karyawan.nrk;

const wajibSuper = (ctx) => { if (!ctx.saya.superuser) throw new Tolak('Hanya superuser.', 403); };
const barisKaryawan = (k) => k && { ...k, aktif: !!k.aktif };
const barisPermohonan = ({ k_nama, k_email, ...p }) => ({
  ...p, tanggal: JSON.parse(p.tanggal), notified_user: !!p.notified_user,
  karyawan: { nama: k_nama, email: k_email },
});
const PILIH_PERMOHONAN = 'SELECT p.*, k.nama AS k_nama, k.email AS k_email FROM permohonan p JOIN karyawan k ON k.nrk = p.nrk';

function bulan({ dari, sampai }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dari) || !/^\d{4}-\d{2}-\d{2}$/.test(sampai)) throw new Tolak('Periode tidak valid.');
  return [dari, sampai];
}

// ---------- Pembatas percobaan ----------

const JENDELA = 15 * 60000;
const hitung = async (ctx, kunci) => (await satu(ctx, 'SELECT count(*) AS n FROM batas WHERE kunci = ? AND waktu > ?', kunci, Date.now() - JENDELA)).n;
const catat = (ctx, ...kunci) => ctx.db.batch(kunci.map((k) => q(ctx, 'INSERT INTO batas (kunci, waktu) VALUES (?, ?)', k, Date.now())));
export const bersihkan = (db) => db.batch([
  db.prepare('DELETE FROM batas WHERE waktu < ?').bind(Date.now() - JENDELA),
  db.prepare('DELETE FROM sesi WHERE kedaluwarsa < ?').bind(Date.now()),
  db.prepare('DELETE FROM reset WHERE kedaluwarsa < ?').bind(Date.now()),
]);
// Dipakai saat email tidak punya akun, agar lama respons tidak membedakannya.
const HASH_PALSU = `100000$${'0'.repeat(32)}$${'0'.repeat(64)}`;

// ---------- Tautan atur password lewat email ----------

const JAM = 3600000;
const wajibEmail = (ctx) => { if (!ctx.kirim) throw new Tolak('Email belum aktif. Hubungi MIS.', 503); };

// Satu tautan berlaku per orang; yang lama dibatalkan. Token ada di #fragment agar tidak tercatat di log server.
// Token disimpan dulu (pembatas 5 menit langsung berlaku); mengembalikan fungsi pengirim emailnya.
async function buatTautan(ctx, k, umur) {
  const token = buatToken(), h = await sidik(token);
  await ctx.db.batch([
    q(ctx, 'DELETE FROM reset WHERE email = ? OR kedaluwarsa < ?', k.email, Date.now()),
    q(ctx, 'INSERT INTO reset (token, email, dibuat, kedaluwarsa) VALUES (?, ?, ?, ?)', h, k.email, Date.now(), Date.now() + umur),
  ]);
  return async () => {
    try {
      await ctx.kirim({
      to: [k.email], cc: [], subject: 'Atur password AttendHQ',
      html: bingkai('Atur password AttendHQ', '#2b6cb0', `<p>Halo ${esc(k.nama)}, klik tombol di bawah untuk membuat password baru.</p>
<p><a href="${esc(`${ctx.appUrl}#reset=${token}`)}" style="display:inline-block;background:#2b6cb0;color:#fff;padding:12px 24px;text-decoration:none;border-radius:6px;font-weight:bold">Buat Password Baru</a></p>
<p style="font-size:.85rem">Berlaku ${umur / JAM} jam dan hanya sekali pakai. Abaikan email ini bila Anda tidak memintanya.</p>`),
      });
    } catch (e) {
      await q(ctx, 'DELETE FROM reset WHERE token = ?', h).run();
      throw e;
    }
  };
}

// ---------- Sesi ----------

export async function sesiDari(db, token) {
  if (!token) return null;
  const h = await sidik(token);
  const s = await db.prepare('SELECT email, kedaluwarsa FROM sesi WHERE token = ?').bind(h).first();
  if (!s || s.kedaluwarsa < Date.now()) return null;
  // sesi bergeser: kedaluwarsa setelah 30 hari tidak dipakai (ditulis paling sering sekali sehari)
  if (s.kedaluwarsa - Date.now() < UMUR_SESI - 86400000) {
    await db.prepare('UPDATE sesi SET kedaluwarsa = ? WHERE token = ?').bind(Date.now() + UMUR_SESI, h).run();
  }
  const karyawan = await db.prepare('SELECT * FROM karyawan WHERE email = ?').bind(s.email).first();
  const akun = await db.prepare('SELECT wajib_ganti FROM akun WHERE email = ?').bind(s.email).first();
  if (!akun) return null;
  const su = karyawan?.aktif ? await db.prepare('SELECT lihat_semua FROM superuser WHERE email = ?').bind(s.email).first() : null;
  return { email: s.email, token: h, karyawan, wajibGanti: !!akun.wajib_ganti, superuser: !!su, lihatSemua: !!su?.lihat_semua };
}

// Tanpa sesi
export const TERBUKA = {
  // Jawaban selalu sama, terdaftar atau tidak.
  async lupaPassword(ctx, { email }) {
    wajibEmail(ctx);
    if (await hitung(ctx, `lupa:${ctx.ip}`) >= 20) throw new Tolak('Terlalu banyak permintaan. Coba lagi 15 menit lagi.', 429);
    await catat(ctx, `lupa:${ctx.ip}`);
    const k = await satu(ctx, 'SELECT email, nama FROM karyawan WHERE email = ? AND aktif = 1', lc(email));
    if (!k || await satu(ctx, 'SELECT 1 AS x FROM reset WHERE email = ? AND dibuat > ?', k.email, Date.now() - 5 * 60000)) return;
    const kirim = await buatTautan(ctx, k, JAM);
    ctx.tunggu(kirim().catch((e) => console.error('lupaPassword:', e)));
  },

  async pasangPassword(ctx, { token, baru }) {
    if (String(baru ?? '').length < 8) throw new Tolak('Password baru minimal 8 karakter.');
    const r = await satu(ctx, 'DELETE FROM reset WHERE token = ? AND kedaluwarsa > ? RETURNING email', await sidik(String(token)), Date.now());
    if (!r || !await satu(ctx, 'SELECT 1 AS x FROM karyawan WHERE email = ? AND aktif = 1', r.email)) {
      throw new Tolak('Tautan tidak berlaku lagi. Minta tautan baru lewat "Lupa password?".');
    }
    await q(ctx, `INSERT INTO akun (email, hash, wajib_ganti) VALUES (?, ?, 0)
      ON CONFLICT (email) DO UPDATE SET hash = excluded.hash, wajib_ganti = 0`, r.email, await buatHash(String(baru))).run();
    await q(ctx, 'DELETE FROM sesi WHERE email = ?', r.email).run();
    await q(ctx, "DELETE FROM batas WHERE instr(kunci, ?) = 1", `login:${r.email}`).run();
    await audit({ ...ctx, saya: r }, 'akun', 'akun', r.email, { hasil: 'diatur lewat tautan email' });
    return { email: r.email };
  },

  async login(ctx, { email, password, perangkat }) {
    const e = lc(email);
    // Kunci per email+IP: orang lain tidak bisa mengunci akun Anda. Batas per email & per IP menahan tebakan tersebar.
    // ponytail: satu kantor berbagi satu IP, naikkan batas IP bila karyawan > ~50.
    const kunci = [`login:${e}:${ctx.ip}`, `login:${e}`, `login-ip:${ctx.ip}`], maks = [10, 100, 50];
    for (const [i, k] of kunci.entries()) {
      if (await hitung(ctx, k) >= maks[i]) throw new Tolak('Terlalu banyak percobaan. Coba lagi 15 menit lagi.', 429);
    }
    const a = await satu(ctx, 'SELECT hash, wajib_ganti FROM akun WHERE email = ?', e);
    const k = await satu(ctx, 'SELECT nama FROM karyawan WHERE email = ?', e);
    const benar = await cocok(String(password ?? ''), a?.hash ?? HASH_PALSU) && !!a;
    // hanya email karyawan yang dicatat, agar log tidak bisa dibanjiri email sembarang
    if (k) await q(ctx, 'INSERT INTO login_log (email, nama, berhasil, perangkat) VALUES (?, ?, ?, ?)', e, k.nama, benar ? 1 : 0, teks(perangkat)).run();
    if (!benar) {
      await catat(ctx, ...kunci);
      throw new Tolak('Email atau password salah.', 401);
    }
    const token = buatToken();
    await q(ctx, 'INSERT INTO sesi (token, email, kedaluwarsa) VALUES (?, ?, ?)', await sidik(token), e, Date.now() + UMUR_SESI).run();
    await q(ctx, 'UPDATE akun SET login_terakhir = ? WHERE email = ?', wib(), e).run();
    return { email: e, wajibGanti: !!a.wajib_ganti, token };
  },
};

// Perlu sesi, tetapi tidak harus karyawan aktif
export const SESI = {
  saya: (ctx) => ({ email: ctx.saya.email, wajibGanti: ctx.saya.wajibGanti }),
  async logout(ctx) { await q(ctx, 'DELETE FROM sesi WHERE token = ?', ctx.saya.token).run(); },
  async gantiPassword(ctx, { lama, baru }) {
    if (String(baru ?? '').length < 8) throw new Tolak('Password baru minimal 8 karakter.');
    const a = await satu(ctx, 'SELECT hash FROM akun WHERE email = ?', ctx.saya.email);
    if (!await cocok(String(lama ?? ''), a.hash)) throw new Tolak('Password lama salah.');
    await q(ctx, 'UPDATE akun SET hash = ?, wajib_ganti = 0 WHERE email = ?', await buatHash(String(baru)), ctx.saya.email).run();
    await q(ctx, 'DELETE FROM sesi WHERE email = ? AND token <> ?', ctx.saya.email, ctx.saya.token).run();
  },
  // Milik sendiri selalu boleh dibaca, supaya aplikasi bisa menampilkan pesan "Tidak Aktif".
  async karyawanByEmail(ctx, { email }) {
    const e = lc(email);
    if (e !== ctx.saya.email && !ctx.saya.superuser) return null;
    return barisKaryawan(await satu(ctx, 'SELECT * FROM karyawan WHERE email = ?', e));
  },
};

// Perlu karyawan aktif
export const AKTIF = {
  isSuperuser: (ctx) => ctx.saya.superuser,

  async karyawanSemua(ctx) {
    const [semuaBoleh, email, atasan] = lihat(ctx);
    return (await semua(ctx, `SELECT * FROM karyawan k WHERE ${BISA_LIHAT} ORDER BY nama`,
      ctx.saya.superuser ? 1 : semuaBoleh, email, atasan)).map(barisKaryawan);
  },

  async absensiHariIni(ctx, { nrk }) {
    return satu(ctx, `SELECT a.* FROM absensi a JOIN karyawan k ON k.nrk = a.nrk WHERE a.nrk = ?4 AND a.tanggal = ?5 AND ${BISA_LIHAT}`,
      ...lihat(ctx), String(nrk), wib().slice(0, 10));
  },

  async absensiBulan(ctx, args) {
    return semua(ctx, `SELECT a.* FROM absensi a JOIN karyawan k ON k.nrk = a.nrk WHERE a.tanggal BETWEEN ?4 AND ?5 AND ${BISA_LIHAT}`,
      ...lihat(ctx), ...bulan(args));
  },

  async jadwalBulan(ctx, args) {
    return semua(ctx, `SELECT p.nrk, t.value AS tanggal, p.tipe FROM permohonan p JOIN karyawan k ON k.nrk = p.nrk, json_each(p.tanggal) t
      WHERE p.status = 'Approved' AND t.value BETWEEN ?4 AND ?5 AND ${BISA_LIHAT}`, ...lihat(ctx), ...bulan(args));
  },

  async absenMasuk(ctx, { tipe = 'WFO', keterangan }) {
    if (!['WFO', 'WFA', 'Visit'].includes(tipe)) throw new Tolak('Tipe absen tidak valid.');
    const sekarang = wib(), tanggal = sekarang.slice(0, 10), jam = sekarang.slice(11);
    const r = await satu(ctx, `INSERT INTO absensi (id, nrk, tanggal, jam_masuk, status, tipe, keterangan) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (nrk, tanggal) DO NOTHING RETURNING *`,
      crypto.randomUUID(), ctx.saya.karyawan.nrk, tanggal, jam, hitungStatus(jam), tipe, teks(keterangan, 300));
    if (!r) throw new Tolak('Anda sudah melakukan absen masuk hari ini.');
    return r;
  },

  async absenKeluar(ctx, { keterangan }) {
    const sekarang = wib(), jam = sekarang.slice(11);
    const a = await satu(ctx, 'SELECT * FROM absensi WHERE nrk = ? AND tanggal = ?', ctx.saya.karyawan.nrk, sekarang.slice(0, 10));
    if (!a) throw new Tolak('Anda belum melakukan absen masuk hari ini.');
    const sudah = 'Anda sudah melakukan absen keluar hari ini.';
    if (a.jam_keluar) throw new Tolak(sudah);
    const sisa = sisaMenit(a.jam_masuk, jam);
    if (sisa > 0) {
      const lama = sisa >= 60 ? `${Math.floor(sisa / 60)} jam ${sisa % 60} menit` : `${sisa} menit`;
      throw new Tolak(`Belum bisa absen keluar. Sisa waktu: ${lama} (minimal 9 jam kerja).`);
    }
    const r = await satu(ctx, `UPDATE absensi SET jam_keluar = ?, keterangan = coalesce(nullif(?, ''), keterangan)
      WHERE id = ? AND jam_keluar IS NULL RETURNING *`, jam, teks(keterangan, 300), a.id);
    if (!r) throw new Tolak(sudah);
    return r;
  },

  async permohonanByEmail(ctx, { email }) {
    const rows = await semua(ctx, `${PILIH_PERMOHONAN} WHERE k.email = ? ORDER BY p.created_at DESC`, lc(email));
    return rows.filter((p) => bolehPermohonan(ctx, p)).map(barisPermohonan);
  },

  async permohonanById(ctx, { id }) {
    const p = await satu(ctx, `${PILIH_PERMOHONAN} WHERE p.id = ?`, String(id));
    return p && bolehPermohonan(ctx, p) ? barisPermohonan(p) : null;
  },

  async ajukanPermohonan(ctx, { tipe = 'WFA', tanggal, catatan = '' }) {
    if (!['WFA', 'Visit'].includes(tipe)) throw new Tolak('Tipe pengajuan tidak valid.');
    if (!Array.isArray(tanggal) || !tanggal.length) throw new Tolak('Pilih minimal satu tanggal.');
    if (tanggal.length > 31) throw new Tolak('Maksimal 31 tanggal per pengajuan.');
    const valid = (t) => /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t)) && new Date(t).toISOString().startsWith(t);
    if (!tanggal.every(valid)) throw new Tolak('Tanggal tidak valid.');
    if (String(catatan).length > 500) throw new Tolak('Catatan maksimal 500 karakter.');
    const k = ctx.saya.karyawan;
    if (!k.email_atasan) throw new Tolak('Atasan Anda belum diatur. Hubungi HRD.');
    const id = crypto.randomUUID();
    await ctx.db.batch([
      q(ctx, `INSERT INTO permohonan (id, nrk, tipe, tanggal, status, email_atasan, catatan_user) VALUES (?, ?, ?, ?, 'Approved', ?, ?)`,
        id, k.nrk, tipe, JSON.stringify(tanggal), k.email_atasan, String(catatan)),
      q(ctx, `INSERT INTO email_outbox (jenis, permohonan_id) VALUES ('permohonan_baru', ?)`, id),
    ]);
    ctx.kirimAntrean();
    return { id };
  },

  async prosesPermohonan(ctx, { id, status, catatan = '' }) {
    if (!['Approved', 'Rejected'].includes(status)) throw new Tolak('Status tidak valid.');
    if (String(catatan).length > 500) throw new Tolak('Catatan maksimal 500 karakter.');
    const p = await satu(ctx, 'SELECT email_atasan FROM permohonan WHERE id = ?', String(id));
    if (!p) throw new Tolak('Pengajuan tidak ditemukan.');
    if (!ctx.saya.superuser && p.email_atasan !== ctx.saya.email) throw new Tolak('Anda bukan atasan yang berwenang atas pengajuan ini.', 403);
    await ctx.db.batch([
      q(ctx, 'UPDATE permohonan SET status = ?, catatan_atasan = ?, notified_user = 0 WHERE id = ?', status, String(catatan), String(id)),
      q(ctx, `INSERT INTO email_outbox (jenis, permohonan_id) VALUES ('permohonan_diproses', ?)`, String(id)),
    ]);
    ctx.kirimAntrean();
  },

  async tandaiNotified(ctx, { id }) {
    await q(ctx, 'UPDATE permohonan SET notified_user = 1 WHERE id = ? AND nrk = ?', String(id), ctx.saya.karyawan.nrk).run();
  },

  // ---------- Admin (superuser) ----------

  async nrkBerikutnya(ctx) {
    wajibSuper(ctx);
    const r = await satu(ctx, `SELECT coalesce(max(CAST(nrk AS INTEGER)), 0) + 1 AS n FROM karyawan WHERE nrk <> '' AND nrk NOT GLOB '*[^0-9]*'`);
    return String(r.n);
  },

  async tambahKaryawan(ctx, d) {
    wajibSuper(ctx);
    const k = { nrk: teks(d.nrk), nama: teks(d.nama), email: lc(d.email), departemen: teks(d.departemen), jabatan: teks(d.jabatan), email_atasan: lc(d.email_atasan) };
    if (!k.nrk || !k.nama || !k.email.endsWith(DOMAIN)) throw new Tolak(`NRK, nama, dan email ${DOMAIN} wajib diisi.`);
    if (await satu(ctx, 'SELECT 1 AS x FROM karyawan WHERE email = ?', k.email)) throw new Tolak(`Email ${k.email} sudah terdaftar.`);
    if (await satu(ctx, 'SELECT 1 AS x FROM karyawan WHERE nrk = ?', k.nrk)) throw new Tolak(`NIP ${k.nrk} sudah terdaftar.`);
    const id = crypto.randomUUID();
    await q(ctx, 'INSERT INTO karyawan (id, nrk, nama, email, departemen, jabatan, email_atasan) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, k.nrk, k.nama, k.email, k.departemen, k.jabatan, k.email_atasan).run();
    await audit(ctx, 'karyawan', 'tambah', k.nrk, k);
    return { id };
  },

  // Email tidak bisa diubah: ia kunci akun login.
  async ubahKaryawan(ctx, { id, patch = {} }) {
    wajibSuper(ctx);
    const lama = await satu(ctx, 'SELECT * FROM karyawan WHERE id = ?', String(id));
    if (!lama) throw new Tolak('Karyawan tidak ditemukan.');
    const baru = {};
    for (const kol of ['nrk', 'nama', 'departemen', 'jabatan']) if (patch[kol] !== undefined) baru[kol] = teks(patch[kol]);
    if (patch.email_atasan !== undefined) baru.email_atasan = lc(patch.email_atasan);
    if (patch.aktif !== undefined) baru.aktif = patch.aktif ? 1 : 0;
    if (baru.nrk === '' || baru.nama === '') throw new Tolak('NRK dan nama wajib diisi.');
    if (baru.aktif === 0 && lama.email === ctx.saya.email) throw new Tolak('Tidak bisa menonaktifkan akun sendiri.');
    if (baru.nrk && baru.nrk !== lama.nrk && await satu(ctx, 'SELECT 1 AS x FROM karyawan WHERE nrk = ?', baru.nrk)) {
      throw new Tolak(`NIP ${baru.nrk} sudah terdaftar.`);
    }
    const ubah = Object.keys(baru).filter((kol) => baru[kol] !== lama[kol]);
    if (!ubah.length) return;
    await q(ctx, `UPDATE karyawan SET ${ubah.map((kol) => `${kol} = ?`).join(', ')} WHERE id = ?`, ...ubah.map((kol) => baru[kol]), lama.id).run();
    const nilai = (kol, v) => (kol === 'aktif' ? !!v : v);
    await audit(ctx, 'karyawan', 'ubah', baru.nrk ?? lama.nrk,
      Object.fromEntries(ubah.map((kol) => [kol, { dari: nilai(kol, lama[kol]), ke: nilai(kol, baru[kol]) }])));
  },

  async aturAkun(ctx, { email }) {
    wajibSuper(ctx);
    const e = lc(email);
    if (!e.endsWith(DOMAIN)) throw new Tolak(`Hanya email ${DOMAIN}.`);
    if (!await satu(ctx, 'SELECT 1 AS x FROM karyawan WHERE email = ? AND aktif = 1', e)) throw new Tolak('Email tidak terdaftar sebagai karyawan aktif.');
    const ada = !!await satu(ctx, 'SELECT 1 AS x FROM akun WHERE email = ?', e);
    const password = buatPassword(), hasil = ada ? 'direset' : 'dibuat';
    await q(ctx, `INSERT INTO akun (email, hash, wajib_ganti) VALUES (?, ?, 1)
      ON CONFLICT (email) DO UPDATE SET hash = excluded.hash, wajib_ganti = 1`, e, await buatHash(password)).run();
    await q(ctx, 'DELETE FROM sesi WHERE email = ?', e).run();
    await q(ctx, 'DELETE FROM reset WHERE email = ?', e).run();
    await q(ctx, "DELETE FROM batas WHERE instr(kunci, ?) = 1", `login:${e}`).run();
    await audit(ctx, 'akun', 'akun', e, { hasil });
    return { email: e, password, hasil };
  },

  async kirimTautan(ctx, { email }) {
    wajibSuper(ctx);
    wajibEmail(ctx);
    const k = await satu(ctx, 'SELECT email, nama FROM karyawan WHERE email = ? AND aktif = 1', lc(email));
    if (!k) throw new Tolak('Email tidak terdaftar sebagai karyawan aktif.');
    const kirim = await buatTautan(ctx, k, 72 * JAM);
    try { await kirim(); }
    catch (e) { throw new Tolak(`Gagal mengirim email: ${String(e.message).slice(0, 200)}`, 502); }
    await audit(ctx, 'akun', 'akun', k.email, { hasil: 'dikirimi tautan password' });
  },

  async daftarAkun(ctx) {
    wajibSuper(ctx);
    return semua(ctx, 'SELECT email, login_terakhir FROM akun');
  },

  async superuserDaftar(ctx) {
    wajibSuper(ctx);
    return (await semua(ctx, `SELECT s.email, coalesce(k.nama, '') AS nama, s.lihat_semua FROM superuser s
      LEFT JOIN karyawan k ON k.email = s.email ORDER BY s.email`)).map((r) => ({ ...r, lihat_semua: !!r.lihat_semua }));
  },

  async aturLihatSemua(ctx, { email, nyala }) {
    wajibSuper(ctx);
    const e = lc(email);
    if (e === TERKUNCI) throw new Tolak('Akses MIS terkunci: selalu melihat semua.');
    const s = await satu(ctx, 'SELECT lihat_semua FROM superuser WHERE email = ?', e);
    if (!s) throw new Tolak('Superuser tidak ditemukan.');
    await q(ctx, 'UPDATE superuser SET lihat_semua = ? WHERE email = ?', nyala ? 1 : 0, e).run();
    await audit(ctx, 'superuser', 'ubah', e, { lihat_semua: { dari: !!s.lihat_semua, ke: !!nyala } });
  },

  async riwayatPerubahan(ctx) {
    wajibSuper(ctx);
    return (await semua(ctx, 'SELECT * FROM riwayat_perubahan ORDER BY id DESC LIMIT 100')).map((r) => ({ ...r, detail: JSON.parse(r.detail) }));
  },

  async riwayatLogin(ctx) {
    wajibSuper(ctx);
    return (await semua(ctx, 'SELECT * FROM login_log ORDER BY id DESC LIMIT 100')).map((r) => ({ ...r, berhasil: !!r.berhasil }));
  },
};

// Satu pintu: cari handler, cek sesi sesuai kelompoknya.
export async function jalankan(ctx, nama, args, token) {
  if (Object.hasOwn(TERBUKA, nama)) return TERBUKA[nama](ctx, args);
  const h = Object.hasOwn(SESI, nama) ? SESI[nama] : Object.hasOwn(AKTIF, nama) ? AKTIF[nama] : null;
  if (!h) throw new Tolak('Tidak ditemukan.', 404);
  const saya = await sesiDari(ctx.db, token);
  if (!saya) throw new Tolak('Sesi berakhir. Silakan login ulang.', 401);
  if (Object.hasOwn(AKTIF, nama) && !saya.karyawan?.aktif) throw new Tolak('Akun Anda tidak terdaftar sebagai karyawan aktif.', 403);
  if (Object.hasOwn(AKTIF, nama) && saya.wajibGanti) throw new Tolak('Ganti password Anda dulu.', 403);
  return h({ ...ctx, saya }, args);
}
