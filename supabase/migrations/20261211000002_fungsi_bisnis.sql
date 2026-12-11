-- Aturan bisnis dipindah dari browser (graph.js) ke database, supaya tidak bisa dilewati dari konsol browser.
-- Konstanta (dulu di config.js): acuan tepat waktu 08:00, toleransi 15 menit, minimal kerja 9 jam.
-- Mengubahnya = migration baru (tercatat di git), bukan edit file di browser.
-- Waktu selalu WIB (Asia/Jakarta) dari jam server, bukan jam HP pengguna.

-- Fungsi murni (tanpa baca jam server) supaya aturan waktunya bisa dites.
create function public.hitung_status(p_jam time) returns text
language sql immutable as $$
  select case when p_jam <= time '08:00' then 'Tepat Waktu'
              when p_jam <= time '08:15' then 'Terlambat Ringan'
              else 'Terlambat' end
$$;

-- Sisa menit sebelum boleh absen keluar (<= 0 artinya sudah boleh).
create function public.sisa_menit_kerja(p_masuk time, p_sekarang time) returns int
language sql immutable as $$
  select ceil(extract(epoch from (interval '9 hours' - (p_sekarang - p_masuk))) / 60)::int
$$;

create function public.absen_masuk(p_tipe text, p_keterangan text default '')
returns public.absensi
language plpgsql security definer set search_path = '' as $$
declare
  k   public.karyawan;
  wib timestamp := now() at time zone 'Asia/Jakarta';
  jam time := date_trunc('second', now() at time zone 'Asia/Jakarta')::time;
  st  text;
  r   public.absensi;
begin
  select * into k from public.karyawan where email = public.jwt_email() and aktif;
  if not found then raise exception 'Akun Anda tidak terdaftar sebagai karyawan aktif.'; end if;
  if p_tipe not in ('WFO', 'WFA', 'Visit') then raise exception 'Tipe absen tidak valid.'; end if;

  st := public.hitung_status(jam);

  insert into public.absensi (nrk, tanggal, jam_masuk, status, tipe, keterangan)
  values (k.nrk, wib::date, jam, st, p_tipe, coalesce(p_keterangan, ''))
  returning * into r;
  return r;
exception when unique_violation then
  raise exception 'Anda sudah melakukan absen masuk hari ini.';
end $$;

create function public.absen_keluar(p_keterangan text default '')
returns public.absensi
language plpgsql security definer set search_path = '' as $$
declare
  k    public.karyawan;
  wib  timestamp := now() at time zone 'Asia/Jakarta';
  jam  time := date_trunc('second', now() at time zone 'Asia/Jakarta')::time;
  r    public.absensi;
  sisa int;
begin
  select * into k from public.karyawan where email = public.jwt_email() and aktif;
  if not found then raise exception 'Akun Anda tidak terdaftar sebagai karyawan aktif.'; end if;

  select * into r from public.absensi where nrk = k.nrk and tanggal = wib::date for update;
  if not found then raise exception 'Anda belum melakukan absen masuk hari ini.'; end if;
  if r.jam_keluar is not null then raise exception 'Anda sudah melakukan absen keluar hari ini.'; end if;

  sisa := public.sisa_menit_kerja(r.jam_masuk, jam);
  if sisa > 0 then
    raise exception 'Belum bisa absen keluar. Sisa waktu: % (minimal 9 jam kerja).',
      case when sisa >= 60 then (sisa / 60) || ' jam ' || (sisa % 60) || ' menit' else sisa || ' menit' end;
  end if;

  update public.absensi
     set jam_keluar = jam, keterangan = coalesce(nullif(p_keterangan, ''), keterangan)
   where id = r.id
  returning * into r;
  return r;
end $$;

-- Pengajuan WFA/Visit: otomatis Approved (kebijakan kantor), atasan dikabari lewat antrean email.
create function public.ajukan_permohonan(p_tipe text, p_tanggal date[], p_catatan text default '')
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
  if k.email_atasan = '' then raise exception 'Atasan Anda belum diatur. Hubungi HRD.'; end if;

  insert into public.permohonan (nrk, tipe, tanggal, status, email_atasan, catatan_user)
  values (k.nrk, p_tipe, p_tanggal, 'Approved', k.email_atasan, coalesce(p_catatan, ''))
  returning * into r;

  insert into public.email_outbox (jenis, permohonan_id) values ('permohonan_baru', r.id);
  return r;
end $$;

-- Atasan (atau superuser) membatalkan/menolak. Hanya atasan yang dituju pada permohonan itu.
create function public.proses_permohonan(p_id uuid, p_status text, p_catatan text default '')
returns public.permohonan
language plpgsql security definer set search_path = '' as $$
declare
  r public.permohonan;
begin
  if p_status not in ('Approved', 'Rejected') then raise exception 'Status tidak valid.'; end if;

  select * into r from public.permohonan where id = p_id for update;
  if not found then raise exception 'Pengajuan tidak ditemukan.'; end if;
  if not (public.is_superuser() or (public.me_aktif() and r.email_atasan = public.jwt_email())) then
    raise exception 'Anda bukan atasan yang berwenang atas pengajuan ini.';
  end if;

  update public.permohonan
     set status = p_status, catatan_atasan = coalesce(p_catatan, ''), notified_user = false
   where id = p_id
  returning * into r;

  insert into public.email_outbox (jenis, permohonan_id) values ('permohonan_diproses', r.id);
  return r;
end $$;

-- Pemohon menandai notifikasi penolakan sudah dilihat (lintas device, menggantikan Notified_User).
create function public.tandai_notified(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.permohonan p set notified_user = true
   where p.id = p_id and p.nrk = (select k.nrk from public.karyawan k where k.email = public.jwt_email() and k.aktif)
$$;

-- Jadwal WFA/Visit yang sudah disetujui, satu baris per tanggal, untuk kalender.
-- Sengaja tanpa catatan. Dijalankan sebagai pemilik view (melewati RLS permohonan) tapi disaring bisa_lihat().
create view public.permohonan_harian with (security_invoker = false) as
  select p.nrk, d as tanggal, p.tipe
    from public.permohonan p, unnest(p.tanggal) as d
   where p.status = 'Approved' and public.bisa_lihat(p.nrk);

revoke all on public.permohonan_harian from anon, authenticated;
grant select on public.permohonan_harian to authenticated;

revoke execute on function public.hitung_status(time), public.sisa_menit_kerja(time, time),
  public.absen_masuk(text, text), public.absen_keluar(text),
  public.ajukan_permohonan(text, date[], text), public.proses_permohonan(uuid, text, text),
  public.tandai_notified(uuid) from public, anon;
grant execute on function public.hitung_status(time), public.sisa_menit_kerja(time, time),
  public.absen_masuk(text, text), public.absen_keluar(text),
  public.ajukan_permohonan(text, date[], text), public.proses_permohonan(uuid, text, text),
  public.tandai_notified(uuid) to authenticated;
