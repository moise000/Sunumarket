import fs from 'node:fs';
import path from 'node:path';
import { html, raw, slugify, formatDateTime } from '../../lib/html.js';
import { db } from '../../db.js';
import { config } from '../../config.js';
import { HttpError } from '../../lib/http.js';
import { setFlash, audit } from '../../lib/security.js';
import { adminLayout, csrf, ico, pill } from '../../views/admin.js';
import { ORDER_STATUS, PAYMENT_METHODS } from '../../lib/constants.js';
import { searchClause } from '../../lib/adminsearch.js';
import { runBackup, listBackups, systemInfo, isBackupName } from '../../lib/maintenance.js';

const mb = (n) => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(2)} Go` : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);
const dur = (s) => (s >= 86400 ? `${Math.floor(s / 86400)} j ${Math.floor((s % 86400) / 3600)} h` : s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 60)} min`);

// ───────────── Système et sauvegardes ─────────────
export function systemPage(ctx) {
  const i = systemInfo(); const backups = listBackups();
  const ok = i.quick === 'ok' && i.fk === 0;
  const last = backups[0];
  const body = html`
  <section class="stats" aria-label="État du système">
    <article class="stat"><p class="stat__label">Base de données</p><p class="stat__value">${ok ? 'Saine' : 'À vérifier'}</p><p class="stat__sub">${ok ? 'Intégrité et liens contrôlés' : `${i.quick} · ${i.fk} anomalie(s)`}</p></article>
    <article class="stat"><p class="stat__label">Dernière sauvegarde</p><p class="stat__value">${last ? last.at.slice(5, 16) : '—'}</p><p class="stat__sub">${last ? `${backups.length} conservée(s)` : 'Aucune pour l’instant'}</p></article>
    <article class="stat"><p class="stat__label">Disque utilisé</p><p class="stat__value">${mb(i.dbSize + i.uploadsSize + i.backupsSize)}</p><p class="stat__sub">Base ${mb(i.dbSize)} · images ${mb(i.uploadsSize)}</p></article>
    <article class="stat"><p class="stat__label">En ligne depuis</p><p class="stat__value">${dur(i.uptime)}</p><p class="stat__sub">Node ${i.node} · ${mb(i.rss)} de mémoire</p></article>
  </section>
  <div class="panel"><div class="panel__head"><h2>Sauvegardes</h2>
    <form method="post" action="/admin/systeme/sauvegarde" data-loading>${csrf(ctx)}<button class="btn btn--primary btn--sm" type="submit"><span class="btn__label">${ico('fa-download')} Sauvegarder maintenant</span><span class="btn__spinner" aria-hidden="true"></span></button></form></div>
    <p class="muted">Une sauvegarde complète (commandes, clients, produits, images) est créée automatiquement chaque jour ; les 14 dernières sont conservées. <strong>Téléchargez-en une régulièrement et gardez-la hors du serveur</strong> (ordinateur, Google Drive…) : c’est votre assurance si l’hébergement tombe.</p>
    <div class="table-wrap"><table class="table table--cards"><thead><tr><th>Date (UTC)</th><th>Taille</th><th>Téléchargement</th></tr></thead><tbody>
      ${backups.length ? backups.map((b) => html`<tr><td data-label="Date">${b.at}</td><td data-label="Taille">${mb(b.size)}</td><td data-label="Téléchargement">${b.hasDb ? html`<a class="btn btn--ghost btn--sm" href="/admin/systeme/sauvegardes/${b.name}/base">${ico('fa-download')} Base de données</a>` : '—'}</td></tr>`) : html`<tr><td colspan="3" class="muted">Aucune sauvegarde pour l’instant. La première sera créée automatiquement dans quelques minutes.</td></tr>`}
    </tbody></table></div></div>
  <div class="panel"><h2>Chiffres</h2><dl class="kv"><dt>Produits</dt><dd>${i.products}</dd><dt>Commandes</dt><dd>${i.orders}</dd><dt>Clients (numéros distincts)</dt><dd>${i.customers}</dd><dt>Contrôle d’intégrité</dt><dd>${pill(ok ? 'OK' : 'À vérifier', ok ? 'success' : 'danger')}</dd></dl>
    <p class="field__help">Adresse de supervision pour votre hébergeur ou un moniteur gratuit (UptimeRobot…) : <code>/sante</code></p></div>`;
  ctx.html(adminLayout(ctx, { title: 'Système et sauvegardes', active: 'system', body }));
}

