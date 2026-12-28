// Tes pengirim email dengan fetch tiruan: tidak ada jaringan, tidak ada email sungguhan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { prosesAntrean, susunPesan } from '../functions/kirim-email/kirim.mjs';

const env = { SUPABASE_URL: 'http://db', SUPABASE_SERVICE_ROLE_KEY: 'k', GRAPH_TENANT_ID: 't', GRAPH_CLIENT_ID: 'c', GRAPH_CLIENT_SECRET: 's', GRAPH_SENDER: 'kirim@t.id' };
const sekarang = new Date('2026-12-29T00:00:00Z');
const p = { id: 'u1', tipe: 'WFA', tanggal: ['2026-12-30'], status: 'Approved', email_atasan: 'Bos@t.id', catatan_user: '<a href=x>klik</a>', karyawan: { nrk: '1', nama: 'Ani', email: 'ani@t.id' } };
const baris = (id, x = {}) => ({ id, jenis: 'permohonan_baru', permohonan_id: 'u1', status: 'pending', attempts: 0, created_at: '2026-12-28T10:00:00Z', ...x });

function tiruan(antrean, { gagalKirim = false } = {}) {
  const surat = [];
  const balas = (b, status = 200) => ({ ok: status < 300, status, json: async () => b, text: async () => JSON.stringify(b) });
  const fetch = async (url, o = {}) => {
    const u = new URL(url);
    if (u.host === 'login.microsoftonline.com') return balas({ access_token: 'tok' });
    if (u.host === 'graph.microsoft.com') {
      if (gagalKirim) return balas('ditolak', 403);
      surat.push(JSON.parse(o.body).message); return balas({}, 202);
    }
    if (u.pathname.endsWith('/permohonan')) return balas([p]);
    const id = u.searchParams.get('id')?.slice(3), status = u.searchParams.get('status')?.slice(3);
    const kena = antrean.filter((r) => (!id || String(r.id) === id) && (!status || r.status === status));
    if (o.method === 'PATCH') kena.forEach((r) => Object.assign(r, JSON.parse(o.body)));
    return balas(kena.map((r) => ({ ...r })));
  };
  return { fetch, surat, antrean };
}

test('susunPesan: penerima, tembusan tanpa dobel, isi di-escape, link tolak', () => {
  const m = susunPesan('permohonan_baru', p, { appUrl: 'https://app/', cc: ['hr@t.id', 'bos@t.id'] });
  assert.deepEqual(m.toRecipients.map((r) => r.emailAddress.address), ['bos@t.id']);
  assert.deepEqual(m.ccRecipients.map((r) => r.emailAddress.address), ['hr@t.id', 'ani@t.id']);
  assert.ok(!m.body.content.includes('<a href=x>'));
  assert.ok(m.body.content.includes('https://app/?action=reject&amp;id=u1'));
  const t = susunPesan('permohonan_diproses', { ...p, status: 'Rejected' }, { appUrl: 'https://app/' });
  assert.equal(t.toRecipients[0].emailAddress.address, 'ani@t.id');
  assert.match(t.subject, /DITOLAK/);
  assert.equal(susunPesan('permohonan_baru', { ...p, email_atasan: '' }, { appUrl: 'x' }), null);
});

test('antrean: terkirim sekali, dipanggil ulang tidak mengirim dobel', async () => {
  const t = tiruan([baris(1)]);
  assert.deepEqual(await prosesAntrean({ fetch: t.fetch, env, sekarang }), { konfigurasi: true, terkirim: 1, gagal: 0 });
  await prosesAntrean({ fetch: t.fetch, env, sekarang });
  assert.equal(t.surat.length, 1);
  assert.equal(t.antrean[0].status, 'sent');
});

test('antrean: belum dikonfigurasi dibiarkan; kedaluwarsa tidak dikirim; mode uji hanya ke satu alamat', async () => {
  const a = tiruan([baris(1)]);
  assert.equal((await prosesAntrean({ fetch: a.fetch, env: { ...env, GRAPH_CLIENT_SECRET: '' }, sekarang })).konfigurasi, false);
  assert.equal(a.antrean[0].status, 'pending');
  const b = tiruan([baris(1, { created_at: '2026-12-20T00:00:00Z' }), baris(2)]);
  await prosesAntrean({ fetch: b.fetch, env: { ...env, EMAIL_UJI_KE: 'uji@t.id' }, sekarang });
  assert.equal(b.antrean[0].status, 'failed');
  assert.equal(b.surat.length, 1);
  assert.deepEqual(b.surat[0].toRecipients, [{ emailAddress: { address: 'uji@t.id' } }]);
  assert.deepEqual(b.surat[0].ccRecipients, []);
});

test('antrean: gagal kirim dicoba lagi, menyerah setelah 5 kali', async () => {
  const t = tiruan([baris(1)], { gagalKirim: true });
  await prosesAntrean({ fetch: t.fetch, env, sekarang });
  assert.equal(t.antrean[0].status, 'pending');
  assert.match(t.antrean[0].error, /sendMail 403/);
  for (let i = 0; i < 4; i++) await prosesAntrean({ fetch: t.fetch, env, sekarang });
  assert.equal(t.antrean[0].status, 'failed');
  assert.equal(t.antrean[0].attempts, 5);
});
