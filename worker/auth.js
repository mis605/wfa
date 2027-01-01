// Password (PBKDF2-SHA256) dan token sesi, hanya WebCrypto (jalan di Workers & Node).
const ITERASI = 100000; // batas maksimum PBKDF2 di Workers; tersimpan per hash agar bisa diubah
const ALFABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // tanpa karakter mirip

const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
const dariHex = (s) => new Uint8Array(s.match(/../g).map((x) => parseInt(x, 16)));

async function turunkan(password, salt, iterasi) {
  const kunci = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iterasi }, kunci, 256));
}

export async function buatHash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `${ITERASI}$${hex(salt)}$${await turunkan(password, salt, ITERASI)}`;
}

export async function cocok(password, tersimpan) {
  const [iterasi, salt, hash] = String(tersimpan).split('$');
  const h = await turunkan(password, dariHex(salt), Number(iterasi));
  let beda = h.length ^ hash.length;
  for (let i = 0; i < h.length; i++) beda |= h.charCodeAt(i) ^ hash.charCodeAt(i);
  return beda === 0;
}

export const buatPassword = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(12)), (n) => ALFABET[n % ALFABET.length]).join('');
export const buatToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const sidik = async (token) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
