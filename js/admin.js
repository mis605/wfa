// ============================================================
// ADMIN.JS - Halaman Admin MIS (hanya superuser): cek karyawan & atasan, tambah/ubah/nonaktifkan,
// buat akun login & reset password, riwayat perubahan, riwayat login.
// Hak akses sebenarnya dijaga server (worker/api.js); file ini hanya tampilan.
// ============================================================

import dataService from './data.js';
import { nrkTampil, showToast, setLoading, escapeHtml as esc, openModal, closeModal } from './utils.js';

const DOMAIN = '@gos.co.id';
const S = { karyawan: [], akun: new Map(), tab: 'karyawan', cari: '', hanyaMasalah: false, edit: null, akunTarget: null, saya: '', tampil: [], massal: null, csv: '', pilih: new Set(), status: '', urut: '', arah: 1 };
const $ = (id) => document.getElementById(id);

const NAMA_KOLOM = {
  nrk: 'NRK', nama: 'Nama', email: 'Email', departemen: 'Departemen', jabatan: 'Jabatan',
  email_atasan: 'Atasan', aktif: 'Status', status: 'Status', catatan_atasan: 'Catatan atasan',
};

// ---------- Pemeriksaan data (atasan benar atau belum) ----------

function cariMasalah(k, byEmail) {
  const m = [];
  if (k.statusAktif !== 'Aktif') return m; // yang nonaktif tidak bisa mengajukan apa pun
  const atasan = byEmail.get(k.emailAtasan);
  if (!k.emailAtasan) m.push('Tanpa atasan (pengajuan WFA tidak bisa dikirim)');
  else if (k.emailAtasan === k.email) m.push('Atasan adalah dirinya sendiri');
  else if (!atasan) m.push('Atasan tidak terdaftar di data karyawan');
  else if (atasan.statusAktif !== 'Aktif') m.push('Atasan berstatus nonaktif');
  // siklus: A -> B -> A ...
  let cur = k, langkah = 0;
  while (cur && cur.emailAtasan && langkah++ < 50) {
    cur = byEmail.get(cur.emailAtasan);
    if (cur && cur.email === k.email) { m.push('Rantai atasan berputar (siklus)'); break; }
  }
  return m;
}

const peta = () => new Map(S.karyawan.map(k => [k.email, k]));

// ---------- Tampilan ----------

function fmtWaktu(w) { return w ? String(w).replace('T', ' ').slice(0, 16) : ''; }

function perangkat(ua) {
  const u = String(ua || '');
  const b = /Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /Chrome\//.test(u) ? 'Chrome'
    : /Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : '';
  const os = /Windows/.test(u) ? 'Windows' : /Android/.test(u) ? 'Android' : /iPhone|iPad/.test(u) ? 'iOS'
    : /Mac OS/.test(u) ? 'macOS' : /Linux/.test(u) ? 'Linux' : '';
  return b || os ? [b, os].filter(Boolean).join(' · ') : (u.slice(0, 40) || '-');
}

// Nilai pembanding tiap kolom. Akun: belum punya < belum pernah login < login terlama -> terbaru.
const NILAI_URUT = {
  nip: (k) => nrkTampil(k.nip),
  nama: (k) => k.nama,
  dept: (k) => `${k.departemen || ''} ${k.jabatan || ''}`,
  atasan: (k, byEmail) => byEmail.get(k.emailAtasan)?.nama || k.emailAtasan || '',
  status: (k) => k.statusAktif,
  akun: (k) => (S.akun.has(k.email) ? `1${S.akun.get(k.email) || ''}` : '0'),
};

