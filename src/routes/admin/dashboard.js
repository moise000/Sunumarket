import { html, formatDate, formatDateTime, truncate } from '../../lib/html.js';
import { db } from '../../db.js';
import { adminLayout, barChart, ico, pill } from '../../views/admin.js';
import { ORDER_STATUS, ORDER_TONE } from '../../lib/constants.js';
import { fcfa, paymentMethods } from '../../lib/shop.js';
import { getSettings, phoneList } from '../../lib/settings.js';

const daysBack = (n) => { const out = []; for (let i = n - 1; i >= 0; i--) out.push(new Date(Date.now() - i * 864e5).toISOString().slice(0, 10)); return out; };
const fmtDay = (d) => `${d.slice(8)}/${d.slice(5, 7)}`;
const stat = (label, value, icon, href, tone = '') => html`<a class="stat ${tone}" href="${href}"><span class="stat__icon">${ico(icon)}</span><span class="stat__value">${value}</span><span class="stat__label">${label}</span></a>`;
const n = (sql, ...a) => db.value(sql, ...a) || 0;
const SALES = "status <> 'cancelled'";

function series(days, sql) {
  const list = daysBack(days);
  const m = new Map(db.all(sql, list[0]).map((r) => [r.day, r.n]));
  return list.map((d) => ({ label: fmtDay(d), value: m.get(d) || 0 }));
}

