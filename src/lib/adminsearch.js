import { db } from '../db.js';
import { norm } from './search.js';

/**
 * Recherche « tolérante » pour l'administration : sans accents ni majuscules, œ=oe, plusieurs mots (tous requis),
 * et numéros de téléphone avec espaces, points ou +221. Retourne une condition SQL prête à l'emploi.
 *   const c = searchClause({ from: 'orders', idExpr: 'orders.id', cols: ['code', 'customer_name', 'phone'], q });
 *   where.push(c.sql); args.push(...c.args);
 */
export function searchClause({ from, idExpr, cols, q, baseWhere = '' }) {
  const text = norm(q); const tokens = text.split(' ').filter(Boolean);
  let digits = String(q).replace(/[\s.\-+()]/g, '');
  const phoneLike = /^\d{3,}$/.test(digits);
  if (phoneLike && digits.length > 3 && digits.startsWith('221')) digits = digits.slice(3);
  const hay = cols.map((c) => `COALESCE(${c}, '')`).join(" || ' ' || ");
  const rows = db.all(`SELECT ${idExpr} AS id, (${hay}) AS h FROM ${from} ${baseWhere ? 'WHERE ' + baseWhere : ''} LIMIT 200000`);
  const ids = [];
  for (const r of rows) {
    const h = norm(r.h);
    if (tokens.every((t) => h.includes(t)) || (phoneLike && String(r.h).replace(/\D/g, '').includes(digits))) { ids.push(r.id); if (ids.length >= 20000) break; }
  }
  return { sql: `${idExpr} IN (SELECT value FROM json_each(?))`, args: [JSON.stringify(ids)] };
}