function renderKaryawan() {
  const byEmail = peta();
  const baris = S.karyawan.map(k => ({ k, masalah: cariMasalah(k, byEmail) }));
  const bermasalah = baris.filter(b => b.masalah.length).length;
  const tanpaAkun = S.karyawan.filter(k => k.statusAktif === 'Aktif' && !S.akun.has(k.email)).length;
  $('admin-ringkasan').textContent =
    `${S.karyawan.length} karyawan · ${S.karyawan.filter(k => k.statusAktif === 'Aktif').length} aktif · ` +
    (bermasalah ? `${bermasalah} data atasan perlu dicek` : 'data atasan semua benar') +
    ` · ${tanpaAkun} belum punya akun login`;
  $('admin-ringkasan').className = 'admin-ringkasan' + (bermasalah ? ' admin-ringkasan--warn' : '');

  const q = S.cari.trim().toLowerCase();
  const tampil = baris.filter(({ k, masalah }) =>
    (!S.hanyaMasalah || masalah.length) &&
    (!S.status || k.statusAktif === S.status) &&
    (!q || [k.nama, nrkTampil(k.nip), k.email, k.departemen, k.jabatan].some(v => String(v || '').toLowerCase().includes(q)))
  );

  if (S.urut) {
    const nilai = NILAI_URUT[S.urut];
    tampil.sort((a, b) => S.arah * String(nilai(a.k, byEmail) ?? '').localeCompare(String(nilai(b.k, byEmail) ?? ''), 'id', { numeric: true })
      || String(a.k.nama).localeCompare(String(b.k.nama), 'id'));
  }
  document.querySelectorAll('[data-urut]').forEach(b => b.parentElement.setAttribute('aria-sort',
    b.dataset.urut !== S.urut ? 'none' : S.arah > 0 ? 'ascending' : 'descending'));
  S.tampil = tampil.map(b => b.k);
  $('admin-tbody-karyawan').innerHTML = tampil.length ? tampil.map(({ k, masalah }) => {
    const atasan = byEmail.get(k.emailAtasan);
    const login = S.akun.get(k.email);
    const aktif = k.statusAktif === 'Aktif';
    return `<tr>
      <td><input type="checkbox" data-pilih="${esc(k.email)}" aria-label="Pilih ${esc(k.nama)}" ${S.pilih.has(k.email) ? 'checked' : ''}></td>
      <td>${esc(nrkTampil(k.nip))}</td>
      <td><strong>${esc(k.nama)}</strong><div class="admin-sub">${esc(k.email)}</div></td>
      <td>${esc(k.departemen)}<div class="admin-sub">${esc(k.jabatan)}</div></td>
      <td>${atasan ? `${esc(atasan.nama)}<div class="admin-sub">${esc(k.emailAtasan)}</div>` : (k.emailAtasan ? `<span class="admin-sub">${esc(k.emailAtasan)}</span>` : '<span class="admin-sub">-</span>')}
        ${masalah.map(x => `<div class="admin-warn">⚠ ${esc(x)}</div>`).join('')}</td>
      <td><span class="admin-badge ${aktif ? 'admin-badge--ok' : 'admin-badge--off'}">${aktif ? 'Aktif' : 'Nonaktif'}</span></td>
      <td>${S.akun.has(k.email)
        ? `<span class="admin-badge admin-badge--ok">Ada</span><div class="admin-sub admin-nowrap">${login ? 'login ' + esc(fmtWaktu(login)) : 'belum pernah login'}</div>`
        : `<span class="admin-badge admin-badge--warn">Belum</span>`}</td>
      <td class="admin-aksi">
        <button class="btn-sm" data-edit="${esc(k.nip)}" aria-label="Ubah ${esc(k.nama)}">Ubah</button>
        <button class="btn-sm" data-akun="${esc(k.email)}" aria-label="${S.akun.has(k.email) ? 'Reset password' : 'Buat akun'} ${esc(k.nama)}" ${aktif ? '' : 'disabled title="Karyawan nonaktif"'}>${S.akun.has(k.email) ? 'Reset password' : 'Buat akun'}</button>
      </td></tr>`;
  }).join('') : '<tr><td colspan="8" class="admin-kosong">Tidak ada data yang cocok.</td></tr>';
  perbaruiPilihan();
}

// Pilihan bertahan saat pencarian diganti, supaya bisa dikumpulkan dari beberapa pencarian;
// dialog konfirmasi menyebut semua nama, termasuk yang sedang tidak tampil.
function perbaruiPilihan() {
  const n = S.pilih.size, tercentang = S.tampil.filter(k => S.pilih.has(k.email)).length;
  $('admin-pilihan').classList.toggle('hidden', !n);
  $('admin-pilihan-jumlah').textContent = `${n} dipilih`;
  if (n) { // daftar atasan = karyawan aktif
    const pilihan = $('admin-atasan-massal').value;
    $('admin-atasan-massal').innerHTML = '<option value="">— atur atasan —</option><option value="-">(kosongkan atasan)</option>' +
      S.karyawan.filter(k => k.statusAktif === 'Aktif').map(k => `<option value="${esc(k.email)}">${esc(k.nama)}</option>`).join('');
    $('admin-atasan-massal').value = pilihan;
  }
  $('btn-admin-massal').textContent = n ? `Reset password (${n} dipilih)` : 'Reset password massal';
  const semua = $('admin-pilih-semua');
  semua.checked = tercentang > 0 && tercentang === S.tampil.length;
  semua.indeterminate = tercentang > 0 && tercentang < S.tampil.length;
}

