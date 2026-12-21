import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });

export const raw = new DatabaseSync(config.dbFile);
raw.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`);

/** node:sqlite refuse undefined et les booléens : on normalise tous les paramètres. */
function norm(params) {
  return params.map((v) => {
    if (v === undefined) return null;
    if (v === true) return 1;
    if (v === false) return 0;
    return v;
  });
}

const cache = new Map();
function stmt(sql) {
  let s = cache.get(sql);
  if (!s) {
    s = raw.prepare(sql);
    cache.set(sql, s);
  }
  return s;
}

/** Les lignes renvoyées par node:sqlite ont un prototype null : on les copie en objets simples. */
const plain = (row) => (row ? { ...row } : undefined);

export const db = {
  all: (sql, ...params) => stmt(sql).all(...norm(params)).map(plain),
  get: (sql, ...params) => plain(stmt(sql).get(...norm(params))),
  value: (sql, ...params) => {
    const row = stmt(sql).get(...norm(params));
    return row ? Object.values(row)[0] : undefined;
  },
  run: (sql, ...params) => {
    const r = stmt(sql).run(...norm(params));
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
  },
  exec: (sql) => raw.exec(sql),
  /** Exécute fn dans une transaction ; annule tout en cas d'erreur. */
  tx(fn) {
    raw.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      raw.exec('COMMIT');
      return result;
    } catch (err) {
      raw.exec('ROLLBACK');
      throw err;
    }
  },
};

/** Applique les migrations SQL (src/migrations/*.sql) non encore exécutées, dans l'ordre. */
export function migrate({ quiet = false } = {}) {
  raw.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  const done = new Set(db.all('SELECT name FROM schema_migrations').map((r) => r.name));
  const files = fs.readdirSync(config.migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  let applied = 0;
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = fs.readFileSync(path.join(config.migrationsDir, file), 'utf8');
    db.tx(() => {
      raw.exec(sql);
      db.run('INSERT INTO schema_migrations (name) VALUES (?)', file);
    });
    applied++;
    if (!quiet) console.log(`[migration] ${file} appliquée`);
  }
  return applied;
}

export function closeDb() {
  try { raw.exec('PRAGMA wal_checkpoint(TRUNCATE)'); raw.close(); } catch { /* déjà fermée */ }
}
