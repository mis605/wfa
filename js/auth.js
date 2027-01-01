// ============================================================
// AUTH.JS - Login email + password; sesi disimpan sebagai cookie HttpOnly oleh server.
// ============================================================

import { api } from './api.js';

class AuthService {
  constructor() {
    this.session = null;
    this.initialized = false;
  }

  async init() {
    if (this.initialized) return;
    try { this.session = await api('saya'); }
    catch (err) { if (err.status !== 401) throw err; }
    this.initialized = true;
  }

  // "ingat saya" mati = cookie sesi, hilang saat browser ditutup (komputer bersama)
  async login(email, password, ingat = true) {
    this.session = await api('login', { email, password, ingat, perangkat: navigator.userAgent });
    this.initialized = true;
  }

  async gantiPassword(lama, baru) {
    await api('gantiPassword', { lama, baru });
    this.session.wajibGanti = false;
  }

  lupaPassword(email) {
    return api('lupaPassword', { email });
  }

  pasangPassword(token, baru) {
    return api('pasangPassword', { token, baru });
  }

  async logout() {
    await api('logout');
    this.session = null;
  }

  // Akun baru / hasil reset MIS: wajib ganti password saat login pertama
  wajibGanti() {
    return this.session?.wajibGanti === true;
  }

  isLoggedIn() {
    return !!this.session;
  }

  async getUserProfile() {
    return { mail: this.session?.email || '' };
  }
}

const authService = new AuthService();
export default authService;
