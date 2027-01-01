# AttendHQ — Sistem Presensi Head Office

> **Sejak 1 Jan 2027 backend berjalan di Cloudflare Workers + D1** (https://wfa.helpdesk-it-82e.workers.dev).
> Push ke `main` otomatis di-deploy. Lihat [docs/MIGRASI-D1.md](docs/MIGRASI-D1.md). Bagian di bawah yang menyebut Supabase adalah versi lama (branch `wfa-sharepoint`).

Aplikasi presensi digital untuk karyawan **Head Office PT. GOS INDORAYA**, dibangun sebagai **Progressive Web App (PWA)** di atas **Supabase** (Postgres + Auth). Mendukung tiga tipe kehadiran: WFO, WFA, dan Visit.

> Riwayat pemindahan dari Microsoft 365/SharePoint, keputusan desain, dan checklist peralihan: [`docs/MIGRASI-SUPABASE.md`](docs/MIGRASI-SUPABASE.md).

---

## Fitur Utama

| Fitur | Deskripsi |
|-------|-----------|
| **Login** | Email perusahaan + password (Supabase Auth). Opsi "Ingat saya", ganti password sendiri, wajib ganti password untuk akun baru/hasil reset. Keluar otomatis setelah 30 hari tidak dipakai. |
| **Kalender Kehadiran** | Badge WFO/WFA/Visit per hari dan penanda belum absen. Staf melihat dirinya dan rekan satu atasan, atasan melihat anak buah, superuser melihat semua. |
| **Absen Digital** | Absen masuk & keluar. Status (Tepat Waktu/Terlambat Ringan/Terlambat) dan minimal 9 jam kerja dihitung **di server** memakai jam WIB. |
| **Pengajuan WFA & Visit** | Multi-tanggal, otomatis disetujui. Atasan dapat membatalkan/menolak; pemohon diberi notifikasi di dalam aplikasi. |
| **Kelola Tim** | Atasan menambah, mengubah, dan menonaktifkan anggota timnya. |
| **Admin MIS** | Khusus superuser: cek data karyawan & atasan (peringatan otomatis), tambah/ubah/nonaktifkan, buat akun login & reset password, riwayat perubahan data, riwayat login. |
| **PWA** | Dapat dipasang di layar utama HP (Android & iOS). |

## Arsitektur

```
Browser (SPA/PWA, vanilla JS)
   │  supabase-js (kunci publishable)
   ▼
Supabase
 ├─ Auth            : email + password
 ├─ Postgres + RLS  : karyawan, absensi, permohonan, superuser, login_log, riwayat_perubahan, email_outbox
 ├─ Fungsi SQL      : absen_masuk/keluar, ajukan_permohonan, proses_permohonan, ... (aturan bisnis)
 └─ Edge Function   : admin-akun (buat akun / reset password; kunci service_role hanya di server)
```

Prinsip: **aturan akses dan aturan bisnis dijaga di database**, bukan di browser. Browser hanya menampilkan.

## Struktur Folder

```
index.html, manifest.json, sw.js   SPA, konfigurasi PWA, service worker
css/style.css                      tema gelap
js/app.js                          alur UI (kalender, absen, request, tim)
js/admin.js                        halaman Admin MIS
js/auth.js                         login, sesi, ganti password
js/data.js                         seluruh akses data (pengganti graph.js lama)
js/config.js                       URL + kunci publishable Supabase
js/utils.js                        helper (format, toast, modal, escapeHtml)
js/supabase.min.js                 supabase-js (disimpan lokal)
supabase/migrations/               skema database (satu-satunya cara mengubah struktur)
supabase/functions/admin-akun/     Edge Function admin
supabase/scripts/                  akun.mjs, impor-csv.mjs, backup.mjs
supabase/tests/                    tes database (pglite, tanpa Docker)
docs/                              catatan keputusan & peralihan
```

## Pengembangan

```bash
# Jalankan lokal (statis)
npx serve -l 5500 .            # buka http://localhost:5500

# Tes database (Postgres WASM, tanpa Docker)
cd supabase/tests && npm install && npm test

# Database
npx supabase login                         # sekali, di terminal biasa
npx supabase db push --remote --dry-run    # lihat migration yang akan diterapkan
npx supabase db push --remote --yes
npx supabase functions deploy admin-akun --use-api --remote --yes
```

Struktur database **hanya** diubah lewat file baru di `supabase/migrations/`. Data boleh diedit lewat Dashboard Supabase.

## Operasional (MIS)

| Tugas | Cara |
|---|---|
| Tambah karyawan + buat akun login | Menu avatar → **Admin MIS** → Tambah → lalu "Buat akun" (password sementara tampil sekali). |
| Lupa password | Admin MIS → "Reset password". |
| Nonaktifkan karyawan | Admin MIS → Ubah → Status Nonaktif (langsung tidak bisa login/melihat data). |
| Buat/reset akun massal | `node supabase/scripts/akun.mjs sinkron --keluar <file.csv>` atau `reset --semua`. File berisi password: simpan di luar git, hapus setelah dibagikan. |
| Backup data | `node supabase/scripts/backup.mjs [folder]` (lihat komentar di skrip). |
| Siapa saja yang login / siapa mengubah apa | Admin MIS → tab Riwayat Login / Riwayat Perubahan. |
| Tambah/cabut superuser | Dashboard Supabase → Table Editor → tabel `superuser`. |
| **Pendaftaran publik harus dimatikan** | Dashboard → Authentication → Sign In / Providers → matikan "Allow new users to sign up". Akun hanya dibuat MIS. |

## Hierarki Visibilitas

| Peran | Yang terlihat |
|-------|---------------|
| Staf | Diri sendiri + rekan satu atasan (jadwal saja; catatan pengajuan tetap privat) |
| Atasan | Diri sendiri + anak buah langsung + rekan satu atasan |
| Superuser (tabel `superuser`) | Semua karyawan |

## Email Notifikasi (ditunda)

Pengajuan WFA/Visit dan keputusan atasan masuk ke antrean `email_outbox` (status `pending`). Pengirim email (Resend + subdomain khusus) belum dipasang, jadi belum ada email terkirim; aplikasi tetap berjalan dan notifikasi di dalam aplikasi tetap aktif.

## Tipe Kehadiran

| Tipe | Keterangan | Perlu pengajuan? |
|------|-----------|-----------------|
| WFO | Hadir di kantor | Tidak |
| WFA | Bekerja dari luar kantor | Ya |
| Visit | Kunjungan lapangan/meeting eksternal | Ya |

## Keamanan

- Kunci di `js/config.js` adalah kunci **publishable** (memang publik). Kunci `service_role`/`secret` **tidak boleh** masuk git atau browser.
- Semua tabel memakai Row Level Security; tulis absen/pengajuan hanya lewat fungsi database.
- Data pengguna yang tampil di halaman di-escape (`escapeHtml`); pesan toast memakai `textContent`.
- Password disimpan sebagai hash bcrypt oleh Supabase Auth.
- Perubahan data karyawan, status pengajuan, superuser, dan akun login tercatat otomatis di `riwayat_perubahan`.

## Deployment

GitHub Pages dari branch `main` (statis, tanpa build). Backend (Supabase) terpisah dari hosting. Branch `backup/main-sharepoint` dan tag `sharepoint-final` adalah versi lama berbasis SharePoint.

---

*AttendHQ — PT. GOS INDORAYA · Head Office · 2026*
