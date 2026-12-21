import { db } from '../db.js';
import { visitorHash } from './security.js';

const BOT_RE = /bot|crawl|spider|slurp|headless|preview|facebookexternalhit|whatsapp|curl|wget|python|node-fetch|undici|lighthouse|monitor|uptime/i;
const today = () => new Date().toISOString().slice(0, 10);

/** Enregistre une page vue anonyme (hash quotidien salé, aucune IP stockée). Ignore robots et administrateurs connectés. */
export function recordView(ctx) {
  const ua = String(ctx.headers['user-agent'] || '');
  if (!ua || BOT_RE.test(ua) || ctx.admin || ctx.headers.dnt === '1') return;
  try {
    db.run(
      'INSERT INTO page_views (path, entity_type, entity_id, visitor, day) VALUES (?,?,?,?,?)',
      ctx.path.slice(0, 200), ctx.state.entityType || '', ctx.state.entityId ?? null, visitorHash(ctx.ip, ua), today(),
    );
  } catch (err) {
    console.error('[stats] échec', err.message);
  }
}

/** Compte un événement métier : download, contribution, participation, newsletter, contact. */
export function recordEvent(type, entityId = null) {
  try { db.run('INSERT INTO stat_events (type, entity_id, day) VALUES (?,?,?)', type, entityId, today()); } catch { /* non bloquant */ }
}

export function notify(type, title, body = '', link = '') {
  try { db.run('INSERT INTO notifications (type, title, body, link) VALUES (?,?,?,?)', type, title, body.slice(0, 300), link); } catch { /* non bloquant */ }
}
