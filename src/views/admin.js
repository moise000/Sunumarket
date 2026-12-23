import { html, raw, esc, formatDateTime } from '../lib/html.js';
import { takeFlash } from '../lib/security.js';
import { getSettings } from '../lib/settings.js';
import { db } from '../db.js';
import { config } from '../config.js';
import { svgIcon } from './icons.js';

export const csrf = (ctx) => html`<input type="hidden" name="_csrf" value="${ctx.session?.csrf || ''}">`;
export const ico = (name) => svgIcon(name);

const NAV = [
  { group: null, items: [{ key: 'dashboard', label: 'Tableau de bord', href: '/admin', icon: 'fa-gauge-high' }] },
  { group: 'Ventes', items: [
    { key: 'orders', label: 'Commandes', href: '/admin/commandes', icon: 'fa-cart-shopping', badge: "SELECT COUNT(*) FROM orders WHERE status = 'new'" },
    { key: 'customers', label: 'Clients', href: '/admin/clients', icon: 'fa-users' },
    { key: 'delivery_people', label: 'Livreurs', href: '/admin/livreurs', icon: 'fa-truck' },
    { key: 'zones', label: 'Zones de livraison', href: '/admin/zones-livraison', icon: 'fa-map-pin' },
  ] },
  { group: 'Catalogue', items: [
    { key: 'products', label: 'Produits', href: '/admin/produits', icon: 'fa-box' },
    { key: 'packs', label: 'Packs', href: '/admin/packs', icon: 'fa-gift' },
    { key: 'categories', label: 'Catégories', href: '/admin/categories', icon: 'fa-tags' },
    { key: 'stock', label: 'Stock', href: '/admin/stock', icon: 'fa-warehouse', badge: "SELECT COUNT(*) FROM products WHERE kind = 'product' AND published = 1 AND stock <= low_stock" },
    { key: 'import', label: 'Import CSV', href: '/admin/import-produits', icon: 'fa-upload', role: 'admin' },
    { key: 'photos', label: 'Photos en lot', href: '/admin/photos-lot', icon: 'fa-images', role: 'admin' },
    { key: 'coupons', label: 'Codes promo', href: '/admin/promotions', icon: 'fa-percent' },
  ] },
  { group: 'Pilotage', items: [
    { key: 'messages', label: 'Messages', href: '/admin/messages', icon: 'fa-envelope', badge: "SELECT COUNT(*) FROM contact_messages WHERE status = 'new'" },
    { key: 'stats', label: 'Statistiques', href: '/admin/statistiques', icon: 'fa-chart-line' },
    { key: 'settings', label: 'Paramètres', href: '/admin/parametres', icon: 'fa-gear', role: 'admin' },
    { key: 'users', label: 'Utilisateurs', href: '/admin/utilisateurs', icon: 'fa-user-shield', role: 'admin' },
    { key: 'system', label: 'Système et sauvegardes', href: '/admin/systeme', icon: 'fa-download', role: 'admin' },
    { key: 'journal', label: 'Journal de sécurité', href: '/admin/journal', icon: 'fa-shield', role: 'admin' },
  ] },
];

