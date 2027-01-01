// Mengosongkan antrean email_outbox lewat Microsoft Graph (izin aplikasi Mail.Send).
// Logika murni (fetch & env disuntikkan) agar bisa dites di Node tanpa mengirim apa pun.
// Saat M365 dimatikan, cukup ganti fungsi kirimGraph() dengan penyedia lain (mis. Resend).

const MAKS_COBA = 5;
const KEDALUWARSA_HARI = 3; // antrean lama tidak dikirim: atasan jangan menerima pemberitahuan basi

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bersih = (v) => String(v ?? '').trim().toLowerCase();

const baris = (label, isi) => `<tr><td style="padding:8px;font-weight:bold;width:140px;vertical-align:top">${label}</td><td style="padding:8px">${isi}</td></tr>`;
export const bingkai = (judul, warna, isi) =>
  `<div style="font-family:Segoe UI,sans-serif;max-width:600px;margin:auto;padding:20px;border:1px solid #e2e8f0;border-radius:8px">
<h2 style="color:${warna};font-size:1.1rem;margin-top:0">${judul}</h2>${isi}
<p style="font-size:.85rem;color:#718096;border-top:1px solid #e2e8f0;padding-top:12px">Email otomatis dari Sistem Absensi.</p></div>`;

// jenis: 'permohonan_baru' (ke atasan) | 'permohonan_diproses' (ke pemohon). p.karyawan = { nrk, nama, email }.
export function susunPesan(jenis, p, { appUrl, cc = [] }) {
  const k = p.karyawan || {};
  const tipe = p.tipe || 'WFA';
  const tanggal = (p.tanggal || []).map((t) => '• ' + esc(t)).join('<br>');
  let ke, judul, html, tembusan;
  if (jenis === 'permohonan_baru') {
    ke = bersih(p.email_atasan);
    judul = `[${tipe} Notification] Pengajuan ${tipe} - ${k.nama} (Disetujui Otomatis)`;
    tembusan = [...cc, k.email];
    html = bingkai(`Pemberitahuan pengajuan ${esc(tipe)}`, '#2b6cb0',
      `<p>Karyawan berikut mengajukan ${esc(tipe)} dan <strong>disetujui otomatis oleh sistem</strong>:</p>
<table style="width:100%;border-collapse:collapse">${baris('Nama', esc(k.nama))}${/^TAC-/.test(k.nrk) ? '' : baris('NRK', esc(k.nrk))}${baris('Tanggal', tanggal)}${baris('Alasan', esc(p.catatan_user || '-'))}</table>
<p>Jika setuju, tidak perlu melakukan apa pun. Untuk membatalkan:</p>
<p><a href="${esc(`${appUrl}?action=reject&id=${p.id}`)}" style="display:inline-block;background:#c53030;color:#fff;padding:12px 24px;text-decoration:none;border-radius:6px;font-weight:bold">Batalkan / Tolak Pengajuan</a></p>
<p style="font-size:.85rem">Masuk dengan akun aplikasi absensi Anda.</p>`);
  } else {
    const ok = p.status === 'Approved';
    const label = ok ? 'DISETUJUI' : 'DIBATALKAN / DITOLAK';
    ke = bersih(k.email);
    judul = `[${tipe} Status] Pengajuan ${tipe} Anda telah ${label}`;
    tembusan = cc;
    html = bingkai(`Status pengajuan ${esc(tipe)}: ${label}`, ok ? '#2f855a' : '#c53030',
      `<p>Halo ${esc(k.nama)}, pengajuan Anda telah ditinjau atasan.</p>
<table style="width:100%;border-collapse:collapse">${baris('Tanggal', tanggal)}${baris('Catatan atasan', esc(p.catatan_atasan || '-'))}</table>`);
  }
  if (!ke) return null;
  const alamat = (a) => ({ emailAddress: { address: a } });
  return {
    subject: judul,
    body: { contentType: 'HTML', content: html },
    toRecipients: [alamat(ke)],
    ccRecipients: [...new Set(tembusan.map(bersih))].filter((a) => a && a !== ke).map(alamat),
  };
}

