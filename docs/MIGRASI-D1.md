# Supabase -> Cloudflare D1

Satu Worker (`worker/`) menyajikan tampilan dan API, data di D1 `wfa-db`.

## Perintah
    npm test
    npx wrangler d1 execute wfa-db --remote --file=d1/schema.sql
    npm run deploy

## Email (SMTP mis@)
Isi sendiri, jangan masuk git: `npx wrangler secret put SMTP_HOST` (juga `SMTP_PORT` 465/587, `SMTP_USER`, `SMTP_PASS`).
Lokal: file `.dev.vars` (sudah di `.gitignore`). Opsional uji: `EMAIL_UJI_KE`.
Selama belum diisi, pemberitahuan mengantre (kedaluwarsa setelah 3 hari).

## Backup
    npm run backup     # ekspor D1 ke ../backup (berisi data pribadi & hash password)
D1 juga punya Time Travel untuk memulihkan ke titik beberapa hari ke belakang.

## Cutover (di luar jam absen)
1. `npx supabase login`, lalu `node supabase/scripts/backup.mjs <folder-di-luar-repo>`.
2. `node scripts/impor-d1.mjs <backup.sql> <user-tac.json> > <luar-repo>/d1-data.sql`, lalu `wrangler d1 execute --file`.
   Perubahan yang sudah dibuat di D1 (atasan, status) akan tertimpa: atur di Admin MIS setelah impor terakhir.
3. Admin MIS: aktifkan karyawan, atur atasan, reset password massal, bagikan.
4. Karyawan membuka alamat baru dan memasang ulang PWA.
5. Matikan GitHub Pages / arahkan ke alamat baru; Supabase dibiarkan 1-2 minggu sebagai cadangan.
