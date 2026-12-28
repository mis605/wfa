# Catatan Migrasi AttendHQ: Microsoft 365 → Supabase

Terakhir diperbarui: 2026-12-14 (malam). Branch kerja: `feat/supabase`.
Dokumen ini untuk melanjutkan pekerjaan tanpa mengingat percakapan sebelumnya. **Tidak berisi password atau kunci rahasia.**

## Status 28 Des 2026: peralihan selesai
Produksi (GitHub Pages, branch `main`) sudah memakai Supabase. Branch `feat/supabase` sudah digabung dan dihapus; kerja baru dimulai dari `main`. Bagian di bawah adalah catatan sejarah, sebagian sudah usang.
Superuser punya sakelar **Lihat semua** (Admin MIS → Hak Akses; kolom `superuser.lihat_semua`). `mis@gos.co.id` terkunci menyala oleh constraint database. Sakelar hanya mengatur visibilitas, bukan hak admin.

## 1. Latar belakang
Langganan Microsoft 365 kantor dihentikan **akhir Desember 2026**. AttendHQ bergantung padanya untuk tiga hal: login (Entra ID/MSAL), data (3 SharePoint List), dan email (Graph `Mail.Send`). Semuanya dipindah ke **Supabase** (Postgres + Auth).

## 2. Keputusan penting (apa, kenapa, apa yang ditolak)
| Keputusan | Alasan | Ditolak |
|---|---|---|
| Data & login di **Supabase** | Database sungguhan, skema lewat migration di git, aturan akses di database (RLS) | Google Sheets/GAS (lambat, tanpa kontrol akses per baris), tetap M365 versi murah (kantor tidak memilihnya) |
| Login **email + password** (Supabase Auth) | Tidak butuh email sama sekali; email bawaan Supabase hanya untuk anggota tim & sangat terbatas | Google/GitHub login (kantor tidak pakai Google Workspace) |
| **Magic link** menyusul | Butuh SMTP yang sudah jalan | Dipaksakan sekarang |
| Email approval via **Resend** + subdomain khusus (mis. `notif.gos.co.id`), **ditahan dulu** | Stalwart (VPS) belum ada; VPS baru sering diblokir port 25/IP-nya masuk spam; subdomain tidak mengganggu email utama | **ntfy** (dibatalkan: harus dipasang di tiap HP atasan, tanpa arsip/CC HRD, privasi di server publik) |
| Aturan bisnis (status terlambat, min. 9 jam, approval otomatis) **di database** | Tidak bisa diakali dari konsol browser; jam server WIB, bukan jam HP | Tetap di browser (`graph.js`) |
| `superuser` = **tabel terpisah** tanpa akses API | Kalau kolom di `karyawan`, atasan bisa menaikkan anak buahnya jadi superuser | Daftar di `config.js` |
| Email diantre di tabel **`email_outbox`** | Tidak ada email hilang selama SMTP belum siap; pengirim bisa diganti (Resend/SMTP) | Kirim langsung dari browser |
| `permohonan.tanggal` = **array date** | Satu pengajuan bisa banyak tanggal; satu tabel cukup | Tabel anak per tanggal |
| `main` **dibiarkan** (masih SharePoint) sampai hari peralihan | Produksi tetap jalan; ada jalan mundur selama M365 hidup | Ganti `main` langsung |

## 3. Keadaan sekarang

### Git (repo `mis605/wfa`, host produksi: **GitHub Pages dari branch `main`**; tidak ada Cloudflare)
- `main` = versi SharePoint (produksi, **jangan disentuh sampai hari peralihan**).
- `backup/main-sharepoint` + tag `sharepoint-final` = cadangan `main` sebelum migrasi (sudah di GitHub).
- `feat/supabase` = semua pekerjaan migrasi, sudah di-push. Commit terakhir: `ce2f7de`.
- Folder `WFA\2.1`, `WFA\github`, `WFA\GAS` = salinan/prototipe lama, **bukan** repo kerja. Putuskan: arsipkan atau hapus.