const dipilih = () => S.karyawan.filter(k => S.pilih.has(k.email));
const daftarNama = (list) => list.map(k => '• ' + k.nama).join('\n');

function tampilNilai(kolom, v) {
  if (v === null || v === undefined || v === '') return '(kosong)';
  if (kolom === 'aktif') return v ? 'Aktif' : 'Nonaktif';
  if (kolom === 'email_atasan') return peta().get(v)?.nama || v;
  return String(v);
}

function ringkas(r) {
  const d = r.detail || {};
  if (r.aksi === 'ubah' && r.tabel !== 'superuser') {
    return Object.entries(d).map(([k, v]) => `${NAMA_KOLOM[k] || k}: ${tampilNilai(k, v.dari)} → ${tampilNilai(k, v.ke)}`).join('; ');
  }
  if (r.aksi === 'akun') return `Akun login ${d.hasil || ''}`;
  if (r.tabel === 'superuser' && r.aksi === 'ubah') return `Lihat semua ${d.lihat_semua?.ke ? 'dinyalakan' : 'dimatikan'}`;
  if (r.tabel === 'superuser') return r.aksi === 'tambah' ? 'Ditambahkan sebagai superuser' : 'Dicabut dari superuser';
  return (r.aksi === 'tambah' ? 'Karyawan baru: ' : 'Karyawan dihapus: ') + (d.nama || r.kunci);
}

function renderPerubahan(rows) {
  const byNrk = new Map(S.karyawan.map(k => [k.nip, k]));
  $('admin-tbody-perubahan').innerHTML = rows.length ? rows.map(r => {
    const nama = byNrk.get(r.kunci)?.nama;
    return `<tr><td class="admin-nowrap">${esc(fmtWaktu(r.waktu))}</td><td>${esc(r.oleh)}</td>
      <td>${esc(nama ? (nrkTampil(r.kunci) ? `${nama} (${r.kunci})` : nama) : r.kunci)}</td><td>${esc(ringkas(r))}</td></tr>`;
  }).join('') : '<tr><td colspan="4" class="admin-kosong">Belum ada riwayat.</td></tr>';
}

function renderLogin(rows) {
  $('admin-tbody-login').innerHTML = rows.length ? rows.map(r => `<tr>
    <td class="admin-nowrap">${esc(fmtWaktu(r.waktu))}</td>
    <td>${esc(r.nama || '-')}<div class="admin-sub">${esc(r.email)}</div></td>
    <td><span class="admin-badge ${r.berhasil ? 'admin-badge--ok' : 'admin-badge--warn'}">${r.berhasil ? 'Berhasil' : 'Gagal'}</span></td>
    <td>${esc(perangkat(r.perangkat))}</td></tr>`).join('') : '<tr><td colspan="4" class="admin-kosong">Belum ada riwayat.</td></tr>';
}

const TERKUNCI = 'mis@gos.co.id'; // hanya tampilan; penguncian sebenarnya ada di database

function renderAkses(rows) {
  $('admin-tbody-akses').innerHTML = rows.map(r => {
    const kunci = r.email === TERKUNCI;
    return `<tr><td><strong>${esc(r.nama || r.email)}</strong><div class="admin-sub">${esc(r.email)}</div></td>
      <td><label class="admin-cek"><input type="checkbox" data-lihat="${esc(r.email)}" ${r.lihat_semua ? 'checked' : ''} ${kunci ? 'disabled' : ''}>
        ${r.lihat_semua ? 'Menyala' : 'Mati'}${kunci ? ' (terkunci)' : ''}</label></td></tr>`;
  }).join('');
}

async function ubahLihatSemua(input) {
  input.disabled = true;
  try {
    await dataService.aturLihatSemua(input.dataset.lihat, input.checked);
    showToast(`Lihat semua ${input.checked ? 'dinyalakan' : 'dimatikan'}.`, 'success');
  } catch (err) {
    showToast('Gagal mengubah: ' + err.message, 'error');
  }
  try { renderAkses(await dataService.superuserDaftar()); } // selalu tampilkan keadaan di database
  catch (err) { showToast('Gagal memuat: ' + err.message, 'error'); }
}

