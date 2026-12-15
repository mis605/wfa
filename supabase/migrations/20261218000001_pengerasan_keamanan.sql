-- Pengerasan hasil audit keamanan.

-- 1) Hanya ATASAN sungguhan (punya anak buah) atau superuser yang boleh menambah/mengubah karyawan.
--    Sebelumnya staf mana pun bisa menambah baris dengan email_atasan = dirinya.
create function public.adalah_atasan() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.me_aktif() and (
    public.is_superuser()
    or exists (select 1 from public.karyawan where email_atasan = public.jwt_email())
  )
$$;

create or replace function public.bisa_kelola(p_email_atasan text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.me_aktif() and (
    public.is_superuser() or (p_email_atasan = public.jwt_email() and public.adalah_atasan())
  )
$$;

-- NRK & email adalah identitas (kunci ke absensi/akun): hanya superuser, atau koneksi tanpa JWT (Dashboard/skrip).
create function public.jaga_ubah_karyawan() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.nrk is distinct from old.nrk or new.email is distinct from old.email)
     and public.jwt_email() <> '' and not public.is_superuser() then
    raise exception 'Hanya admin (superuser) yang boleh mengubah NRK atau email.';
  end if;
  return new;
end $$;
create trigger jaga_ubah_karyawan before update on public.karyawan
  for each row execute function public.jaga_ubah_karyawan();

-- NRK maksimum seluruh perusahaan hanya relevan bagi yang boleh menambah karyawan.
create or replace function public.nrk_berikutnya() returns text
language sql stable security definer set search_path = '' as $$
  select case when public.adalah_atasan() then (coalesce(max(nrk::bigint), 0) + 1)::text end
  from public.karyawan where nrk ~ '^[0-9]{1,15}$'
$$;

-- 2) Identitas di seluruh RLS = email di token. Jangan biarkan email akun Auth berubah
--    (defense in depth; ganti email baru berlaku setelah konfirmasi, tetapi pengaturan itu bisa berubah).
create function public.blok_ganti_email() returns trigger
language plpgsql as $$
begin
  raise exception 'Email akun tidak boleh diubah. Buat akun baru lewat Admin MIS.';
end $$;
create trigger blok_ganti_email before update of email on auth.users
  for each row when (old.email is distinct from new.email) execute function public.blok_ganti_email();

-- 3) Cabut semua sesi satu pengguna (dipanggil Edge Function/skrip setelah reset password).
create function public.cabut_sesi(p_email text) returns void
language sql security definer set search_path = '' as $$
  delete from auth.sessions where user_id in (select id from auth.users where email = lower(btrim(p_email)))
$$;
revoke execute on function public.cabut_sesi(text) from public, anon, authenticated;
grant execute on function public.cabut_sesi(text) to service_role;

-- 4) Batas wajar input (cegah catatan/array raksasa yang ikut tertarik ke kalender semua rekan).
alter table public.permohonan add constraint permohonan_tanggal_wajar
  check (cardinality(tanggal) <= 31 and array_position(tanggal, null::date) is null);
alter table public.permohonan add constraint permohonan_catatan_pendek
  check (length(catatan_user) <= 500 and length(catatan_atasan) <= 500);
alter table public.absensi add constraint absensi_keterangan_pendek check (length(keterangan) <= 300);

create or replace function public.ajukan_permohonan(p_tipe text, p_tanggal date[], p_catatan text default '')
returns public.permohonan
language plpgsql security definer set search_path = '' as $$
declare
  k public.karyawan;
  r public.permohonan;
begin
  select * into k from public.karyawan where email = public.jwt_email() and aktif;
  if not found then raise exception 'Akun Anda tidak terdaftar sebagai karyawan aktif.'; end if;
  if p_tipe not in ('WFA', 'Visit') then raise exception 'Tipe pengajuan tidak valid.'; end if;
  if coalesce(cardinality(p_tanggal), 0) = 0 then raise exception 'Pilih minimal satu tanggal.'; end if;
  if cardinality(p_tanggal) > 31 then raise exception 'Maksimal 31 tanggal per pengajuan.'; end if;
  if array_position(p_tanggal, null::date) is not null then raise exception 'Tanggal tidak valid.'; end if;
  if length(coalesce(p_catatan, '')) > 500 then raise exception 'Catatan maksimal 500 karakter.'; end if;
  if k.email_atasan = '' then raise exception 'Atasan Anda belum diatur. Hubungi HRD.'; end if;

  insert into public.permohonan (nrk, tipe, tanggal, status, email_atasan, catatan_user)
  values (k.nrk, p_tipe, p_tanggal, 'Approved', k.email_atasan, coalesce(p_catatan, ''))
  returning * into r;

  insert into public.email_outbox (jenis, permohonan_id) values ('permohonan_baru', r.id);
  return r;
end $$;

-- 5) Log login: batas global agar tabel tidak bisa dibanjiri / dipalsukan dari luar.
create or replace function public.catat_login(p_perangkat text default '') returns void
language sql security definer set search_path = '' as $$
  insert into public.login_log (email, nama, berhasil, perangkat)
  select public.jwt_email(),
         coalesce((select k.nama from public.karyawan k where k.email = public.jwt_email()), ''),
         true, left(coalesce(p_perangkat, ''), 200)
  where public.jwt_email() <> ''
    and not exists (select 1 from public.login_log l where l.email = public.jwt_email() and l.berhasil
                     and l.waktu > now() at time zone 'Asia/Jakarta' - interval '10 seconds')
$$;

create or replace function public.catat_login_gagal(p_email text, p_perangkat text default '') returns void
language sql security definer set search_path = '' as $$
  insert into public.login_log (email, nama, berhasil, perangkat)
  select k.email, k.nama, false, left(coalesce(p_perangkat, ''), 200)
    from public.karyawan k
   where k.email = lower(btrim(p_email))
     and not exists (select 1 from public.login_log l
                      where l.email = k.email and not l.berhasil
                        and l.waktu > now() at time zone 'Asia/Jakarta' - interval '10 seconds')
     and (select count(*) from public.login_log l
           where not l.berhasil and l.waktu > now() at time zone 'Asia/Jakarta' - interval '1 minute') < 60
$$;

revoke execute on function public.adalah_atasan(), public.jaga_ubah_karyawan() from public, anon;
grant execute on function public.adalah_atasan() to authenticated;
