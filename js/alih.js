// Alamat lama (GitHub Pages) hanya mengalihkan ke aplikasi di Cloudflare; query & hash ikut terbawa.
if (location.hostname.endsWith('github.io')) {
  location.replace('https://wfa.helpdesk-it-82e.workers.dev/' + (location.pathname.endsWith('panduan-attendhq.html') ? 'panduan-attendhq.html' : '') + location.search + location.hash);
}
