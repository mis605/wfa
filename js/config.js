// ============================================================
// CONFIG.JS - Konfigurasi aplikasi
// Kunci "publishable" Supabase memang publik (aman di browser): akses data dijaga RLS di database.
// JANGAN pernah menaruh kunci "secret"/"service_role" di sini.
// ============================================================

const APP_CONFIG = {
  supabaseUrl: "https://vableyqpgdotigsjtxbl.supabase.co",
  supabaseKey: "sb_publishable_aIVSafIS1NEjftB9auNSmw_12GPVMkR",

  namaPerusahaan: "PT. GOS INDORAYA",

  // Hanya untuk teks di layar. Aturan sebenarnya (9 jam, status terlambat) ada di database
  // (supabase/migrations/..._fungsi_bisnis.sql); ubah di dua tempat kalau berubah.
  durasiKerjaJam: 9,
};

export { APP_CONFIG };