// ---------- Muat data ----------

async function muatKaryawan() {
  const [karyawan, akun] = await Promise.all([dataService.getAllKaryawan(), dataService.adminDaftarAkun()]);
  S.karyawan = karyawan;
  S.akun = akun;
  renderKaryawan();
}

async function pindahTab(tab) {
  S.tab = tab;
  document.querySelectorAll('[data-admin-tab]').forEach(b => {
    const aktif = b.dataset.adminTab === tab;
    b.classList.toggle('admin-tab--active', aktif);
    b.setAttribute('aria-selected', String(aktif));
    b.tabIndex = aktif ? 0 : -1;
  });
  ['karyawan', 'perubahan', 'login', 'akses'].forEach(t => $(`admin-panel-${t}`).classList.toggle('hidden', t !== tab));
  try {
    if (tab === 'karyawan') await muatKaryawan();
    else if (!S.karyawan.length) await muatKaryawan(); // untuk menerjemahkan NRK/email ke nama
    if (tab === 'perubahan') renderPerubahan(await dataService.getRiwayatPerubahan());
    if (tab === 'login') renderLogin(await dataService.getRiwayatLogin());
    if (tab === 'akses') renderAkses(await dataService.superuserDaftar());
  } catch (err) {
    showToast('Gagal memuat: ' + err.message, 'error');
  }
}

export async function bukaAdmin(emailSaya) {
  S.saya = String(emailSaya || '').toLowerCase();
  await pindahTab(S.tab);
}

// ---------- Form tambah / ubah karyawan ----------

function bukaForm(nip) {
  S.edit = nip ? S.karyawan.find(k => k.nip === nip) : null;
  const k = S.edit;
  $('admin-form-judul').textContent = k ? 'Ubah Karyawan' : 'Tambah Karyawan';
  $('af-nip').value = nrkTampil(k?.nip);
  $('af-nip').required = !k || !!nrkTampil(k.nip);
  $('af-nama').value = k?.nama || '';
  $('af-email').value = k?.email || '';
  $('af-email').readOnly = !!k;            // email terkait akun login; tidak diubah dari sini
  $('af-departemen').value = k?.departemen || '';
  $('af-jabatan').value = k?.jabatan || '';
  $('af-status').value = k ? k.statusAktif : 'Aktif';
  $('af-atasan').innerHTML = '<option value="">— tanpa atasan —</option>' +
    S.karyawan.filter(x => x.statusAktif === 'Aktif' && x.email !== k?.email)
      .map(x => `<option value="${esc(x.email)}">${esc(x.nama)} (${esc(x.email)})</option>`).join('') +
    (k?.emailAtasan && !S.karyawan.some(x => x.email === k.emailAtasan && x.statusAktif === 'Aktif')
      ? `<option value="${esc(k.emailAtasan)}">${esc(k.emailAtasan)} (tidak terdaftar / nonaktif)</option>` : '');
  $('af-atasan').value = k?.emailAtasan || '';
  $('af-error').classList.add('hidden');
  openModal('modal-admin-karyawan');
  if (!k) dataService.nrkBerikutnya().then(n => { if (!$('af-nip').value) $('af-nip').value = n; }).catch(() => {});
}

async function simpanForm(e) {
  e.preventDefault();
  const btn = $('btn-af-simpan'), err = $('af-error');
  err.classList.add('hidden');
  const d = {
    nip: $('af-nip').value.trim(), nama: $('af-nama').value.trim(), email: $('af-email').value.trim().toLowerCase(),
    departemen: $('af-departemen').value.trim(), jabatan: $('af-jabatan').value.trim(),
    emailAtasan: $('af-atasan').value, statusAktif: $('af-status').value,
  };
  const salah = (!S.edit && !d.nip) || !d.nama || !d.email ? 'NRK, Nama, dan Email wajib diisi.'
    : !d.email.endsWith(DOMAIN) ? `Email harus email perusahaan (${DOMAIN}).` : '';
  if (salah) { err.textContent = salah; err.classList.remove('hidden'); return; }
  setLoading(btn, true);
  try {
    if (S.edit) {
      await dataService.updateKaryawan(S.edit.id, {
        nip: d.nip || undefined, nama: d.nama, departemen: d.departemen, jabatan: d.jabatan, emailAtasan: d.emailAtasan, statusAktif: d.statusAktif,
      });
    } else {
      const id = await dataService.tambahKaryawan(d);
      if (d.statusAktif !== 'Aktif') await dataService.updateKaryawan(id, { statusAktif: d.statusAktif });
    }
    closeModal('modal-admin-karyawan');
    showToast('Data karyawan disimpan.', 'success');
    await muatKaryawan();
  } catch (ex) {
    err.textContent = ex.message; err.classList.remove('hidden');
  } finally {
    setLoading(btn, false, 'Simpan');
  }
}