export async function tokenGraph(fetch, env) {
  const r = await fetch(`https://login.microsoftonline.com/${env.GRAPH_TENANT_ID}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GRAPH_CLIENT_ID, client_secret: env.GRAPH_CLIENT_SECRET,
      scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials',
    }).toString(),
  });
  if (!r.ok) throw new Error(`token Graph ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return (await r.json()).access_token;
}

export async function kirimGraph(fetch, env, token, message) {
  const r = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(env.GRAPH_SENDER)}/sendMail`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, saveToSentItems: true }),
  });
  if (!r.ok) throw new Error(`sendMail ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

export async function prosesAntrean({ fetch, env, sekarang = new Date() }) {
  const wajib = ['GRAPH_TENANT_ID', 'GRAPH_CLIENT_ID', 'GRAPH_CLIENT_SECRET', 'GRAPH_SENDER'];
  if (wajib.some((n) => !env[n])) return { konfigurasi: false, terkirim: 0, gagal: 0 }; // antrean dibiarkan

  const db = async (path, opts = {}) => {
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
      ...opts,
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json', Prefer: 'return=representation',
      },
    });
    if (!r.ok) throw new Error(`db ${path.split('?')[0]} ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r.json();
  };
  const ubah = (id, syarat, isi) => db(`email_outbox?id=eq.${id}${syarat}`, { method: 'PATCH', body: JSON.stringify(isi) });

  const antrean = await db('email_outbox?status=eq.pending&select=*&order=id&limit=20');
  if (!antrean.length) return { konfigurasi: true, terkirim: 0, gagal: 0 };

  const token = await tokenGraph(fetch, env); // gagal di sini = antrean tetap utuh
  const opsi = {
    appUrl: env.APP_URL || 'https://mis605.github.io/wfa/',
    cc: (env.EMAIL_CC ?? 'hc.info@gos.co.id,mis@gos.co.id').split(',').map(bersih).filter(Boolean),
  };
  const batas = sekarang.getTime() - KEDALUWARSA_HARI * 86400000;
  let terkirim = 0, gagal = 0;

  for (const e of antrean) {
    if (new Date(e.created_at).getTime() < batas) {
      await ubah(e.id, '&status=eq.pending', { status: 'failed', error: 'kedaluwarsa, tidak dikirim' });
      continue;
    }
    // Klaim dulu (pending -> sent) supaya dua pemanggilan bersamaan tidak mengirim dobel.
    // ponytail: bila fungsi mati di tengah kirim, baris itu dianggap terkirim; tambah status 'proses' bila pernah terjadi.
    const klaim = await ubah(e.id, '&status=eq.pending', { status: 'sent', sent_at: sekarang.toISOString(), attempts: e.attempts + 1, error: null });
    if (!klaim.length) continue;
    try {
      const [p] = await db(`permohonan?id=eq.${e.permohonan_id}&select=*,karyawan(nrk,nama,email)`);
      const pesan = p && susunPesan(e.jenis, p, opsi);
      if (!pesan) throw new Error('data pengajuan / penerima tidak ada');
      // Mode uji: semua email hanya ke satu alamat, tanpa tembusan.
      if (env.EMAIL_UJI_KE) Object.assign(pesan, { toRecipients: [{ emailAddress: { address: env.EMAIL_UJI_KE } }], ccRecipients: [], subject: `[UJI] ${pesan.subject}` });
      await kirimGraph(fetch, env, token, pesan);
      terkirim++;
    } catch (ex) {
      gagal++;
      await ubah(e.id, '', { status: e.attempts + 1 >= MAKS_COBA ? 'failed' : 'pending', sent_at: null, error: String(ex.message).slice(0, 300) });
    }
  }
  return { konfigurasi: true, terkirim, gagal };
}