### Supabase (proyek `wfa`, ref `vableyqpgdotigsjtxbl`, region ap-south-1, paket Free)
Tabel (schema `public`, semua RLS aktif):
- `karyawan` (30 dari CSV + data uji), `absensi`, `permohonan`, `superuser`, `email_outbox`, `login_log`.
- View `permohonan_harian` (jadwal WFA/Visit disetujui per tanggal; label "UNRESTRICTED" di Dashboard **normal**, bukan celah).
- Fungsi: `absen_masuk`, `absen_keluar`, `ajukan_permohonan`, `proses_permohonan`, `tandai_notified`, `nrk_berikutnya`, `catat_login`, `catat_login_gagal`, plus helper (`bisa_lihat`, `is_superuser`, dst).
- Hak akses: staf lihat diri + rekan satu atasan; atasan lihat anak buah; superuser lihat semua; tulis absen/pengajuan **hanya lewat fungsi**.
- Migration di `supabase/migrations/` (5 file, semua sudah diterapkan ke Supabase).
- Data hasil impor CSV SharePoint (30 karyawan, 71 absen, 87 pengajuan, 3 superuser). **Sudah ada data uji tambahan** (absen hari uji, 1 karyawan baru, beberapa nonaktif) — akan ditimpa saat impor ulang hari peralihan.

### Aplikasi (`js/`)
- `auth.js` Supabase Auth: login email+password, **Ingat saya** (localStorage vs sessionStorage), **ganti password sendiri** (verifikasi password lama), catat login berhasil & gagal.
- `data.js` pengganti `graph.js` (nama fungsi sama, jadi `app.js` hampir tak berubah).
- `supabase.min.js` = library `@supabase/supabase-js` 2.120.0, disimpan lokal.
- `config.js` hanya berisi URL + kunci **publishable** (publik, aman). **Jangan pernah** taruh kunci `secret`/`service_role` di sini.
- MSAL dan `graph.js` sudah dihapus. Email ke atasan **belum dikirim** (hanya masuk `email_outbox`).

### Tes
- `supabase/tests/db.test.mjs` — 8 tes (aturan waktu, visibilitas, hak akses, absen, pengajuan, NRK, login_log) di Postgres WASM (pglite), tanpa Docker. Jalankan: `cd supabase/tests && npm install && npm test`.
- **Belum ada tes otomatis untuk tampilan browser.** Yang sudah dicoba manual oleh pemilik: login, kalender, absen masuk, WFA, tambah/nonaktif anggota, ganti password.

### Akun uji
- `anom@gos.co.id` (superuser). Password sudah diganti pemilik sendiri.

## 4. Cara menjalankan
| Perlu | Perintah (di `D:\WebApp\JS\WFA\main`) |
|---|---|
| Uji aplikasi lokal | `npx serve -l 5500 .` lalu buka http://localhost:5500 (muat ulang paksa Ctrl+Shift+R). **Server lokal mungkin masih hidup** di port 5500; matikan lewat Task Manager (proses node) bila perlu. |
| Tes database | `cd supabase/tests && npm test` |
| Lihat migration yang akan diterapkan | `npx supabase db push --remote --dry-run` |
| Terapkan migration ke Supabase | `npx supabase db push --remote --yes` |
| Query read-only ke Supabase | `npx supabase db query --remote --read-only "select ..."` |
| Impor CSV (sekali) | `node supabase/scripts/impor-csv.mjs <folder-csv> <file.sql>` lalu `npx supabase db query --remote --yes -f <file.sql>` (menolak jalan kalau `karyawan` sudah berisi — kosongkan tabel dulu saat impor ulang) |

Catatan: login CLI Supabase dilakukan di terminal biasa (`npx supabase login`); CLI ini memakai login sementara, **tidak butuh database password**. File SQL hasil generate berisi data pribadi: simpan di luar git dan hapus setelah dipakai (salinan sementara ada di folder temp sesi, hapus bila masih ada).

## 5. Yang belum dikerjakan (urut prioritas)
**Wajib sebelum peralihan:**
1. Skrip **buat akun massal** (29 karyawan sisanya) + **reset password** untuk MIS (password acak; kunci `service_role` hanya dipakai lokal, tidak masuk git).
2. **Pengaman pendaftaran**: hanya email yang ada di `karyawan` boleh punya akun (Auth hook `before user created`; harus diverifikasi di Dashboard).
3. **Backup berkala** (`npx supabase db dump --remote`). Paket Free tidak punya backup otomatis dan proyek **dijeda bila 7 hari tanpa aktivitas**.
4. **Perbarui `README.md`** (masih menjelaskan M365/SharePoint).
5. **Email ke atasan via Resend**: minta IT menambah record DNS subdomain Resend, lalu buat pengirim yang mengosongkan `email_outbox` (Edge Function; kunci API di secrets). Link "Tolak" di email mengarah ke `?action=reject&id=<uuid>`.
6. **Batas sesi** (usulan: 30 hari tidak aktif bila "Ingat saya", sampai browser ditutup bila tidak) — menunggu angka dari pemilik.