export function adminLayout(ctx, { title, active = '', body, actions = '', status }) {
  const s = getSettings();
  const flash = takeFlash(ctx);
  const unread = db.value('SELECT COUNT(*) FROM notifications WHERE is_read = 0');
  const nav = NAV.map((g) => html`
    <div class="sb__group">
      ${g.group ? html`<p class="sb__title">${g.group}</p>` : ''}
      <ul>${g.items.filter((i) => !i.role || i.role === ctx.admin.role).map((i) => {
        const n = i.badge ? db.value(i.badge) : 0;
        return html`<li><a class="sb__link ${active === i.key ? 'is-active' : ''}" href="${i.href}" ${active === i.key ? raw('aria-current="page"') : ''}>${ico(i.icon)}<span>${i.label}</span>${n ? html`<b class="sb__badge" aria-label="${n} nouveau(x)">${n}</b>` : ''}</a></li>`;
      })}</ul>
    </div>`);
  return '<!doctype html>\n' + html`
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex, nofollow">
  <title>${title} — Administration ${s.site_name}</title>
  <link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" href="/img/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/img/apple-touch-icon.png">
  <link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Sora:wght@600;700;800&display=swap">
  <link rel="stylesheet" href="/css/base.css?v=${config.assetVersion}">
  <link rel="stylesheet" href="/css/admin.css?v=${config.assetVersion}">
</head>
<body class="adm">
  <a class="skip-link" href="#main">Aller au contenu</a>
  <div class="adm__shell">
    <aside class="sb" id="sidebar" aria-label="Menu d’administration">
      <a class="sb__brand" href="/admin"><img class="brand__logo" src="${s.logo || '/img/favicon.svg'}" alt="" width="44" height="44"><span><strong>${s.site_name}</strong><small>Administration</small></span></a>
      <nav>${nav}</nav>
      <div class="sb__foot"><a href="/" target="_blank" rel="noopener">${ico('fa-arrow-up-right-from-square')} Voir le site</a></div>
    </aside>
    <div class="adm__main">
      <header class="top">
        <button class="top__burger" type="button" aria-controls="sidebar" aria-expanded="false" aria-label="Ouvrir le menu"><span></span><span></span><span></span></button>
        <h1 class="top__title">${title}</h1>
        <div class="top__right">
          <button type="button" class="top__bell top__snd" id="snd" aria-pressed="false" aria-label="Son des alertes : désactivé" title="Son des alertes">${ico('fa-volume-high')}</button>
          <a class="top__bell" href="/admin/notifications" aria-label="Notifications${unread ? ` (${unread} non lues)` : ''}">${ico('fa-bell')}${unread ? html`<b>${unread > 99 ? '99+' : unread}</b>` : ''}</a>
          <details class="top__user"><summary><span class="avatar" aria-hidden="true">${(ctx.admin.name || ctx.admin.email)[0].toUpperCase()}</span><span class="top__name">${ctx.admin.name}</span></summary>
            <div class="top__menu"><p>${ctx.admin.email}<br><small>${ctx.admin.role === 'admin' ? 'Administrateur' : 'Éditeur'}</small></p>
              <a href="/admin/compte">${ico('fa-key')} Mon compte</a>
              <form method="post" action="/admin/deconnexion">${csrf(ctx)}<button type="submit">${ico('fa-right-from-bracket')} Se déconnecter</button></form></div></details>
        </div>
      </header>
      <main id="main" class="adm__content" tabindex="-1">
        ${flash ? html`<div class="alert alert--${flash.t === 'error' ? 'error' : 'success'}" role="${flash.t === 'error' ? 'alert' : 'status'}"><span>${flash.m}</span></div>` : ''}
        ${actions ? html`<div class="adm__actions">${actions}</div>` : ''}
        ${body}
      </main>
    </div>
  </div>
  <div class="sb__scrim" hidden></div>
  <script src="/js/base.js?v=${config.assetVersion}" defer></script>
  <script src="/js/admin.js?v=${config.assetVersion}" defer></script>
</body>
</html>`;
}

export const pill = (text, kind = 'neutral') => html`<span class="pill pill--${kind}">${text}</span>`;

/** Graphique à barres en HTML/CSS (léger, responsive, lisible au clavier et aux lecteurs d'écran via le tableau associé). */
export function barChart(data, { label = '' } = {}) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const every = Math.ceil(data.length / 8);
  return html`<div class="chart" role="img" aria-label="${label}">${data.map((d, i) => html`
    <div class="chart__col" title="${d.label} : ${d.value}"><span class="chart__val">${d.value || ''}</span><span class="chart__bar" style="height:${Math.max(d.value ? 3 : 0, Math.round((d.value / max) * 100))}%"></span><span class="chart__lab">${i % every === 0 ? (d.short ?? d.label) : ''}</span></div>`)}</div>`;
}

export function pagination({ page, pages, path, query = {} }) {
  if (pages <= 1) return '';
  const href = (n) => {
    const qs = new URLSearchParams(Object.entries({ ...query, page: n > 1 ? n : '' }).filter(([, v]) => v !== '' && v != null));
    return `${path}${qs.size ? '?' + qs : ''}`;
  };
  const nums = [...new Set([1, 2, page - 1, page, page + 1, pages - 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  const out = []; let prev = 0;
  for (const n of nums) {
    if (n - prev > 1) out.push(html`<span class="pagination__gap" aria-hidden="true">…</span>`);
    out.push(n === page ? html`<span class="pagination__item is-current" aria-current="page">${n}</span>` : html`<a class="pagination__item" href="${href(n)}" aria-label="Page ${n}">${n}</a>`);
    prev = n;
  }
  return html`<nav class="pagination" aria-label="Pagination">${page > 1 ? html`<a class="pagination__item" href="${href(page - 1)}" rel="prev" aria-label="Page précédente">‹</a>` : ''}${out}${page < pages ? html`<a class="pagination__item" href="${href(page + 1)}" rel="next" aria-label="Page suivante">›</a>` : ''}</nav>`;
}
