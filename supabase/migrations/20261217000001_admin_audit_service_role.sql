-- 1) Hak service_role (dipakai skrip akun & Edge Function; melewati RLS). Perlu eksplisit karena
--    pengaturan "auto grant API access" dimatikan. default privileges: berlaku untuk objek baru.
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;

-- 2) Riwayat perubahan data (siapa mengubah apa, kapan). Hanya superuser yang bisa membaca.
create table public.riwayat_perubahan (
  id      bigint generated always as identity primary key,
  waktu   timestamp not null default (now() at time zone 'Asia/Jakarta'),
  oleh    text not null,
  tabel   text not null,
  aksi    text not null check (aksi in ('tambah', 'ubah', 'hapus', 'akun')),
  kunci   text not null,
  detail  jsonb not null
);
create index on public.riwayat_perubahan (waktu desc);
alter table public.riwayat_perubahan enable row level security;
create policy riwayat_perubahan_select on public.riwayat_perubahan for select to authenticated
  using (public.is_superuser());
grant select on public.riwayat_perubahan to authenticated;

-- Pelaku diambil dari JWT; perubahan lewat Dashboard/SQL tercatat 'dashboard/sistem'.
-- ubah: detail = {kolom: {dari, ke}} hanya kolom yang berubah; tambah/hapus: detail = seluruh baris.
create function public.catat_perubahan() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  baris jsonb := case tg_op when 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  d     jsonb;
begin
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(n.key, jsonb_build_object('dari', o.value, 'ke', n.value)) into d
      from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o on o.key = n.key
     where n.value is distinct from o.value;
    if d is null then return new; end if;
  else
    d := baris;
  end if;
  insert into public.riwayat_perubahan (oleh, tabel, aksi, kunci, detail)
  values (coalesce(nullif(public.jwt_email(), ''), 'dashboard/sistem'), tg_table_name,
          case tg_op when 'INSERT' then 'tambah' when 'UPDATE' then 'ubah' else 'hapus' end,
          coalesce(baris ->> 'nrk', baris ->> 'email'), d);
  return case tg_op when 'DELETE' then old else new end;
end $$;

create trigger audit_karyawan after insert or update or delete on public.karyawan
  for each row execute function public.catat_perubahan();
create trigger audit_superuser after insert or delete on public.superuser
  for each row execute function public.catat_perubahan();
-- permohonan: hanya perubahan status/catatan atasan (tandai_notified tidak ikut, agar tidak berisik)
create trigger audit_permohonan after update of status, catatan_atasan on public.permohonan
  for each row execute function public.catat_perubahan();

-- 3) Superuser boleh membaca riwayat login
create policy login_log_select on public.login_log for select to authenticated
  using (public.is_superuser());
grant select on public.login_log to authenticated;

-- 4) Daftar akun login (auth.users tak terjangkau API) untuk halaman admin
create function public.admin_daftar_akun() returns table (email text, login_terakhir timestamp)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_superuser() then raise exception 'Hanya superuser.'; end if;
  return query select u.email::text, (u.last_sign_in_at at time zone 'Asia/Jakarta')::timestamp
                 from auth.users u;
end $$;
revoke execute on function public.catat_perubahan(), public.admin_daftar_akun() from public, anon;
grant execute on function public.admin_daftar_akun() to authenticated;