// ---------- Buat akun / reset password ----------

function bukaAkun(email) {
  S.akunTarget = S.karyawan.find(k => k.email === email);
  if (!S.akunTarget) return;
  S.massal = null;
  $('akun-massal').classList.add('hidden');
  const ada = S.akun.has(email);
  $('akun-judul').textContent = ada ? 'Reset Password' : 'Buat Akun Login';
  $('akun-teks').textContent = ada
    ? `Password lama ${S.akunTarget.nama} akan langsung tidak berlaku dan diganti password baru.`
    : `Akun login untuk ${S.akunTarget.nama} (${email}) akan dibuat dengan password acak.`;
  $('akun-konfirmasi').classList.remove('hidden');
  $('akun-hasil').classList.add('hidden');
  $('akun-error').classList.add('hidden');
  openModal('modal-admin-akun');
}

async function jalankanAkun() {
  const btn = $('btn-akun-lanjut'), err = $('akun-error');
  err.classList.add('hidden');
  setLoading(btn, true);
  try {
    const r = await dataService.aturAkun(S.akunTarget.email);
    $('akun-hasil-email').textContent = r.email;
    $('akun-hasil-password').value = r.password;
    $('akun-konfirmasi').classList.add('hidden');
    $('akun-hasil').classList.remove('hidden');
    $('akun-hasil-password').focus(); $('akun-hasil-password').select();
    await muatKaryawan();
  } catch (ex) {
    err.textContent = ex.message; err.classList.remove('hidden');
  } finally {
    setLoading(btn, false, 'Lanjutkan');
  }
}

// ---------- Buat akun / reset password massal ----------

// Sasaran = karyawan aktif yang sedang tampil di tabel (ikut pencarian/saringan), kecuali diri sendiri
// (reset diri sendiri mencabut sesi yang sedang dipakai untuk memproses).
function bukaMassal() {
  const sumber = S.pilih.size ? dipilih() : S.tampil;
  const target = sumber.filter(k => k.statusAktif === 'Aktif' && k.email.toLowerCase() !== S.saya);
  if (!target.length) { showToast('Tidak ada karyawan aktif untuk direset.', 'warning'); return; }
  S.massal = { aksi: 'reset', target };
  const baru = target.filter(k => !S.akun.has(k.email)).length;
  bukaKonfirmasi('Reset Password Massal',
    `${target.length} karyawan aktif ${S.pilih.size ? 'yang dipilih' : 'yang tampil di tabel'}: ${target.length - baru} direset, ${baru} dibuatkan akun. ` +
    `Password lama mereka langsung tidak berlaku. Akun Anda sendiri dilewati.\n\n${daftarNama(target)}`);
}

function bukaKonfirmasi(judul, teks) {
  $('akun-judul').textContent = judul;
  $('akun-teks').textContent = teks;
  $('akun-konfirmasi').classList.remove('hidden');
  $('akun-hasil').classList.add('hidden');
  $('akun-massal').classList.add('hidden');
  $('akun-error').classList.add('hidden');
  openModal('modal-admin-akun');
}

