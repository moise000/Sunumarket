import { db } from '../db.js';
import { PRODUCT_FROM, VISIBLE } from './shop.js';

/** Normalise : minuscules, sans accents, œ→oe, ponctuation → espaces. */
export const norm = (s) => String(s ?? '').toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** Racine très simple : retire le pluriel (« œufs » → « oeuf », « tomates » → « tomate »). */
const stem = (w) => (w.length > 3 ? w.replace(/(s|x)$/, '') : w);
const words = (s) => norm(s).split(' ').filter(Boolean).map(stem);

function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); best = Math.min(best, cur[j]); }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

let cache = { sig: '', rows: [] };
function index() {
  const sig = db.get(`SELECT COUNT(*) AS n, MAX(p.updated_at) AS u, SUM(p.published) AS s, (SELECT COUNT(*) || MAX(updated_at) || SUM(published) FROM categories) AS c FROM products p`);
  const key = `${sig.n}|${sig.u}|${sig.s}|${sig.c}`;
  if (cache.sig !== key) {
    const rows = db.all(`SELECT p.id, p.name, p.brand, p.unit_label, p.description, c.name AS cat FROM ${PRODUCT_FROM} WHERE ${VISIBLE}`);
    cache = { sig: key, rows: rows.map((r) => ({ id: r.id, nameN: norm(r.name), name: words(r.name), brand: words(r.brand), cat: words(r.cat), desc: words(`${r.unit_label} ${r.description}`) })) };
  }
  return cache.rows;
}

function score(row, tokens, fuzzy) {
  let total = 0;
  for (const t of tokens) {
    let best = 0;
    const hit = (list, pre, sub, fz = 2) => {
      for (const w of list) {
        if (w === t) return pre + 3;
        if (w.startsWith(t)) return pre;
        if (t.length >= 3 && w.includes(t)) return sub;
        if (fuzzy && t.length >= 4 && lev(t, w, t.length > 6 ? 2 : 1) <= (t.length > 6 ? 2 : 1)) return fz;
      }
      return 0;
    };
    best = Math.max(hit(row.name, 10, 5, 10), hit(row.brand, 7, 3, 9), hit(row.cat, 5, 2), hit(row.desc, 2, 1));
    if (!best) return 0;
    total += best;
  }
  if (row.nameN.startsWith(tokens.join(' '))) total += 8;
  return total;
}

/** Recherche multi-mots (tous les mots doivent correspondre), sans accents ni pluriels, avec tolérance aux fautes en dernier recours. */
export function search(q, limit = 300) {
  const tokens = words(String(q).slice(0, 60));
  if (!tokens.length) return [];
  const rows = index();
  for (const fuzzy of [false, true]) {
    const out = [];
    for (const r of rows) { const s = score(r, tokens, fuzzy); if (s) out.push({ id: r.id, score: s }); }
    if (out.length) {
      out.sort((a, b) => b.score - a.score || a.id - b.id);
      // Si des produits correspondent par leur nom ou leur marque, on écarte ceux qui ne correspondent que par leur rayon/description.
      const strong = out[0].score >= 10 * tokens.length ? out.filter((r) => r.score >= 9 * tokens.length) : out;
      return strong.slice(0, limit);
    }
  }
  return [];
}
