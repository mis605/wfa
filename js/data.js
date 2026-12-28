// ============================================================
// DATA.JS - Akses data via Supabase (pengganti graph.js / SharePoint)
// Nama fungsi & bentuk hasil dipertahankan dari graph.js agar app.js nyaris tak berubah.
// Hak akses (siapa lihat siapa) dan aturan bisnis (status terlambat, 9 jam, approval)
// dijaga di database (RLS + fungsi SQL), bukan di sini.
// ============================================================

import authService from './auth.js';
import { getTodayString } from './utils.js';

const db = async () => { await authService.init(); return authService.client; };

// Lempar error kalau ada; kembalikan data.
function ok({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}

const pad = (n) => String(n).padStart(2, '0');
const lc = (s) => String(s || '').toLowerCase().trim();

// Minta server mengirim email yang mengantre. Sengaja tidak ditunggu: pengajuan sudah tersimpan,
// dan email yang gagal tetap di antrean lalu ikut terkirim pada pemanggilan berikutnya.
const kirimEmail = (c) => { c.functions.invoke('kirim-email').catch(() => {}); };

class DataService {

  _getMonthRange(bulan, tahun) {
    const last = new Date(tahun, bulan, 0).getDate();
    return { firstDay: `${tahun}-${pad(bulan)}-01`, lastDay: `${tahun}-${pad(bulan)}-${pad(last)}` };
  }

  // ============================================================
  // KARYAWAN
  // ============================================================

  _mapKaryawan(k) {
    return {
      id: k.id, nip: k.nrk, nama: k.nama, email: k.email,
      departemen: k.departemen, jabatan: k.jabatan,
      statusAktif: k.aktif ? 'Aktif' : 'Tidak Aktif',
      emailAtasan: k.email_atasan,
    };
  }

  async getAllKaryawan() {
    const c = await db();
    return ok(await c.from('karyawan').select('*').order('nama')).map(k => this._mapKaryawan(k));
  }

  async getKaryawanByEmail(email) {
    const c = await db();
    const k = ok(await c.from('karyawan').select('*').eq('email', lc(email)).maybeSingle());
    return k ? this._mapKaryawan(k) : null;
  }

  // NRK berikutnya dihitung database (melihat semua karyawan, bukan hanya yang terlihat oleh atasan).
  async nrkBerikutnya() {
    const c = await db();
    return ok(await c.rpc('nrk_berikutnya')) || '';
  }

  async tambahKaryawan(d) {
    const c = await db();
    const { data, error } = await c.from('karyawan').insert({
      nrk: d.nip, nama: d.nama, email: lc(d.email),
      departemen: d.departemen || '', jabatan: d.jabatan || '',
      aktif: true, email_atasan: lc(d.emailAtasan),
    }).select('id').single();
    if (error?.code === '23505') {
      throw new Error(error.message.includes('email') ? `Email ${lc(d.email)} sudah terdaftar.` : `NIP ${d.nip} sudah terdaftar.`);
    }
    return ok({ data, error }).id;
  }

  async updateKaryawan(id, d) {
    const patch = {};
    if (d.nip !== undefined) patch.nrk = d.nip;
    if (d.nama !== undefined) patch.nama = d.nama;
    if (d.email !== undefined) patch.email = lc(d.email);
    if (d.departemen !== undefined) patch.departemen = d.departemen;
    if (d.jabatan !== undefined) patch.jabatan = d.jabatan;
    if (d.statusAktif !== undefined) patch.aktif = d.statusAktif === 'Aktif';
    if (d.emailAtasan !== undefined) patch.email_atasan = lc(d.emailAtasan);
    const c = await db();
    ok(await c.from('karyawan').update(patch).eq('id', id));
  }

  // ============================================================
  // ABSENSI
  // ============================================================

  _mapAbsensi(a, k = {}) {
    return {
      id: a.id, nip: a.nrk, nama: k.nama || '', tanggal: a.tanggal,
      jamMasuk: a.jam_masuk || '', jamKeluar: a.jam_keluar || '',
      status: a.status, tipe: a.tipe, emailAtasan: k.email_atasan || '',
      keterangan: a.keterangan || '',
    };
  }

  async getAbsensiHariIni(nip) {
    const c = await db();
    const a = ok(await c.from('absensi').select('*').eq('nrk', nip).eq('tanggal', getTodayString()).maybeSingle());
    return a ? this._mapAbsensi(a) : null;
  }

  // ponytail: satu request, batas 1000 baris PostgREST (~30 orang x 22 hari = 660). Paginasi bila karyawan > ~45.
  async getAbsensiBulanTertentu_All(bulan, tahun) {
    const { firstDay, lastDay } = this._getMonthRange(bulan, tahun);
    const c = await db();
    const [abs, kar] = await Promise.all([
      c.from('absensi').select('*').gte('tanggal', firstDay).lte('tanggal', lastDay),
      c.from('karyawan').select('nrk,nama,email_atasan'),
    ]);
    const byNrk = Object.fromEntries(ok(kar).map(k => [k.nrk, k]));
    return ok(abs).map(a => this._mapAbsensi(a, byNrk[a.nrk]));
  }

  async absenMasuk(d) {
    const c = await db();
    const r = ok(await c.rpc('absen_masuk', { p_tipe: d.tipe || 'WFO', p_keterangan: d.keterangan || '' }));
    return { id: r.id, status: r.status, jamMasuk: r.jam_masuk, tipe: r.tipe };
  }

  async absenKeluar(d) {
    const c = await db();
    const r = ok(await c.rpc('absen_keluar', { p_keterangan: d.keterangan || '' }));
    return { jamKeluar: r.jam_keluar };
  }

  // ============================================================
  // PERMOHONAN WFA / VISIT
  // ============================================================

  _mapPermohonan(p) {
    return {
      id: p.id, nip: p.nrk, nama: p.karyawan?.nama || '', emailUser: p.karyawan?.email || '',
      tanggalWfa: (p.tanggal || []).join(', '), tipe: p.tipe, status: p.status,
      emailAtasan: p.email_atasan, catatanUser: p.catatan_user, catatanAtasan: p.catatan_atasan,
      notifiedUser: p.notified_user ? 'true' : '',
    };
  }

  async getPermohonanWfa(email) {
    const c = await db();
    const rows = ok(await c.from('permohonan').select('*, karyawan!inner(nama,email)')
      .eq('karyawan.email', lc(email)).order('created_at', { ascending: false }));
    return rows.map(p => this._mapPermohonan(p));
  }

  async getPermohonanWfaById(id) {
    const c = await db();
    const p = ok(await c.from('permohonan').select('*, karyawan(nama,email)').eq('id', id).maybeSingle());
    return p ? this._mapPermohonan(p) : null;
  }

  async getApprovedRequestByBulan(bulan, tahun) {
    const { firstDay, lastDay } = this._getMonthRange(bulan, tahun);
    const c = await db();
    const [hari, kar] = await Promise.all([
      c.from('permohonan_harian').select('*').gte('tanggal', firstDay).lte('tanggal', lastDay),
      c.from('karyawan').select('nrk,nama,email_atasan'),
    ]);
    const byNrk = Object.fromEntries(ok(kar).map(k => [k.nrk, k]));
    return ok(hari).map(h => ({
      nip: h.nrk, nama: byNrk[h.nrk]?.nama || '', tanggal: h.tanggal,
      tipe: h.tipe, emailAtasan: byNrk[h.nrk]?.email_atasan || '',
    }));
  }

  // Pengajuan langsung Approved; email ke atasan masuk antrean email_outbox (dikirim belakangan).
  async tambahPermohonanWfa(d) {
    const tanggal = String(d.tanggalWfa).split(',').map(x => x.trim()).filter(Boolean);
    const c = await db();
    const r = ok(await c.rpc('ajukan_permohonan', { p_tipe: d.tipe || 'WFA', p_tanggal: tanggal, p_catatan: d.catatanUser || '' }));
    kirimEmail(c);
    return r.id;
  }

  async markNotifiedUser(id) {
    const c = await db();
    ok(await c.rpc('tandai_notified', { p_id: id }));
  }

  async updateStatusPermohonanWfa(id, status, catatanAtasan = '') {
    const c = await db();
    ok(await c.rpc('proses_permohonan', { p_id: id, p_status: status, p_catatan: catatanAtasan }));
    kirimEmail(c);
  }
}

// ============================================================
// ADMIN (superuser) — dijaga RLS / fungsi database; UI hanya menampilkan menunya untuk superuser
// ============================================================
DataService.prototype.isSuperuser = async function () {
  const c = await db();
  return ok(await c.rpc('is_superuser')) === true;
};

DataService.prototype.superuserDaftar = async function () {
  const c = await db();
  return ok(await c.rpc('superuser_daftar'));
};

DataService.prototype.aturLihatSemua = async function (email, nyala) {
  const c = await db();
  ok(await c.rpc('atur_lihat_semua', { p_email: email, p_nyala: nyala }));
};

// Map email -> login terakhir (string WIB atau null) untuk akun yang sudah ada
DataService.prototype.adminDaftarAkun = async function () {
  const c = await db();
  return new Map(ok(await c.rpc('admin_daftar_akun')).map(a => [a.email, a.login_terakhir]));
};

DataService.prototype.getRiwayatPerubahan = async function (limit = 100) {
  const c = await db();
  return ok(await c.from('riwayat_perubahan').select('*').order('id', { ascending: false }).limit(limit));
};

DataService.prototype.getRiwayatLogin = async function (limit = 100) {
  const c = await db();
  return ok(await c.from('login_log').select('*').order('id', { ascending: false }).limit(limit));
};

// Buat akun login / reset password lewat Edge Function (kunci service_role tetap di server).
DataService.prototype.aturAkun = async function (email) {
  const c = await db();
  const { data, error } = await c.functions.invoke('admin-akun', { body: { email } });
  if (error) {
    let pesan = error.message;
    try { pesan = (await error.context.json()).error || pesan; } catch { /* pakai pesan bawaan */ }
    throw new Error(pesan);
  }
  return data; // { email, password, hasil }
};

const dataService = new DataService();
export default dataService;
