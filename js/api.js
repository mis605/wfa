// Panggil API Worker (same-origin; sesi di cookie HttpOnly).
export async function api(nama, args = {}) {
  const r = await fetch(`/api/${nama}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(data?.error || `Gagal menghubungi server (${r.status}).`), { status: r.status });
  return data;
}
