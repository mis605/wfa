-- Satu tempat untuk riwayat login: tabel login_log (view riwayat_login dihapus, duplikat).
-- Kolom waktu disimpan sebagai jam dinding WIB agar terbaca langsung di Dashboard.
-- Berisi login berhasil DAN gagal. Login gagal dicatat dari aplikasi (best-effort; paket Free tidak
-- punya hook server). Hanya email yang terdaftar di karyawan yang dicatat, supaya tabel tidak bisa
-- dibanjiri email sampah dari luar; satu email maksimal 1 catatan gagal per 10 detik.
drop view public.riwayat_login;
drop function public.catat_login(text);
drop table public.login_log;  -- isinya hanya baris uji

create table public.login_log (
  id        bigint generated always as identity primary key,
  waktu     timestamp not null default (now() at time zone 'Asia/Jakarta'),
  email     text not null,
  nama      text not null default '',
  berhasil  boolean not null,
  perangkat text not null default ''
);
create index on public.login_log (waktu desc);
alter table public.login_log enable row level security;  -- tanpa policy/grant: tertutup untuk API

create function public.catat_login(p_perangkat text default '') returns void
language sql security definer set search_path = '' as $$
  insert into public.login_log (email, nama, berhasil, perangkat)
  select public.jwt_email(),
         coalesce((select k.nama from public.karyawan k where k.email = public.jwt_email()), ''),
         true, left(coalesce(p_perangkat, ''), 200)
  where public.jwt_email() <> ''
$$;

create function public.catat_login_gagal(p_email text, p_perangkat text default '') returns void
language sql security definer set search_path = '' as $$
  insert into public.login_log (email, nama, berhasil, perangkat)
  select k.email, k.nama, false, left(coalesce(p_perangkat, ''), 200)
    from public.karyawan k
   where k.email = lower(btrim(p_email))
     and not exists (select 1 from public.login_log l
                      where l.email = k.email and not l.berhasil
                        and l.waktu > now() at time zone 'Asia/Jakarta' - interval '10 seconds')
$$;

revoke execute on function public.catat_login(text), public.catat_login_gagal(text, text) from public, anon;
grant execute on function public.catat_login(text) to authenticated;
grant execute on function public.catat_login_gagal(text, text) to anon, authenticated;
