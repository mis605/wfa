// Pengiriman email. Pilih jalur lewat secrets:
//   SMTP:  SMTP_HOST, SMTP_PORT (465 atau 587), SMTP_USER, SMTP_PASS
//   Graph: GRAPH_TENANT_ID, GRAPH_CLIENT_ID, GRAPH_CLIENT_SECRET, GRAPH_SENDER (dipakai bila SMTP tidak diisi)
// Opsional: EMAIL_CC, APP_URL, EMAIL_UJI_KE (semua email dialihkan ke satu alamat).
// Tanpa keduanya antrean dibiarkan 'pending'.
import { susunPesan, tokenGraph, kirimGraph } from '../supabase/functions/kirim-email/kirim.mjs';
import { wib } from './api.js';

const MAKS_COBA = 12; // dengan jadwal 10 menit: diulang selama ~2 jam
const KEDALUWARSA_HARI = 3;

const ada = (env, nama) => nama.every((n) => env[n]);
const alamatGraph = (list) => list.map((address) => ({ emailAddress: { address } }));

// Fungsi kirim({ to, cc, subject, html }) sesuai konfigurasi, atau null bila email belum diatur.
export function pengirim(env, { smtp, fetch }) {
  const kirim = ada(env, ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS']) ? smtp
    : ada(env, ['GRAPH_TENANT_ID', 'GRAPH_CLIENT_ID', 'GRAPH_CLIENT_SECRET', 'GRAPH_SENDER'])
      ? async (s) => kirimGraph(fetch, env, await tokenGraph(fetch, env), {
        subject: s.subject, body: { contentType: 'HTML', content: s.html }, toRecipients: alamatGraph(s.to), ccRecipients: alamatGraph(s.cc),
      })
      : null;
  if (!kirim || !env.EMAIL_UJI_KE) return kirim;
  return (s) => kirim({ ...s, to: [env.EMAIL_UJI_KE], cc: [], subject: `[UJI] ${s.subject}` });
}

export async function prosesAntrean({ db, env, appUrl, kirim }) {
  if (!kirim) return;
  const batas = wib(Date.now() - KEDALUWARSA_HARI * 86400000);
  await db.prepare(`UPDATE email_outbox SET status = 'failed', error = 'kedaluwarsa, tidak dikirim' WHERE status = 'pending' AND created_at < ?`).bind(batas).run();
  const { results } = await db.prepare(`SELECT * FROM email_outbox WHERE status = 'pending' ORDER BY id LIMIT 10`).all();
  const opsi = { appUrl: env.APP_URL || appUrl, cc: (env.EMAIL_CC ?? 'hc.info@gos.co.id,mis@gos.co.id').split(',').map((x) => x.trim()).filter(Boolean) };
  for (const e of results) {
    // klaim dulu agar dua pemanggilan bersamaan tidak mengirim dobel
    const klaim = await db.prepare(`UPDATE email_outbox SET status = 'sent', sent_at = ?, attempts = attempts + 1, error = NULL
      WHERE id = ? AND status = 'pending' RETURNING id`).bind(wib(), e.id).first();
    if (!klaim) continue;
    try {
      const p = await db.prepare(`SELECT p.*, k.nrk AS k_nrk, k.nama AS k_nama, k.email AS k_email FROM permohonan p
        JOIN karyawan k ON k.nrk = p.nrk WHERE p.id = ?`).bind(e.permohonan_id).first();
      const m = p && susunPesan(e.jenis, { ...p, tanggal: JSON.parse(p.tanggal), karyawan: { nrk: p.k_nrk, nama: p.k_nama, email: p.k_email } }, opsi);
      if (!m) throw new Error('data pengajuan / penerima tidak ada');
      const alamat = (r) => r.map((x) => x.emailAddress.address);
      const surat = { to: alamat(m.toRecipients), cc: alamat(m.ccRecipients), subject: m.subject, html: m.body.content };
      await kirim(surat);
    } catch (ex) {
      await db.prepare('UPDATE email_outbox SET status = ?, sent_at = NULL, error = ? WHERE id = ?')
        .bind(e.attempts + 1 >= MAKS_COBA ? 'failed' : 'pending', String(ex.message).slice(0, 300), e.id).run();
    }
  }
}
