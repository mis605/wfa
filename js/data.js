// ============================================================
// DATA.JS - Akses data lewat API Worker (worker/api.js)
// Hak akses (siapa lihat siapa) dan aturan bisnis (status terlambat, 9 jam, approval)
// dijaga di server, bukan di sini.
// ============================================================

import { api } from './api.js';
import { getTodayString } from './utils.js';

const pad = (n) => String(n).padStart(2, '0');
const lc = (s) => String(s || '').toLowerCase().trim();

class DataService {

  _getMonthRange(bulan, tahun) {
    const last = new Date(tahun, bulan, 0).getDate();
    return { firstDay: `${tahun}-${pad(bulan)}-01`, lastDay: `${tahun}-${pad(bulan)}-${pad(last)}` };
  }

  // ============================================================
  // KARYAWAN
  // ============================================================

  async _karyawanByNrk() {
    return Object.fromEntries((await api('karyawanSemua')).map(k => [k.nrk, k]));
  }

  _mapKaryawan(k) {
    return {
      id: k.id, nip: k.nrk, nama: k.nama, email: k.email,
      departemen: k.departemen, jabatan: k.jabatan,
      statusAktif: k.aktif ? 'Aktif' : 'Tidak Aktif',
      emailAtasan: k.email_atasan,
    };
  }

  async getAllKaryawan() {
    return (await api('karyawanSemua')).map(k => this._mapKaryawan(k));
  }

  async getKaryawanByEmail(email) {
    const k = await api('karyawanByEmail', { email });
    return k ? this._mapKaryawan(k) : null;
  }

  // NRK berikutnya dihitung server.
  async nrkBerikutnya() {
    return api('nrkBerikutnya');
  }

  async tambahKaryawan(d) {
    return (await api('tambahKaryawan', {
      nrk: d.nip, nama: d.nama, email: d.email, departemen: d.departemen, jabatan: d.jabatan, email_atasan: d.emailAtasan,
    })).id;
  }

  async updateKaryawan(id, d) {
    await api('ubahKaryawan', { id, patch: {
      nrk: d.nip, nama: d.nama, departemen: d.departemen, jabatan: d.jabatan, email_atasan: d.emailAtasan,
      aktif: d.statusAktif === undefined ? undefined : d.statusAktif === 'Aktif',
    } });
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
    const a = await api('absensiHariIni', { nrk: nip });
    return a ? this._mapAbsensi(a) : null;
  }

  async getAbsensiBulanTertentu_All(bulan, tahun) {
    const { firstDay, lastDay } = this._getMonthRange(bulan, tahun);
    const [abs, byNrk] = await Promise.all([api('absensiBulan', { dari: firstDay, sampai: lastDay }), this._karyawanByNrk()]);
    return abs.map(a => this._mapAbsensi(a, byNrk[a.nrk]));
  }

  async absenMasuk(d) {
    const r = await api('absenMasuk', { tipe: d.tipe || 'WFO', keterangan: d.keterangan || '' });
    return { id: r.id, status: r.status, jamMasuk: r.jam_masuk, tipe: r.tipe };
  }

  async absenKeluar(d) {
    const r = await api('absenKeluar', { keterangan: d.keterangan || '' });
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
    return (await api('permohonanByEmail', { email })).map(p => this._mapPermohonan(p));
  }

  async getPermohonanWfaById(id) {
    const p = await api('permohonanById', { id });
    return p ? this._mapPermohonan(p) : null;
  }

  async getApprovedRequestByBulan(bulan, tahun) {
    const { firstDay, lastDay } = this._getMonthRange(bulan, tahun);
    const [hari, byNrk] = await Promise.all([api('jadwalBulan', { dari: firstDay, sampai: lastDay }), this._karyawanByNrk()]);
    return hari.map(h => ({
      nip: h.nrk, nama: byNrk[h.nrk]?.nama || '', tanggal: h.tanggal,
      tipe: h.tipe, emailAtasan: byNrk[h.nrk]?.email_atasan || '',
    }));
  }

  // Pengajuan langsung Approved; server mengantre dan mengirim email ke atasan.
  async tambahPermohonanWfa(d) {
    const tanggal = String(d.tanggalWfa).split(',').map(x => x.trim()).filter(Boolean);
    return (await api('ajukanPermohonan', { tipe: d.tipe || 'WFA', tanggal, catatan: d.catatanUser || '' })).id;
  }

  async markNotifiedUser(id) {
    await api('tandaiNotified', { id });
  }

  async updateStatusPermohonanWfa(id, status, catatanAtasan = '') {
    await api('prosesPermohonan', { id, status, catatan: catatanAtasan });
  }
}

// ============================================================
// ADMIN (superuser) — dijaga server; UI hanya menampilkan menunya untuk superuser
// ============================================================
Object.assign(DataService.prototype, {
  isSuperuser: () => api('isSuperuser'),
  superuserDaftar: () => api('superuserDaftar'),
  aturLihatSemua: (email, nyala) => api('aturLihatSemua', { email, nyala }),
  // Map email -> login terakhir (string WIB atau null) untuk akun yang sudah ada
  adminDaftarAkun: async () => new Map((await api('daftarAkun')).map(a => [a.email, a.login_terakhir])),
  getRiwayatPerubahan: () => api('riwayatPerubahan'),
  getRiwayatLogin: () => api('riwayatLogin'),
  aturAkun: (email) => api('aturAkun', { email }), // { email, password, hasil }
  kirimTautan: (email) => api('kirimTautan', { email }),
});

const dataService = new DataService();
export default dataService;
