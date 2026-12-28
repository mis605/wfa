// Edge Function: kirim email yang mengantre di email_outbox. Dipanggil aplikasi setelah pengajuan / penolakan.
// Hanya karyawan aktif yang login. Tidak menerima isi atau alamat dari pemanggil: semuanya dari database.
// Secrets (Dashboard -> Edge Functions -> Secrets; JANGAN di git):
//   GRAPH_TENANT_ID, GRAPH_CLIENT_ID, GRAPH_CLIENT_SECRET, GRAPH_SENDER
//   opsional: EMAIL_UJI_KE (mode uji), EMAIL_CC, APP_URL
import { prosesAntrean } from './kirim.mjs';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const env = Deno.env.toObject();
    const me = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/me_aktif`, {
      method: 'POST', body: '{}',
      headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: req.headers.get('Authorization') ?? '', 'Content-Type': 'application/json' },
    });
    if (!me.ok || (await me.json()) !== true) return json({ error: 'Harus login sebagai karyawan aktif.' }, 403);
    return json(await prosesAntrean({ fetch, env }));
  } catch (e) {
    console.error('kirim-email:', e);
    return json({ error: 'Gagal mengirim email.' }, 500);
  }
});
