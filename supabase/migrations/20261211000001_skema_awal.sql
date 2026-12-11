-- Skema awal AttendHQ (pengganti 3 SharePoint List: Karyawan, Absensi, Permohonan WFA).
-- Prinsip: semua tabel tertutup (RLS) dan tidak ada akses tulis langsung kecuali karyawan (lihat policy).
-- Absen & permohonan hanya lewat fungsi di migration berikutnya, supaya aturan bisnis dijaga server.

-- ---------- Tabel ----------

create table public.karyawan (
  id            uuid primary key default gen_random_uuid(),
  nrk           text not null unique,
  nama          text not null,
  email         text not null unique check (email = lower(btrim(email))),
  departemen    text not null default '',
  jabatan       text not null default '',
  aktif         boolean not null default true,
  email_atasan  text not null default '' check (email_atasan = lower(btrim(email_atasan))),
  created_at    timestamptz not null default now()
);

-- Superuser (lihat semua karyawan). Sengaja tabel terpisah tanpa akses API:
-- kalau jadi kolom di karyawan, atasan bisa menaikkan anak buahnya jadi superuser.
create table public.superuser (
  email text primary key check (email = lower(btrim(email)))
);

create table public.absensi (
  id          uuid primary key default gen_random_uuid(),
  nrk         text not null references public.karyawan(nrk) on update cascade,
  tanggal     date not null,
  jam_masuk   time not null,
  jam_keluar  time,
  status      text not null check (status in ('Tepat Waktu', 'Terlambat Ringan', 'Terlambat')),
  tipe        text not null default 'WFO' check (tipe in ('WFO', 'WFA', 'Visit')),
  keterangan  text not null default '',
  unique (nrk, tanggal)
);
create index on public.absensi (tanggal);

create table public.permohonan (
  id             uuid primary key default gen_random_uuid(),
  nrk            text not null references public.karyawan(nrk) on update cascade,
  tipe           text not null default 'WFA' check (tipe in ('WFA', 'Visit')),
  tanggal        date[] not null check (cardinality(tanggal) > 0),
  status         text not null default 'Approved' check (status in ('Pending', 'Approved', 'Rejected')),
  email_atasan   text not null default '',   -- snapshot saat diajukan
  catatan_user   text not null default '',
  catatan_atasan text not null default '',
  notified_user  boolean not null default false,
  created_at     timestamptz not null default now()
);
create index on public.permohonan (nrk);

-- Antrean email. Dikirim oleh Edge Function begitu SMTP siap; selama belum, baris menumpuk 'pending'.
create table public.email_outbox (
  id            bigint generated always as identity primary key,
  jenis         text not null check (jenis in ('permohonan_baru', 'permohonan_diproses')),
  permohonan_id uuid not null references public.permohonan(id) on delete cascade,
  status        text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts      int not null default 0,
  error         text,
  created_at    timestamptz not null default now(),
  sent_at       timestamptz
);

alter table public.karyawan     enable row level security;
alter table public.superuser    enable row level security;
alter table public.absensi      enable row level security;
alter table public.permohonan   enable row level security;
alter table public.email_outbox enable row level security;

-- ---------- Helper identitas & visibilitas ----------
-- security definer: dibaca sebagai pemilik supaya tidak memicu RLS berulang (rekursi) pada karyawan.

create function public.jwt_email() returns text
language sql stable as $$
  select lower(btrim(coalesce(auth.jwt() ->> 'email', '')))
$$;

create function public.me_aktif() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.karyawan where email = public.jwt_email() and aktif)
$$;

create function public.is_superuser() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.me_aktif() and exists (select 1 from public.superuser where email = public.jwt_email())
$$;

-- Boleh melihat data karyawan p_nrk? Diri sendiri, anak buah langsung, rekan satu atasan, atau superuser.
create function public.bisa_lihat(p_nrk text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.me_aktif() and (
    public.is_superuser() or exists (
      select 1 from public.karyawan k
      where k.nrk = p_nrk and (
        k.email = public.jwt_email()
        or k.email_atasan = public.jwt_email()
        or (k.email_atasan <> '' and k.email_atasan =
              (select m.email_atasan from public.karyawan m where m.email = public.jwt_email()))
      )
    )
  )
$$;

-- Atasan boleh mengelola karyawan yang email_atasan-nya adalah dirinya; superuser boleh semua.
create function public.bisa_kelola(p_email_atasan text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.me_aktif() and (public.is_superuser() or p_email_atasan = public.jwt_email())
$$;

-- ---------- Policy ----------

create policy karyawan_select on public.karyawan for select to authenticated
  using (public.bisa_lihat(nrk));
create policy karyawan_insert on public.karyawan for insert to authenticated
  with check (public.bisa_kelola(email_atasan));
create policy karyawan_update on public.karyawan for update to authenticated
  using (public.bisa_kelola(email_atasan)) with check (public.bisa_kelola(email_atasan));

create policy absensi_select on public.absensi for select to authenticated
  using (public.bisa_lihat(nrk));

-- Isi permohonan (termasuk catatan) hanya untuk pemohon, atasan yang dituju, dan superuser.
-- Rekan satu atasan cukup melihat tanggalnya lewat view permohonan_harian.
create policy permohonan_select on public.permohonan for select to authenticated
  using (public.me_aktif() and (
    public.is_superuser()
    or email_atasan = public.jwt_email()
    or nrk = (select k.nrk from public.karyawan k where k.email = public.jwt_email())
  ));

-- superuser & email_outbox: tanpa policy = tertutup untuk API (service_role / Edge Function tetap bisa).

-- ---------- Hak akses API ----------
-- Pengaturan proyek "Grant API access to new tables automatically" dimatikan, jadi semua hak ditulis di sini.

revoke all on all tables in schema public from anon, authenticated;
grant select, insert, update on public.karyawan to authenticated;
grant select on public.absensi, public.permohonan to authenticated;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.jwt_email(), public.me_aktif(), public.is_superuser(),
  public.bisa_lihat(text), public.bisa_kelola(text) to authenticated;