export async function backupNow(ctx) {
  try { const n = await runBackup(); setFlash(ctx, 'success', `Sauvegarde créée (${n}).`); } catch (e) { setFlash(ctx, 'error', `Sauvegarde impossible : ${e.message}`); }
  ctx.redirect('/admin/systeme');
}

export async function backupDownload(ctx) {
  const name = String(ctx.params.name || '');
  if (!isBackupName(name)) throw new HttpError(404);
  const file = path.join(config.backupDir, name, 'marche.db');
  if (!fs.existsSync(file)) throw new HttpError(404);
  audit(ctx, 'Sauvegarde téléchargée', name);
  await ctx.file(file, { type: 'application/octet-stream', download: `sunumarket-${name}.db`, cache: 'no-store' });
}

// ───────────── Export CSV (Excel français : séparateur « ; », UTF-8 avec BOM) ─────────────
const cell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = `'${s}`; // neutralise les formules (injection CSV)
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows) => '\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
const sendCsv = (ctx, name, rows) => { audit(ctx, 'Export CSV', name); ctx.send(200, csv(rows), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' }); };
const like = (s) => `%${s.replace(/[\\%_]/g, '\\$&')}%`;

export function exportOrders(ctx) {
  const st = Object.hasOwn(ORDER_STATUS, ctx.query.statut) ? ctx.query.statut : '';
  const q = String(ctx.query.q || '').trim().slice(0, 60);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(ctx.query.du || '') ? ctx.query.du : ''; const to = /^\d{4}-\d{2}-\d{2}$/.test(ctx.query.au || '') ? ctx.query.au : '';
  const w = []; const a = [];
  if (st) { w.push('o.status = ?'); a.push(st); }
  if (q) { const c = searchClause({ from: 'orders', idExpr: 'orders.id', cols: ['code', 'customer_name', 'phone', 'payment_ref'], q }); w.push(c.sql.replace('orders.id', 'o.id')); a.push(...c.args); }
  if (from) { w.push('date(o.created_at) >= ?'); a.push(from); } if (to) { w.push('date(o.created_at) <= ?'); a.push(to); }
  const rows = db.all(`SELECT o.*, d.name AS driver FROM orders o LEFT JOIN delivery_people d ON d.id = o.delivery_person_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY o.id DESC LIMIT 50000`, ...a);
  sendCsv(ctx, `commandes-${new Date().toISOString().slice(0, 10)}.csv`, [
    ['Code', 'Date (UTC)', 'Statut', 'Client', 'Téléphone', 'Adresse', 'Zone', 'Sous-total', 'Remise', 'Code promo', 'Livraison', 'Total', 'Paiement', 'État du paiement', 'Référence paiement', 'Livreur'],
    ...rows.map((o) => [o.code, o.created_at, ORDER_STATUS[o.status], o.customer_name, o.phone, o.address, o.zone_name, o.subtotal, o.discount, o.coupon_code, o.delivery_fee, o.total, PAYMENT_METHODS[o.payment_method], { pending: 'En attente', paid: 'Payé', refunded: 'Remboursé' }[o.payment_status], o.payment_ref, o.driver])]);
}

export function exportCustomers(ctx) {
  const rows = db.all(`SELECT phone, (SELECT customer_name FROM orders x WHERE x.phone = o.phone ORDER BY id DESC LIMIT 1) AS name, COUNT(*) AS n,
    COALESCE(SUM(CASE WHEN status <> 'cancelled' THEN total END), 0) AS spent, MAX(created_at) AS last FROM orders o GROUP BY phone ORDER BY last DESC LIMIT 50000`);
  sendCsv(ctx, `clients-${new Date().toISOString().slice(0, 10)}.csv`, [['Téléphone', 'Nom', 'Commandes', 'Total dépensé (FCFA, hors annulées)', 'Dernière commande'], ...rows.map((r) => [r.phone, r.name, r.n, r.spent, r.last])]);
}

// ───────────── Import du catalogue (CSV) ─────────────
function parseCsv(text) {
  text = text.replace(/^\ufeff/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else f += c;
  }
  row.push(f); if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}
const strip = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const ALIAS = { nom: 'name', name: 'name', produit: 'name', categorie: 'category', rayon: 'category', category: 'category', prix: 'price', price: 'price', prix_promo: 'promo', promo: 'promo', prix_promotionnel: 'promo', unite: 'unit', conditionnement: 'unit', unit: 'unit', marque: 'brand', brand: 'brand', reference: 'sku', ref: 'sku', sku: 'sku', code: 'sku', stock: 'stock', quantite: 'stock', description: 'description', publie: 'published', visible: 'published', vedette: 'featured', en_vedette: 'featured' };
const money = (v) => { const d = String(v ?? '').replace(/[^\d]/g, ''); return d === '' ? null : Number(d); };
const yes = (v) => /^(1|oui|yes|o|y|true|vrai|x)$/i.test(String(v).trim());
const no = (v) => /^(0|non|no|n|false|faux)$/i.test(String(v).trim());

export function importPage(ctx, result) {
  const body = html`
  ${result ? html`<div class="panel"><h2>Résultat de l’import</h2>
    <div class="alert ${result.errors.length ? 'alert--info' : 'alert--success'}" role="status"><span><strong>${result.created}</strong> produit(s) créé(s), <strong>${result.updated}</strong> mis à jour, <strong>${result.errors.length}</strong> ligne(s) ignorée(s)${result.newCats.length ? html`. Rayons créés : ${result.newCats.join(', ')}` : ''}.</span></div>
    ${result.errors.length ? html`<ul class="list">${result.errors.slice(0, 60).map((e) => html`<li><span>Ligne ${e.line} — ${e.msg}</span></li>`)}</ul>${result.errors.length > 60 ? html`<p class="muted">… et ${result.errors.length - 60} autre(s).</p>` : ''}` : ''}
    <p><a class="btn btn--primary btn--sm" href="/admin/produits">Voir les produits</a></p></div>` : ''}
  <div class="panel adm-form"><h2>Importer un catalogue (CSV)</h2>
    <ol class="steps-help"><li><a href="/admin/import-produits/modele.csv">Téléchargez le modèle</a> et ouvrez-le dans Excel ou Google Sheets.</li>
      <li>Remplissez une ligne par produit (colonnes <strong>nom</strong> et <strong>prix</strong> obligatoires). Un produit déjà présent (même référence, sinon même nom) est mis à jour.</li>
      <li>Enregistrez en <strong>CSV</strong> (UTF-8, séparateur « ; » ou « , ») puis envoyez-le ici. <strong>Donnez une référence unique à chaque produit</strong> (ex. RIZ-001) : elle sert ensuite à nommer les photos. Pas de photos pour l’instant ? Ce n’est pas grave : le produit s’affiche avec l’emoji de son rayon, puis vous ajoutez les photos <a href=\"/admin/photos-lot\">en lot</a>.</li></ol>
    <form method="post" action="/admin/import-produits" enctype="multipart/form-data" data-loading>${csrf(ctx)}
      <div class="field"><label class="field__label" for="imp">Fichier CSV (2 Mo maximum, 2 000 lignes)</label><input class="input" id="imp" type="file" name="file" accept=".csv,text/csv" required></div>
      <button class="btn btn--primary" type="submit"><span class="btn__label">${ico('fa-upload')} Importer</span><span class="btn__spinner" aria-hidden="true"></span></button></form></div>`;
  ctx.html(adminLayout(ctx, { title: 'Import du catalogue', active: 'import', body }));
}

export function importTemplate(ctx) {
  const cats = db.all('SELECT name FROM categories ORDER BY sort_order, name LIMIT 12').map((c) => c.name);
  const names = cats.length ? cats : ['Riz, céréales et pâtes', 'Huiles, sucre et épicerie'];
  const ex = [['Riz brisé parfumé 5 kg', 1500, '', 'Sac 5 kg', 'Thaï Gold', 'RIZ-001', 40, 'Riz brisé parfumé de qualité supérieure.'], ['Huile végétale 5 L', 2990, 2690, 'Bouteille 5 L', '', 'HUI-001', 25, ''], ['Sucre en poudre 1 kg', 750, '', 'Paquet 1 kg', '', 'SUC-001', 60, '']];
  sendCsv(ctx, 'modele-catalogue.csv', [
    ['nom', 'categorie', 'prix', 'prix_promo', 'unite', 'marque', 'reference', 'stock', 'description', 'publie'],
    ...names.map((c, i) => { const e = ex[i % ex.length]; return [`Produit exemple ${i + 1}`, c, e[1], e[2], e[3], e[4], `${String(c).slice(0, 3).toUpperCase().replace(/[^A-Z]/g, 'X')}-${String(i + 1).padStart(3, '0')}`, e[6], e[7], 'oui']; })]);
}

export function importSubmit(ctx) {
  const file = ctx.files?.find((f) => f.field === 'file' && f.data?.length);
  if (!file) throw new HttpError(400, 'Choisissez un fichier CSV.');
  if (file.data.length > 2 * 1024 * 1024) throw new HttpError(413, 'Fichier trop volumineux (2 Mo maximum).');
  const rows = parseCsv(file.data.toString('utf8'));
  if (rows.length < 2) throw new HttpError(400, 'Le fichier est vide ou ne contient que l’en-tête.');
  if (rows.length > 2001) throw new HttpError(400, 'Trop de lignes : 2 000 produits maximum par import.');
  const cols = rows[0].map((h) => ALIAS[strip(h)] || null);
  if (!cols.includes('name') || !cols.includes('price')) throw new HttpError(400, 'Colonnes « nom » et « prix » introuvables dans la première ligne.');
  const res = { created: 0, updated: 0, errors: [], newCats: [] };
  const cats = new Map(db.all('SELECT id, name FROM categories').map((c) => [strip(c.name), c.id]));
  db.tx(() => {
    rows.slice(1).forEach((r, idx) => {
      const line = idx + 2; const v = {};
      cols.forEach((k, i) => { if (k) v[k] = String(r[i] ?? '').trim(); });
      const err = (msg) => res.errors.push({ line, msg });
      if (!v.name) return err('nom manquant');
      if (v.name.length > 120) return err('nom trop long (120 caractères maximum)');
      const price = money(v.price); if (price == null) return err('prix manquant ou invalide');
      if (price > 100_000_000) return err('prix irréaliste');
      const promo = v.promo ? money(v.promo) : null; if (v.promo && (promo == null || promo >= price)) return err('prix promo invalide (doit être inférieur au prix)');
      const stock = v.stock === undefined || v.stock === '' ? null : money(v.stock); if (v.stock && stock == null) return err('stock invalide');
      let catId = null;
      if (v.category) {
        const key = strip(v.category);
        catId = cats.get(key);
        if (!catId) { catId = db.run('INSERT INTO categories (name, slug, sort_order) VALUES (?,?,?)', v.category.slice(0, 80), `${slugify(v.category) || 'rayon'}-${cats.size + 1}`, 100 + cats.size).id; cats.set(key, catId); res.newCats.push(v.category); }
      }
      const published = no(v.published || '') ? 0 : 1;
      const featured = yes(v.featured || '') ? 1 : 0;
      const existing = (v.sku && db.get("SELECT id, stock FROM products WHERE sku = ? AND kind = 'product'", v.sku)) || db.get("SELECT id, stock FROM products WHERE lower(name) = lower(?) AND kind = 'product'", v.name);
      if (existing) {
        db.run(`UPDATE products SET name = ?, category_id = COALESCE(?, category_id), price = ?, promo_price = ?, unit_label = ?, brand = ?, sku = CASE WHEN ? <> '' THEN ? ELSE sku END,
          description = CASE WHEN ? <> '' THEN ? ELSE description END, published = ?, featured = ?, is_demo = 0, updated_at = datetime('now') WHERE id = ?`,
          v.name, catId, price, promo, v.unit || '', v.brand || '', v.sku || '', v.sku || '', v.description || '', (v.description || '').slice(0, 5000), published, featured, existing.id);
        if (stock != null && stock !== existing.stock) { db.run('UPDATE products SET stock = ? WHERE id = ?', stock, existing.id); db.run('INSERT INTO stock_movements (product_id, delta, reason) VALUES (?,?,?)', existing.id, stock - existing.stock, 'Import CSV'); }
        res.updated++;
      } else {
        let slug = slugify(v.name) || 'produit'; let n = 2; const base = slug;
        while (db.get('SELECT 1 FROM products WHERE slug = ?', slug)) slug = `${base}-${n++}`;
        const p = db.run('INSERT INTO products (kind, name, slug, category_id, brand, unit_label, description, price, promo_price, stock, sku, published, featured) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
          'product', v.name, slug, catId, v.brand || '', v.unit || '', (v.description || '').slice(0, 5000), price, promo, stock ?? 0, v.sku || '', published, featured);
        if (stock) db.run('INSERT INTO stock_movements (product_id, delta, reason) VALUES (?,?,?)', p.id, stock, 'Import CSV');
        res.created++;
      }
    });
  });
  audit(ctx, 'Import catalogue', `${res.created} créés, ${res.updated} mis à jour, ${res.errors.length} ignorés`);
  importPage(ctx, res);
}
void raw; void formatDateTime;
