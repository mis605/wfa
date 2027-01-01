// Password awal satu akun (biasanya mis; akun lain dibuat dari Admin MIS).
//   node scripts/akun-d1.mjs <email> <file-password-di-luar-repo> > <file.sql>
//   npx wrangler d1 execute wfa-db --remote --file=<file.sql>
import { writeFileSync } from 'node:fs';
import { buatHash, buatPassword } from '../worker/auth.js';

const [email, file] = process.argv.slice(2);
if (!/^[a-z0-9._-]+@gos\.co\.id$/.test(email || '') || !file) throw new Error('Pemakaian: node scripts/akun-d1.mjs <email@gos.co.id> <file-password>');
const password = buatPassword();
writeFileSync(file, `${email}\t${password}\n`, { mode: 0o600, flag: 'wx' });
console.log(`INSERT INTO akun (email, hash, wajib_ganti) VALUES ('${email}', '${await buatHash(password)}', 1)
ON CONFLICT (email) DO UPDATE SET hash = excluded.hash, wajib_ganti = 1;
DELETE FROM sesi WHERE email = '${email}';`);
