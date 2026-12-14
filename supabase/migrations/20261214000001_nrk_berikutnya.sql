-- NRK berikutnya untuk form "Tambah anggota". Harus melihat SEMUA karyawan (bukan hanya yang terlihat
-- oleh atasan), kalau tidak NRK bisa bentrok dengan karyawan tim lain.
create function public.nrk_berikutnya() returns text
language sql stable security definer set search_path = '' as $$
  select case when public.me_aktif()
    then (coalesce(max(nrk::bigint), 0) + 1)::text end
  from public.karyawan where nrk ~ '^[0-9]{1,15}$'
$$;

revoke execute on function public.nrk_berikutnya() from public, anon;
grant execute on function public.nrk_berikutnya() to authenticated;