function launchChecklist(ctx) {
  const st = getSettings();
  const items = [
    ['Ajouter vos produits', n("SELECT COUNT(*) FROM products WHERE kind = 'product' AND published = 1") > 0, '/admin/import-produits', 'Importez un fichier CSV ou ajoutez-les un par un.'],
    ['Créer vos zones de livraison et leurs frais', n('SELECT COUNT(*) FROM delivery_zones WHERE active = 1') > 0, '/admin/zones-livraison', 'Sans zone, personne ne peut commander.'],
    ['Renseigner le téléphone et le WhatsApp de la boutique', !!(phoneList(st).length && st.whatsapp), '/admin/parametres', 'Affichés dans l’en-tête, le pied de page et la page Contact.'],
    ['Configurer le paiement Wave / Orange Money', (st.enable_wave === '1' && st.wave_number) || (st.enable_om === '1' && st.om_number) ? true : false, '/admin/parametres', 'Numéro et nom du titulaire, affichés au client.'],
    ['Ajouter votre logo', !!st.logo, '/admin/parametres', 'Facultatif mais recommandé.'],
    ['Compléter mentions légales et conditions de vente', !/Exemple|à compléter|\[/i.test(String(st.legal_notice || '')) && String(st.legal_notice || '').length > 80, '/admin/parametres', 'Nom de l’entreprise, NINEA, adresse.'],
    ['Activer la double authentification (2FA)', !!db.value('SELECT totp_enabled FROM admins WHERE id = ?', ctx.admin.id), '/admin/compte', 'Protège l’administration contre le vol de mot de passe.'],
  ];
  const left = items.filter((i) => !i[1]);
  if (!left.length) return '';
  return html`<section class="panel launch"><h2>Pour ouvrir la boutique <small class="muted">${items.length - left.length} sur ${items.length} faits</small></h2>
    <ul class="list">${items.map(([label, done, href, hint]) => html`<li><span>${done ? pill('Fait', 'success') : pill('À faire', 'accent')} <strong>${label}</strong><br><small class="muted">${hint}</small></span>${done ? '' : html`<a class="btn btn--ghost btn--sm" href="${href}">Ouvrir</a>`}</li>`)}</ul></section>`;
}

export function dashboard(ctx) {
  const today = new Date().toISOString().slice(0, 10);
  const sales14 = series(14, `SELECT substr(created_at,1,10) AS day, SUM(total) AS n FROM orders WHERE ${SALES} AND substr(created_at,1,10) >= ? GROUP BY day`);
  const recent = db.all('SELECT id, code, customer_name, total, status, created_at FROM orders ORDER BY id DESC LIMIT 6');
  const low = db.all("SELECT id, name, unit_label, stock, low_stock FROM products WHERE kind = 'product' AND published = 1 AND stock <= low_stock ORDER BY stock, name LIMIT 6");
  const top = db.all(`SELECT oi.name, SUM(oi.qty) AS q FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.${SALES} AND substr(o.created_at,1,10) >= ? GROUP BY oi.name ORDER BY q DESC LIMIT 5`, daysBack(30)[0]);
  const pending = n("SELECT COUNT(*) FROM orders WHERE status = 'new'");
  const body = html`
  ${launchChecklist(ctx)}
  ${paymentMethods().length < 2 ? html`<div class="alert alert--info" role="status"><span>Le paiement Wave / Orange Money n’est pas encore actif : les clients ne voient que « paiement à la livraison ». <a href="/admin/parametres">Renseignez vos numéros et cochez « Accepter Wave » / « Accepter Orange Money »</a> (section Paiement).</span></div>` : ''}
  <section class="stats" aria-label="Chiffres clés">
    ${stat('Commandes à confirmer', pending, 'fa-cart-shopping', '/admin/commandes?statut=new', pending ? 'stat--alert' : '')}
    ${stat('Commandes aujourd’hui', n("SELECT COUNT(*) FROM orders WHERE substr(created_at,1,10) = ?", today), 'fa-box', `/admin/commandes`)}
    ${stat('Ventes du jour', fcfa(n(`SELECT SUM(total) FROM orders WHERE ${SALES} AND substr(created_at,1,10) = ?`, today)), 'fa-chart-line', '/admin/statistiques')}
    ${stat('Ventes des 30 jours', fcfa(n(`SELECT SUM(total) FROM orders WHERE ${SALES} AND substr(created_at,1,10) >= ?`, daysBack(30)[0])), 'fa-chart-line', '/admin/statistiques')}
    ${stat('En livraison', n("SELECT COUNT(*) FROM orders WHERE status = 'out_for_delivery'"), 'fa-truck', '/admin/commandes?statut=out_for_delivery')}
    ${stat('Produits en stock bas', n("SELECT COUNT(*) FROM products WHERE kind = 'product' AND published = 1 AND stock <= low_stock"), 'fa-warehouse', '/admin/stock', low.length ? 'stat--alert' : '')}
    ${stat('Produits en ligne', n("SELECT COUNT(*) FROM products WHERE published = 1"), 'fa-box', '/admin/produits')}
    ${stat('Messages non lus', n("SELECT COUNT(*) FROM contact_messages WHERE status = 'new'"), 'fa-envelope', '/admin/messages')}
  </section>
  <div class="dash-grid">
    <section class="panel"><h2>Ventes des 14 derniers jours (FCFA)</h2>${sales14.some((d) => d.value) ? barChart(sales14, { label: 'Ventes par jour en FCFA' }) : html`<p class="empty-note">Aucune vente pour le moment.</p>`}</section>
    <section class="panel"><h2>Dernières commandes</h2>${recent.length ? html`<ul class="list">${recent.map((o) => html`<li><a href="/admin/commandes/${o.id}">${o.code} — ${o.customer_name}<br><small class="muted">${formatDateTime(o.created_at)} · ${fcfa(o.total)}</small></a>${pill(ORDER_STATUS[o.status], ORDER_TONE[o.status])}</li>`)}</ul>` : html`<p class="muted">Aucune commande.</p>`}</section>
    <section class="panel"><h2>Stock à réapprovisionner</h2>${low.length ? html`<ul class="list">${low.map((p) => html`<li><a href="/admin/produits/${p.id}">${p.name}<br><small class="muted">${p.unit_label}</small></a>${p.stock <= 0 ? pill('Rupture', 'danger') : pill(`${p.stock} restant(s)`, 'accent')}</li>`)}</ul>` : html`<p class="muted">Tous les stocks sont suffisants.</p>`}</section>
    <section class="panel"><h2>Produits les plus vendus (30 jours)</h2>${top.length ? html`<table class="table table--simple"><tbody>${top.map((t) => html`<tr><td>${truncate(t.name, 50)}</td><td class="num">${t.q} vendu(s)</td></tr>`)}</tbody></table>` : html`<p class="muted">Pas encore de données.</p>`}</section>
  </div>
  <section class="panel"><h2>Actions rapides</h2><div class="quick">
    <a class="btn btn--primary btn--sm" href="/admin/produits/nouveau">${ico('fa-plus')} Produit</a><a class="btn btn--ghost btn--sm" href="/admin/packs/nouveau">${ico('fa-plus')} Pack</a>
    <a class="btn btn--ghost btn--sm" href="/admin/promotions/nouveau">${ico('fa-plus')} Code promo</a><a class="btn btn--ghost btn--sm" href="/admin/zones-livraison/nouveau">${ico('fa-plus')} Zone</a></div></section>`;
  ctx.html(adminLayout(ctx, { title: `Bonjour, ${ctx.admin.name}`, active: 'dashboard', body }));
}

export function statsPage(ctx) {
  const days = [7, 30, 90].includes(Number(ctx.query.jours)) ? Number(ctx.query.jours) : 30;
  const list = daysBack(days); const from = list[0];
  const sales = series(days, `SELECT substr(created_at,1,10) AS day, SUM(total) AS n FROM orders WHERE ${SALES} AND substr(created_at,1,10) >= ? GROUP BY day`);
  const orders = series(days, `SELECT substr(created_at,1,10) AS day, COUNT(*) AS n FROM orders WHERE ${SALES} AND substr(created_at,1,10) >= ? GROUP BY day`);
  const revenue = n(`SELECT SUM(total) FROM orders WHERE ${SALES} AND substr(created_at,1,10) >= ?`, from);
  const count = n(`SELECT COUNT(*) FROM orders WHERE ${SALES} AND substr(created_at,1,10) >= ?`, from);
  const cancelled = n("SELECT COUNT(*) FROM orders WHERE status = 'cancelled' AND substr(created_at,1,10) >= ?", from);
  const customers = n(`SELECT COUNT(DISTINCT phone) FROM orders WHERE ${SALES} AND substr(created_at,1,10) >= ?`, from);
  const visitors = n('SELECT COUNT(DISTINCT day || visitor) FROM page_views WHERE day >= ?', from);
  const byZone = db.all(`SELECT zone_name AS label, COUNT(*) AS c, SUM(total) AS t FROM orders WHERE ${SALES} AND substr(created_at,1,10) >= ? GROUP BY zone_name ORDER BY t DESC LIMIT 8`, from);
  const byPay = db.all(`SELECT payment_method AS label, COUNT(*) AS c, SUM(total) AS t FROM orders WHERE ${SALES} AND substr(created_at,1,10) >= ? GROUP BY payment_method ORDER BY t DESC`, from);
  const top = db.all(`SELECT oi.name AS label, SUM(oi.qty) AS q, SUM(oi.line_total) AS t FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.${SALES} AND substr(o.created_at,1,10) >= ? GROUP BY oi.name ORDER BY t DESC LIMIT 10`, from);
  const payLabel = { cod: 'À la livraison', wave: 'Wave', orange_money: 'Orange Money' };
  const tbl = (title, rows, cols) => html`<section class="panel"><h2>${title}</h2>${rows.length ? html`<table class="table table--simple"><tbody>${rows.map((r) => html`<tr>${cols(r)}</tr>`)}</tbody></table>` : html`<p class="muted">Pas encore de données.</p>`}</section>`;
  const body = html`
  <nav class="chips" aria-label="Période">${[7, 30, 90].map((d) => html`<a class="chip ${d === days ? 'is-active' : ''}" href="/admin/statistiques?jours=${d}">${d} jours</a>`)}</nav>
  <section class="stats">
    <div class="stat"><span class="stat__icon">${ico('fa-chart-line')}</span><span class="stat__value">${fcfa(revenue)}</span><span class="stat__label">Chiffre d’affaires</span></div>
    <div class="stat"><span class="stat__icon">${ico('fa-cart-shopping')}</span><span class="stat__value">${count}</span><span class="stat__label">Commandes</span></div>
    <div class="stat"><span class="stat__icon">${ico('fa-box')}</span><span class="stat__value">${count ? fcfa(Math.round(revenue / count)) : '—'}</span><span class="stat__label">Panier moyen</span></div>
    <div class="stat"><span class="stat__icon">${ico('fa-users')}</span><span class="stat__value">${customers}</span><span class="stat__label">Clients distincts</span></div>
    <div class="stat"><span class="stat__icon">${ico('fa-circle-exclamation')}</span><span class="stat__value">${cancelled}</span><span class="stat__label">Commandes annulées</span></div>
    <div class="stat"><span class="stat__icon">${ico('fa-eye')}</span><span class="stat__value">${visitors}</span><span class="stat__label">Visiteurs (uniques par jour)</span></div>
  </section>
  <section class="panel"><h2>Chiffre d’affaires par jour (FCFA)</h2>${sales.some((d) => d.value) ? barChart(sales, { label: 'Ventes par jour' }) : html`<p class="empty-note">Aucune vente sur la période.</p>`}</section>
  <section class="panel"><h2>Commandes par jour</h2>${barChart(orders, { label: 'Commandes par jour' })}</section>
  <div class="dash-grid">
    ${tbl('Produits les plus vendus', top, (r) => html`<td>${truncate(r.label, 45)}</td><td class="num">${r.q} u.</td><td class="num">${fcfa(r.t)}</td>`)}
    ${tbl('Ventes par zone', byZone, (r) => html`<td>${r.label || '—'}</td><td class="num">${r.c} cmd.</td><td class="num">${fcfa(r.t)}</td>`)}
    ${tbl('Modes de paiement', byPay, (r) => html`<td>${payLabel[r.label] || r.label}</td><td class="num">${r.c} cmd.</td><td class="num">${fcfa(r.t)}</td>`)}
  </div>
  <p class="muted">Les ventes excluent les commandes annulées. Les visites sont anonymes (aucune adresse IP conservée).</p>`;
  ctx.html(adminLayout(ctx, { title: 'Statistiques', active: 'stats', body }));
}