**Setelah stabil:** rekap bulanan unduh CSV/Excel untuk HRD; koreksi absen lupa; ringkasan harian untuk atasan; menu admin (superuser & riwayat login); pecah `app.js` (>1300 baris); tes otomatis di GitHub Actions; riwayat perubahan data karyawan. Aturan "WFA/Visit wajib disetujui sebelum absen" belum dipaksa di server (kode lama juga tidak).

## 6. Checklist hari peralihan (usulan: 3–5 hari **sebelum** M365 mati; setelahnya tidak ada jalan mundur)
1. Umumkan jam peralihan; minta karyawan tidak absen ±30 menit.
2. Ekspor ulang 3 SharePoint List ke CSV (data terbaru) dan **simpan salinannya di tempat aman**.
3. Kosongkan tabel di Supabase (data uji ikut hilang), impor ulang dengan skrip.
4. Buat akun login semua karyawan, bagikan password awal lewat saluran aman (wajib ganti lewat menu **Ganti Password**).
5. Merge `feat/supabase` → `main` (GitHub Pages memakai alamat yang sama; karyawan tidak perlu memasang ulang PWA).
6. Uji cepat: login, absen, ajukan WFA, kalender atasan.
7. Setelah itu: jadwalkan backup, pasang Resend, putuskan tujuan MX email `@gos.co.id` (email ke alamat lama akan bounce bila MX belum menunjuk mailbox aktif).

## 7. Hal yang perlu dipahami
- Karyawan baru butuh **dua hal**: baris di `karyawan` **dan** akun login di Supabase Auth.
- Password disimpan sebagai **hash bcrypt** di `auth.users.encrypted_password`; tidak bisa dibaca siapa pun. "Lupa password" = MIS membuat password baru (belum ada email pemulihan).
- Riwayat login: Supabase Dashboard → Table Editor → `login_log` (waktu WIB; gagal hanya tercatat untuk email karyawan dan dari aplikasi).
- Izin akses dan aturan bisnis dijaga **di database**; jangan memindahkannya kembali ke browser.
- Perubahan **struktur** database selalu lewat file migration baru di `supabase/migrations/` (jangan edit lewat Dashboard); edit **data** lewat Dashboard boleh.
- Tambahkan satu **Owner cadangan** di organisasi Supabase (saat ini hanya akun GitHub `mis605`).

---

## Pembaruan 15 Des 2026 — Admin MIS, audit, pengerasan

**Sudah ada:** halaman Admin MIS (cek atasan, tambah/ubah/nonaktifkan, buat akun & reset password via Edge Function `admin-akun`, riwayat perubahan & login), tabel `riwayat_perubahan` (trigger), wajib ganti password untuk akun baru/reset, keluar otomatis 30 hari tidak aktif (di webapp), skrip `supabase/scripts/akun.mjs` (sinkron/reset massal) dan `backup.mjs` (backup tanpa Docker), folder lama diarsipkan di `D:\WebApp\JS\WFA\_arsip\`.

**Audit (ponytail, UX/aksesibilitas, keamanan) → perbaikan:**
- Migration `20261218000001_pengerasan_keamanan.sql`: hanya atasan sungguhan/superuser yang boleh menambah karyawan; NRK & email hanya diubah superuser; email akun Auth tak boleh berubah; sesi dicabut saat reset password; batas panjang/jumlah input; batas global log login gagal.
- Keputusan ditolak/ditunda: CSP (butuh memindahkan skrip inline), `wajib_ganti` di `app_metadata` (hanya UX, bukan kontrol keamanan; password awal dianggap tidak rahasia), atasan lama tetap melihat permohonan lama setelah pindah (snapshot, dicatat sebagai batas yang diketahui).
- Aksesibilitas: avatar jadi tombol, modal dengan fokus terkunci + Escape, ARIA tab, kontras teks, target sentuh 44px.

**WAJIB sebelum hari peralihan (setting Dashboard, tak bisa lewat kode):** Authentication → Sign In / Providers → matikan "Allow new users to sign up". Terakhir dicek: masih terbuka (`disable_signup: false`). Tanpa ini siapa pun bisa mendaftar dengan email karyawan/superuser. Pastikan juga "Confirm email" tetap aktif.
