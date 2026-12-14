// ============================================================
// AUTH.JS - Login via Supabase Auth (email + password)
// Magic link menyusul setelah SMTP kantor siap: cukup tambah signInWithOtp di sini.
// ============================================================

import { APP_CONFIG } from './config.js';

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
    this.client = supabase.createClient(APP_CONFIG.supabaseUrl, APP_CONFIG.supabaseKey);
    // Sesi tersimpan di localStorage & diperbarui otomatis oleh supabase-js
    const { data } = await this.client.auth.getSession();
    this.session = data.session;
    this.client.auth.onAuthStateChange((_event, session) => { this.session = session; });
    this.initialized = true;
  }

  async login(email, password) {
    await this.init();
    const { data, error } = await this.client.auth.signInWithPassword({
      email: String(email || '').trim().toLowerCase(),
      password: password || '',
    });
    if (error) {
      throw new Error(error.message === 'Invalid login credentials' ? 'Email atau password salah.' : error.message);
    }
    this.session = data.session;
    // Catat riwayat login; kegagalan mencatat tidak boleh menghalangi login.
    this.client.rpc('catat_login', { p_perangkat: navigator.userAgent }).then(({ error: e }) => {
      if (e) console.warn('Gagal mencatat login:', e.message);
    });
  }

  async logout() {
    await this.init();
    await this.client.auth.signOut();
    this.session = null;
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