// Awalan = + - @ diberi ' agar tidak dieksekusi Excel sebagai rumus. "sep=," agar Excel berlokal Indonesia memisah kolom.
const csvSel = (v) => { const s = String(v).replace(/"/g, '""'); return `"${/^[=+\-@]/.test(s) ? "'" + s : s}"`; };

function unduhCsv() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([S.csv], { type: 'text/csv' }));
  a.download = 'password-karyawan.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const cegahTutup = (e) => { e.preventDefault(); e.returnValue = ''; };

// Aktifkan / nonaktifkan yang dipilih. Diri sendiri dilewati agar superuser tidak terkunci dari aplikasi.
function bukaStatus(status) {
  const target = dipilih().filter(k => k.statusAktif !== status && k.email.toLowerCase() !== S.saya);
  if (!target.length) { showToast(`Tidak ada pilihan yang perlu diubah menjadi ${status}.`, 'warning'); return; }
  S.massal = { aksi: 'ubah', jalan: (k) => dataService.updateKaryawan(k.id, { statusAktif: status }), hasil: `menjadi ${status}`, target };
  let teks = `${target.length} karyawan akan diubah menjadi ${status}.`;
  if (status === 'Nonaktif') {
    const keluar = new Set(target.map(k => k.email));
    const bawahan = S.karyawan.filter(k => k.statusAktif === 'Aktif' && !keluar.has(k.email) && keluar.has(k.emailAtasan));
    if (bawahan.length) teks += `\n\n⚠ ${bawahan.length} karyawan aktif beratasan orang yang akan dinonaktifkan. Ganti atasan mereka setelah ini.`;
  }
  bukaKonfirmasi(status === 'Aktif' ? 'Aktifkan Karyawan' : 'Nonaktifkan Karyawan', `${teks}\n\n${daftarNama(target)}`);
}

// Pasang satu atasan untuk semua yang dipilih ('-' = kosongkan). Atasan itu sendiri dilewati.
function bukaAtasan(nilai) {
  const email = nilai === '-' ? '' : nilai;
  const target = dipilih().filter(k => k.email !== email && (k.emailAtasan || '') !== email);
  if (!target.length) { showToast('Tidak ada pilihan yang perlu diubah.', 'warning'); return; }
  const nama = email ? peta().get(email)?.nama || email : '(tanpa atasan)';
  S.massal = { aksi: 'ubah', jalan: (k) => dataService.updateKaryawan(k.id, { emailAtasan: email }), hasil: `beratasan ${nama}`, target };
  bukaKonfirmasi('Atur Atasan', `Atasan ${target.length} karyawan akan diubah menjadi ${nama}.\n\n${daftarNama(target)}`);
}

function bukaTautan() {
  const target = dipilih().filter(k => k.statusAktif === 'Aktif');
  if (!target.length) { showToast('Pilih karyawan aktif dulu.', 'warning'); return; }
  S.massal = { aksi: 'ubah', jalan: async (k) => { await dataService.kirimTautan(k.email); await new Promise(r => setTimeout(r, 2500)); }, hasil: 'dikirimi tautan password', target };
  bukaKonfirmasi('Kirim Tautan Password', `${target.length} karyawan aktif akan dikirimi email berisi tautan untuk membuat password baru (berlaku 72 jam).\n\n${daftarNama(target)}`);
}

async function jalankanUbah() {
  const { jalan, hasil, target } = S.massal, btn = $('btn-akun-lanjut'), gagal = [];
  setLoading(btn, true);
  $('btn-akun-batal').disabled = true;
  for (const k of target) {
    try { await jalan(k); S.pilih.delete(k.email); }
    catch (ex) { gagal.push(`${k.nama}: ${ex.message}`); }
  }
  setLoading(btn, false, 'Lanjutkan');
  $('btn-akun-batal').disabled = false;
  S.massal = null;
  if (!gagal.length) S.pilih.clear();
  closeModal('modal-admin-akun');
  showToast(gagal.length ? `${gagal.length} gagal. ${gagal[0]}` : `${target.length} karyawan ${hasil}.`, gagal.length ? 'error' : 'success');
  await muatKaryawan().catch(err => showToast('Gagal memuat: ' + err.message, 'error'));
}

async function jalankanMassal() {
  const { target } = S.massal, btn = $('btn-akun-lanjut');
  const baris = [['nrk', 'nama', 'email', 'password', 'hasil']];
  let gagal = 0;
  setLoading(btn, true);
  $('btn-akun-batal').disabled = true;
  window.addEventListener('beforeunload', cegahTutup); // password hilang bila halaman ditutup di tengah proses
  for (const [i, k] of target.entries()) {
    $('akun-teks').textContent = `Memproses ${i + 1} dari ${target.length}: ${k.nama}. Jangan tutup halaman ini.`;
    try {
      const r = await dataService.aturAkun(k.email);
      baris.push([nrkTampil(k.nip), k.nama, k.email, r.password, r.hasil]);
    } catch (ex) {
      gagal++;
      baris.push([nrkTampil(k.nip), k.nama, k.email, '', 'GAGAL: ' + ex.message]);
    }
  }
  window.removeEventListener('beforeunload', cegahTutup);
  setLoading(btn, false, 'Lanjutkan');
  $('btn-akun-batal').disabled = false;
  S.massal = null;
  S.pilih.clear();
  S.csv = 'sep=,\r\n' + baris.map(b => b.map(csvSel).join(',')).join('\r\n');
  $('akun-massal-ringkasan').textContent =
    `${target.length - gagal} akun berhasil` + (gagal ? `, ${gagal} gagal (lihat kolom hasil di file).` : '.');
  $('akun-konfirmasi').classList.add('hidden');
  $('akun-massal').classList.remove('hidden');
  unduhCsv();
  muatKaryawan().catch(err => showToast('Gagal memuat: ' + err.message, 'error'));
}

// ---------- Pasang event (sekali) ----------

export function initAdmin() {
  const tabs = [...document.querySelectorAll('[data-admin-tab]')];
  tabs.forEach((b, i) => {
    b.addEventListener('click', () => pindahTab(b.dataset.adminTab));
    b.addEventListener('keydown', (e) => { // panah kiri/kanan, Home, End berpindah tab
      const ke = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
      if (ke === undefined) return;
      e.preventDefault(); tabs[ke].focus(); tabs[ke].click();
    });
  });
  $('admin-cari')?.addEventListener('input', (e) => { S.cari = e.target.value; renderKaryawan(); });
  $('admin-tbody-akses')?.addEventListener('change', (e) => { if (e.target.dataset.lihat) ubahLihatSemua(e.target); });
  $('admin-status')?.addEventListener('change', (e) => { S.status = e.target.value; renderKaryawan(); });
  document.querySelectorAll('[data-urut]').forEach(b => b.addEventListener('click', () => {
    S.arah = S.urut === b.dataset.urut ? -S.arah : 1;
    S.urut = b.dataset.urut;
    renderKaryawan();
  }));
  $('admin-masalah')?.addEventListener('change', (e) => { S.hanyaMasalah = e.target.checked; renderKaryawan(); });
  $('btn-admin-tambah')?.addEventListener('click', () => bukaForm(null));
  $('admin-tbody-karyawan')?.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.edit) bukaForm(b.dataset.edit);
    if (b.dataset.akun) bukaAkun(b.dataset.akun);
  });
  $('form-admin-karyawan')?.addEventListener('submit', simpanForm);
  $('btn-af-batal')?.addEventListener('click', () => closeModal('modal-admin-karyawan'));
  $('btn-akun-batal')?.addEventListener('click', () => closeModal('modal-admin-akun'));
  $('btn-akun-lanjut')?.addEventListener('click', () => (!S.massal ? jalankanAkun() : S.massal.aksi === 'reset' ? jalankanMassal() : jalankanUbah()));
  $('admin-tbody-karyawan')?.addEventListener('change', (e) => {
    const email = e.target.dataset.pilih;
    if (!email) return;
    if (e.target.checked) S.pilih.add(email); else S.pilih.delete(email);
    perbaruiPilihan();
  });
  $('admin-pilih-semua')?.addEventListener('change', (e) => {
    S.tampil.forEach(k => (e.target.checked ? S.pilih.add(k.email) : S.pilih.delete(k.email)));
    renderKaryawan();
  });
  $('btn-pilih-nonaktif')?.addEventListener('click', () => bukaStatus('Nonaktif'));
  $('btn-pilih-aktif')?.addEventListener('click', () => bukaStatus('Aktif'));
  $('admin-atasan-massal')?.addEventListener('change', (e) => {
    if (e.target.value) bukaAtasan(e.target.value);
    e.target.value = '';
  });
  $('btn-pilih-tautan')?.addEventListener('click', bukaTautan);
  $('btn-pilih-batal')?.addEventListener('click', () => { S.pilih.clear(); renderKaryawan(); });
  $('btn-admin-massal')?.addEventListener('click', bukaMassal);
  $('btn-massal-unduh')?.addEventListener('click', unduhCsv);
  $('btn-massal-selesai')?.addEventListener('click', () => { S.csv = ''; closeModal('modal-admin-akun'); });
  $('btn-akun-selesai')?.addEventListener('click', () => { $('akun-hasil-password').value = ''; closeModal('modal-admin-akun'); });
  $('btn-akun-salin')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('akun-hasil-password').value); showToast('Password disalin.', 'success'); }
    catch { $('akun-hasil-password').select(); showToast('Salin manual: tekan Ctrl+C.', 'info'); }
  });
}
