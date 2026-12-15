// ============================================================
// AUTH.JS - Login via Supabase Auth (email + password)
// Magic link menyusul setelah SMTP kantor siap: cukup tambah signInWithOtp di sini.
// ============================================================

import { APP_CONFIG } from './config.js';

// Penyimpanan sesi: localStorage bila "ingat saya" (tetap login), sessionStorage bila tidak
// (sesi hilang saat browser ditutup; untuk komputer bersama). Pilihan disimpan di localStorage.
const PILIHAN = 'attendhq_ingat';
const lain = (s) => (s === localStorage ? sessionStorage : localStorage);
const target = () => (localStorage.getItem(PILIHAN) === '0' ? sessionStorage : localStorage);
const penyimpanan = {
  getItem: (k) => localStorage.getItem(k) ?? sessionStorage.getItem(k),
  setItem: (k, v) => { target().setItem(k, v); lain(target()).removeItem(k); },
  removeItem: (k) => { localStorage.removeItem(k); sessionStorage.removeItem(k); },
};

// Batas tidak aktif: sesi yang tidak dibuka selama 30 hari otomatis keluar (di aplikasi, bukan di Supabase;
// batas bawaan Supabase hanya ada di paket berbayar). Hanya pagar untuk pengguna biasa.
const TERAKHIR = 'attendhq_terakhir';
const BATAS_TIDAK_AKTIF_MS = 30 * 24 * 60 * 60 * 1000;
const tandaiAktif = () => localStorage.setItem(TERAKHIR, String(Date.now()));

class AuthService {
  constructor() {
    this.client = null;
    this.session = null;
    this.initialized = false;
  }

  async init() {
    if (this.initialized) return;
    if (typeof supabase === 'undefined') {
      throw new Error('Library Supabase belum dimuat. Periksa koneksi internet Anda.');
    }
    this.client = supabase.createClient(APP_CONFIG.supabaseUrl, APP_CONFIG.supabaseKey, { auth: { storage: penyimpanan } });
    // Sesi tersimpan di localStorage & diperbarui otomatis oleh supabase-js
    const { data } = await this.client.auth.getSession();
    this.session = data.session;
    const terakhir = Number(localStorage.getItem(TERAKHIR) || 0);
    if (this.session && terakhir && Date.now() - terakhir > BATAS_TIDAK_AKTIF_MS) {
      await this.client.auth.signOut();
      this.session = null;
    }
    tandaiAktif();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tandaiAktif(); });
    this.client.auth.onAuthStateChange((_event, session) => { this.session = session; });
    this.initialized = true;
  }

  async login(email, password, ingat = true) {
    await this.init();
    localStorage.setItem(PILIHAN, ingat ? '1' : '0'); // harus sebelum signIn: menentukan tempat sesi disimpan
    const { data, error } = await this.client.auth.signInWithPassword({
      email: String(email || '').trim().toLowerCase(),
      password: password || '',
    });
    if (error) {
      // Catat login gagal (hanya untuk email karyawan; lihat migration login_log). Tidak menunggu hasilnya.
      this.client.rpc('catat_login_gagal', { p_email: email, p_perangkat: navigator.userAgent });
      throw new Error(error.message === 'Invalid login credentials' ? 'Email atau password salah.' : error.message);
    }
    this.session = data.session;
    // Catat riwayat login; kegagalan mencatat tidak boleh menghalangi login.
    this.client.rpc('catat_login', { p_perangkat: navigator.userAgent }).then(({ error: e }) => {
      if (e) console.warn('Gagal mencatat login:', e.message);
    });
  }

  // Ganti password sendiri (tanpa email): password lama diverifikasi dulu supaya HP yang ditinggal
  // dalam keadaan login tidak bisa dipakai orang lain untuk mengganti password.
  async gantiPassword(lama, baru) {
    await this.init();
    const email = this.session?.user?.email;
    if (!email) throw new Error('Sesi berakhir. Silakan login ulang.');
    if (String(baru).length < 8) throw new Error('Password baru minimal 8 karakter.');
    const { error: e1 } = await this.client.auth.signInWithPassword({ email, password: lama });
    if (e1) throw new Error('Password lama salah.');
    const { error } = await this.client.auth.updateUser({ password: baru, data: { wajib_ganti: false } });
    if (error) throw new Error(error.message);
  }

  async logout() {
    await this.init();
    await this.client.auth.signOut();
    this.session = null;
  }

  // Akun baru / hasil reset MIS: wajib ganti password saat login pertama
  wajibGanti() {
    return this.session?.user?.user_metadata?.wajib_ganti === true;
  }

  isLoggedIn() {
    return !!this.session;
  }

  // Bentuk sama dengan profil Graph lama ({ mail }) supaya app.js tidak perlu banyak berubah.
  async getUserProfile() {
    const email = this.session?.user?.email || '';
    return { mail: email, userPrincipalName: email };
  }

  async getUserPhoto() {
    return null; // tidak ada foto profil (dulu dari M365); avatar memakai inisial
  }
}

const authService = new AuthService();
export default authService;
