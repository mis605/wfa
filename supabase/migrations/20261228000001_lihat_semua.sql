-- Sakelar "lihat semua" per superuser. Yang diatur HANYA visibilitas absen, jadwal & pengajuan orang lain;
-- hak admin (Admin MIS, daftar karyawan, reset password, menyetujui pengajuan) tidak terpengaruh.
alter table public.superuser add column lihat_semua boolean not null default true;
-- MIS selalu melihat semua: dijaga database, berlaku juga untuk edit lewat Dashboard.
alter table public.superuser add constraint mis_selalu_lihat_semua check (email <> 'mis@gos.co.id' or lihat_semua);

create function public.lihat_semua() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.me_aktif() and exists (select 1 from public.superuser where email = public.jwt_email() and lihat_semua)
$$;

create or replace function public.bisa_lihat(p_nrk text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.me_aktif() and (
    public.lihat_semua() or exists (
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

-- Daftar karyawan tetap utuh untuk superuser (dipakai Admin MIS).
alter policy karyawan_select on public.karyawan using (public.is_superuser() or public.bisa_lihat(nrk));

alter policy permohonan_select on public.permohonan using (public.me_aktif() and (
  public.lihat_semua()
  or email_atasan = public.jwt_email()
  or nrk = (select k.nrk from public.karyawan k where k.email = public.jwt_email())
));

create function public.superuser_daftar() returns table (email text, nama text, lihat_semua boolean)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_superuser() then raise exception 'Hanya superuser.'; end if;
  return query
    select s.email::text, coalesce(k.nama, '')::text, s.lihat_semua
      from public.superuser s left join public.karyawan k on k.email = s.email
     order by s.email;
end $$;

create function public.atur_lihat_semua(p_email text, p_nyala boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_superuser() then raise exception 'Hanya superuser.'; end if;
  if lower(btrim(p_email)) = 'mis@gos.co.id' then raise exception 'Akses MIS terkunci: selalu melihat semua.'; end if;
  update public.superuser s set lihat_semua = p_nyala where s.email = lower(btrim(p_email));
  if not found then raise exception 'Superuser tidak ditemukan.'; end if;
end $$;

revoke execute on function public.lihat_semua(), public.superuser_daftar(), public.atur_lihat_semua(text, boolean) from public, anon;
grant execute on function public.lihat_semua(), public.superuser_daftar(), public.atur_lihat_semua(text, boolean) to authenticated;

-- Perubahan sakelar ikut tercatat di riwayat.
drop trigger audit_superuser on public.superuser;
create trigger audit_superuser after insert or update or delete on public.superuser
  for each row execute function public.catat_perubahan();
