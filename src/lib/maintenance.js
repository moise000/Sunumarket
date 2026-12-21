/** Exploitation : sauvegardes, nettoyage périodique, état du système. */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from '../config.js';
import { db, raw } from '../db.js';
import { purgeExpiredSessions, rateCleanup } from './security.js';

const run = promisify(execFile);
const KEEP = Math.max(3, Number(process.env.BACKUP_KEEP || 14));
const EVERY_H = Math.max(1, Number(process.env.BACKUP_EVERY_HOURS || 24));
const NAME_RE = /^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}$/;
export const isBackupName = (n) => NAME_RE.test(String(n));

const dirSize = (d) => { let n = 0; try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); n += e.isDirectory() ? dirSize(p) : fs.statSync(p).size; } } catch { /* absent */ } return n; };

export function listBackups() {
  if (!fs.existsSync(config.backupDir)) return [];
  return fs.readdirSync(config.backupDir).filter(isBackupName).sort().reverse().map((name) => {
    const dir = path.join(config.backupDir, name);
    return { name, at: name.replace(/^(\d{4}-\d{2}-\d{2})-(\d{2})-(\d{2})-(\d{2})$/, '$1 $2:$3:$4'), size: dirSize(dir), hasDb: fs.existsSync(path.join(dir, 'marche.db')) };
  });
}

let running = false;
/** Sauvegarde cohérente (VACUUM INTO) + archive des fichiers téléversés ; conserve les KEEP dernières. */
export async function runBackup() {
  if (running) throw new Error('Une sauvegarde est déjà en cours.');
  running = true;
  try {
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    const dir = path.join(config.backupDir, stamp);
    fs.mkdirSync(dir, { recursive: true });
    raw.exec(`VACUUM INTO '${path.join(dir, 'marche.db').replace(/'/g, "''")}'`);
    for (const [label, src] of [['uploads', config.uploadDir], ['private', config.privateDir]]) {
      if (!fs.existsSync(src) || !fs.readdirSync(src).length) continue;
      try { await run('tar', ['-czf', path.join(dir, `${label}.tar.gz`), '-C', src, '.']); }
      catch { fs.cpSync(src, path.join(dir, label), { recursive: true }); }
    }
    for (const old of listBackups().slice(KEEP)) fs.rmSync(path.join(config.backupDir, old.name), { recursive: true, force: true });
    return stamp;
  } finally { running = false; }
}

/** Nettoyage : données techniques anciennes, statistiques de la base, journal WAL. */
export function maintenanceTick() {
  purgeExpiredSessions(); rateCleanup();
  db.run("DELETE FROM audit_log WHERE created_at < datetime('now', '-365 days')");
  db.run("DELETE FROM page_views WHERE day < date('now', '-400 days')");
  db.run("DELETE FROM stat_events WHERE day < date('now', '-400 days')");
  db.run("DELETE FROM notifications WHERE is_read = 1 AND created_at < datetime('now', '-120 days')");
  db.run("DELETE FROM contact_messages WHERE status = 'archived' AND created_at < datetime('now', '-730 days')");
  try { raw.exec('PRAGMA optimize; PRAGMA wal_checkpoint(PASSIVE)'); } catch { /* occupé : au prochain tour */ }
}

export function startMaintenance(log = console) {
  const tick = async () => {
    try { maintenanceTick(); } catch (e) { log.error('[maintenance]', e.message); }
    try {
      const last = listBackups()[0];
      const age = last ? Date.now() - Date.parse(last.at.replace(' ', 'T') + 'Z') : Infinity;
      if (age > EVERY_H * 3600_000) log.log(`[sauvegarde] créée : ${await runBackup()}`);
    } catch (e) { log.error('[sauvegarde] échec :', e.message); }
  };
  setTimeout(tick, 30_000).unref();                 // peu après le démarrage
  const t = setInterval(tick, 3600_000); t.unref(); // puis toutes les heures
  return t;
}

export function systemInfo() {
  const mem = process.memoryUsage();
  const count = (sql) => db.value(sql);
  return {
    node: process.version, uptime: process.uptime(), rss: mem.rss, heap: mem.heapUsed,
    dbSize: fs.existsSync(config.dbFile) ? fs.statSync(config.dbFile).size : 0,
    uploadsSize: dirSize(config.uploadDir), backupsSize: dirSize(config.backupDir),
    products: count('SELECT COUNT(*) FROM products'), orders: count('SELECT COUNT(*) FROM orders'), customers: count('SELECT COUNT(DISTINCT phone) FROM orders'),
    quick: (() => { try { return raw.prepare('PRAGMA quick_check').all().map((r) => Object.values(r)[0]).join(', '); } catch (e) { return e.message; } })(),
    fk: (() => { try { return raw.prepare('PRAGMA foreign_key_check').all().length; } catch { return -1; } })(),
  };
}
