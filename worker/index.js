import { WorkerMailer } from 'worker-mailer';
import { jalankan, bersihkan, Tolak } from './api.js';
import { prosesAntrean, pengirim } from './email.js';

const smtp = (env) => (surat) => WorkerMailer.send({
  host: env.SMTP_HOST, port: Number(env.SMTP_PORT),
  secure: Number(env.SMTP_PORT) === 465, startTls: Number(env.SMTP_PORT) !== 465,
  credentials: { username: env.SMTP_USER, password: env.SMTP_PASS }, authType: ['plain', 'login'],
}, { from: env.SMTP_USER, to: surat.to, cc: surat.cc, subject: surat.subject, html: surat.html });

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data ?? null), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
const cookie = (nilai, umur) => `sesi=${nilai}; Path=/; HttpOnly; Secure; SameSite=Strict${umur === undefined ? '' : `; Max-Age=${umur}`}`;

export default {
  // Jadwal (wrangler.jsonc): kirim ulang email yang gagal dan buang data kedaluwarsa.
  async scheduled(_event, env) {
    await bersihkan(env.DB);
    await prosesAntrean({ db: env.DB, env, appUrl: env.APP_URL, kirim: pengirim(env, { smtp: smtp(env), fetch: (...a) => fetch(...a) }) });
  },
  async fetch(request, env, ec) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    // Content-Type JSON wajib: form lintas situs tidak bisa memanggil API.
    if (request.method !== 'POST' || !request.headers.get('Content-Type')?.startsWith('application/json')) return json({ error: 'Permintaan tidak valid.' }, 400);
    try {
      const nama = url.pathname.slice(5);
      const args = (await request.json()) ?? {};
      const token = /(?:^|;\s*)sesi=([0-9a-f]{64})/.exec(request.headers.get('Cookie') ?? '')?.[1];
      const kirim = pengirim(env, { smtp: smtp(env), fetch: (...a) => fetch(...a) });
      const appUrl = env.APP_URL || `${url.origin}/`;
      const ctx = {
        db: env.DB, kirim, appUrl,
        ip: request.headers.get('CF-Connecting-IP') ?? '',
        tunggu: (p) => ec.waitUntil(p),
        kirimAntrean: () => ec.waitUntil(prosesAntrean({ db: env.DB, env, appUrl, kirim })
          .catch((e) => console.error('email:', e))),
      };
      const hasil = await jalankan(ctx, nama, args, token);
      if (nama === 'login') {
        const { token: baru, ...sisa } = hasil;
        // "ingat saya" tidak dicentang: cookie hilang saat browser ditutup
        return json(sisa, 200, { 'Set-Cookie': cookie(baru, args.ingat === false ? undefined : 30 * 86400) });
      }
      if (nama === 'logout') return json(null, 200, { 'Set-Cookie': cookie('', 0) });
      return json(hasil);
    } catch (e) {
      if (e instanceof Tolak) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Kesalahan server. Coba lagi.' }, 500);
    }
  },
};
