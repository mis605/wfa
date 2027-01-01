-- Skema D1 (padanan supabase/migrations). Aturan bisnis & hak akses ada di worker/index.js.
-- Waktu disimpan sebagai teks jam dinding WIB.
CREATE TABLE IF NOT EXISTS karyawan (
  id TEXT PRIMARY KEY,
  nrk TEXT NOT NULL UNIQUE,
  nama TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE CHECK (email = lower(trim(email))),
  departemen TEXT NOT NULL DEFAULT '',
  jabatan TEXT NOT NULL DEFAULT '',
  aktif INTEGER NOT NULL DEFAULT 1,
  email_atasan TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours'))
);
CREATE TABLE IF NOT EXISTS superuser (
  email TEXT PRIMARY KEY,
  lihat_semua INTEGER NOT NULL DEFAULT 1,
  CHECK (email <> 'mis@gos.co.id' OR lihat_semua = 1)
);
CREATE TABLE IF NOT EXISTS absensi (
  id TEXT PRIMARY KEY,
  nrk TEXT NOT NULL REFERENCES karyawan(nrk) ON UPDATE CASCADE,
  tanggal TEXT NOT NULL,
  jam_masuk TEXT NOT NULL,
  jam_keluar TEXT,
  status TEXT NOT NULL CHECK (status IN ('Tepat Waktu', 'Terlambat Ringan', 'Terlambat')),
  tipe TEXT NOT NULL DEFAULT 'WFO' CHECK (tipe IN ('WFO', 'WFA', 'Visit')),
  keterangan TEXT NOT NULL DEFAULT '',
  UNIQUE (nrk, tanggal)
);
CREATE INDEX IF NOT EXISTS absensi_tanggal ON absensi (tanggal);
CREATE TABLE IF NOT EXISTS permohonan (
  id TEXT PRIMARY KEY,
  nrk TEXT NOT NULL REFERENCES karyawan(nrk) ON UPDATE CASCADE,
  tipe TEXT NOT NULL DEFAULT 'WFA' CHECK (tipe IN ('WFA', 'Visit')),
  tanggal TEXT NOT NULL, -- array JSON 'YYYY-MM-DD'
  status TEXT NOT NULL DEFAULT 'Approved' CHECK (status IN ('Pending', 'Approved', 'Rejected')),
  email_atasan TEXT NOT NULL DEFAULT '',
  catatan_user TEXT NOT NULL DEFAULT '',
  catatan_atasan TEXT NOT NULL DEFAULT '',
  notified_user INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours'))
);
CREATE INDEX IF NOT EXISTS permohonan_nrk ON permohonan (nrk);
CREATE TABLE IF NOT EXISTS email_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  jenis TEXT NOT NULL CHECK (jenis IN ('permohonan_baru', 'permohonan_diproses')),
  permohonan_id TEXT NOT NULL REFERENCES permohonan(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours')),
  sent_at TEXT
);
CREATE TABLE IF NOT EXISTS login_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  waktu TEXT NOT NULL DEFAULT (datetime('now', '+7 hours')),
  email TEXT NOT NULL,
  nama TEXT NOT NULL DEFAULT '',
  berhasil INTEGER NOT NULL,
  perangkat TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS riwayat_perubahan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  waktu TEXT NOT NULL DEFAULT (datetime('now', '+7 hours')),
  oleh TEXT NOT NULL,
  tabel TEXT NOT NULL,
  aksi TEXT NOT NULL,
  kunci TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS akun (
  email TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  wajib_ganti INTEGER NOT NULL DEFAULT 1,
  login_terakhir TEXT
);
CREATE TABLE IF NOT EXISTS batas (
  kunci TEXT NOT NULL, -- pembatas percobaan: login / lupa password
  waktu INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS batas_kunci ON batas (kunci, waktu);
CREATE TABLE IF NOT EXISTS reset (
  token TEXT PRIMARY KEY, -- SHA-256 dari token di tautan email; sekali pakai
  email TEXT NOT NULL,
  dibuat INTEGER NOT NULL,
  kedaluwarsa INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sesi (
  token TEXT PRIMARY KEY, -- SHA-256 dari token cookie
  email TEXT NOT NULL,
  kedaluwarsa INTEGER NOT NULL
);
