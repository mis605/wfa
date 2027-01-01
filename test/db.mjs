// D1 tiruan di atas node:sqlite (hanya bagian API D1 yang dipakai worker).
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync(new URL('../d1/schema.sql', import.meta.url), 'utf8'));
  const stmt = (sql, v = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...v) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...v) }),
    run: async () => { db.prepare(sql).run(...v); },
  });
  return { raw: db, prepare: (sql) => stmt(sql), batch: async (list) => { for (const s of list) await s.run(); } };
}
