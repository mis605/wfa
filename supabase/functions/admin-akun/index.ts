// Edge Function: MIS membuat / mereset akun login karyawan dari halaman admin.
// Hanya superuser (dicek di database dengan token pemanggil). Kunci service_role tetap di server.
// Body: { email }  -> akun dibuat bila belum ada, direset bila sudah ada. Password acak dikembalikan SEKALI.
const URL_ = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const SVC = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const DOMAIN = '@gos.co.id';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const svc = { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' };

const ALFABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // tanpa karakter mirip
function buatPassword() {
  const r = crypto.getRandomValues(new Uint32Array(12));
  return Array.from(r, (n) => ALFABET[n % ALFABET.length]).join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const auth = req.headers.get('Authorization') ?? '';
    const caller = { apikey: ANON, Authorization: auth, 'Content-Type': 'application/json' };

    const su = await fetch(`${URL_}/rest/v1/rpc/is_superuser`, { method: 'POST', headers: caller, body: '{}' });
    if (!su.ok || (await su.json()) !== true) return json({ error: 'Hanya superuser.' }, 403);
    const me = await (await fetch(`${URL_}/auth/v1/user`, { headers: caller })).json();

    const { email: raw } = await req.json();
    const email = String(raw ?? '').trim().toLowerCase();
    if (!email.endsWith(DOMAIN)) return json({ error: `Hanya email ${DOMAIN}.` }, 400);

    const kar = await (await fetch(
      `${URL_}/rest/v1/karyawan?select=nrk&aktif=eq.true&email=eq.${encodeURIComponent(email)}`, { headers: svc })).json();
    if (!Array.isArray(kar) || kar.length === 0) return json({ error: 'Email tidak terdaftar sebagai karyawan aktif.' }, 400);

    // ponytail: daftar akun diambil sekali (maks 1000); cukup untuk puluhan karyawan.
    const list = await (await fetch(`${URL_}/auth/v1/admin/users?per_page=1000`, { headers: svc })).json();
    const ada = (list.users ?? []).find((u: { email: string }) => u.email === email);

    const password = buatPassword();
    // email_confirm juga saat reset: akun yang sempat didaftarkan pihak lain (belum terkonfirmasi) tetap bisa login
    const body = JSON.stringify({ password, user_metadata: { wajib_ganti: true }, email_confirm: true, ...(ada ? {} : { email }) });
    const r = ada
      ? await fetch(`${URL_}/auth/v1/admin/users/${ada.id}`, { method: 'PUT', headers: svc, body })
      : await fetch(`${URL_}/auth/v1/admin/users`, { method: 'POST', headers: svc, body });
    if (!r.ok) {
      console.error('admin-akun: gagal simpan akun', r.status, await r.text());
      return json({ error: 'Gagal menyimpan akun. Coba lagi atau hubungi pengembang.' }, 502);
    }

    const hasil = ada ? 'direset' : 'dibuat';
    if (ada) await fetch(`${URL_}/rest/v1/rpc/cabut_sesi`, { method: 'POST', headers: svc, body: JSON.stringify({ p_email: email }) });
    const audit = await fetch(`${URL_}/rest/v1/riwayat_perubahan`, {
      method: 'POST', headers: svc,
      body: JSON.stringify({ oleh: me.email ?? 'tidak diketahui', tabel: 'auth.users', aksi: 'akun', kunci: email, detail: { hasil } }),
    });
    if (!audit.ok) console.error('admin-akun: audit gagal ditulis', audit.status, await audit.text());
    return json({ email, password, hasil });
  } catch (e) {
    console.error('admin-akun:', e);
    return json({ error: 'Kesalahan server. Coba lagi.' }, 500);
  }
});
