-- Riwayat login permanen (log bawaan Supabase hanya tersimpan singkat di Dashboard).
-- Diisi aplikasi setiap login berhasil. Tanpa policy & tanpa grant = tertutup untuk API;
-- dibaca lewat Dashboard (Table Editor -> view riwayat_login) oleh MIS.
create table public.login_log (
  id        bigint generated always as identity primary key,
  email     text not null,
  waktu     timestamptz not null default now(),
  perangkat text not null default ''
);
create index on public.login_log (waktu desc);
alter table public.login_log enable row level security;

create function public.catat_login(p_perangkat text default '') returns void
language sql security definer set search_path = '' as $$
  insert into public.login_log (email, perangkat)
  select public.jwt_email(), left(coalesce(p_perangkat, ''), 200)
  where public.jwt_email() <> ''
$$;
revoke execute on function public.catat_login(text) from public, anon;
grant execute on function public.catat_login(text) to authenticated;

create view public.riwayat_login with (security_invoker = false) as
  select to_char(l.waktu at time zone 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') as waktu_wib,
         l.email, k.nama, l.perangkat
    from public.login_log l left join public.karyawan k on k.email = l.email
   order by l.waktu desc;
revoke all on public.riwayat_login from anon, authenticated;
