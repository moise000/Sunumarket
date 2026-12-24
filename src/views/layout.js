import { html, raw, jsonLd } from '../lib/html.js';
import { config } from '../config.js';
import { db } from '../db.js';
import { getSettings, phoneList } from '../lib/settings.js';
import { takeFlash } from '../lib/security.js';
import { cartCount } from '../lib/shop.js';
import { ico, alertBox } from './ui.js';

export const absoluteUrl = (p = '/') => new URL(p, config.appUrl).toString();

/** Logo : le logo large de la marque par défaut ; un logo envoyé depuis l'admin remplace l'ensemble (image + nom). */
const brandMark = (s, h) => (s.logo
  ? html`<img src="${s.logo}" alt="" width="${h}" height="${h}"><span>${s.site_name}</span>`
  : html`<picture><source srcset="/img/sunumarket-sm.webp 360w, /img/sunumarket.webp 720w" sizes="${Math.round(h * 3.07)}px" type="image/webp"><img class="brand__wide" src="/img/sunumarket-sm.png" srcset="/img/sunumarket-sm.png 360w, /img/sunumarket.png 720w" sizes="${Math.round(h * 3.07)}px" alt="${s.site_name}" width="${Math.round(h * 3.07)}" height="${h}" decoding="async"></picture>`);

const NAV = [
  { label: 'Boutique', href: '/boutique' },
  { label: 'Promotions', href: '/promotions' },
  { label: 'Packs', href: '/packs' },
  { label: 'Livraison', href: '/livraison' },
  { label: 'Suivre ma commande', href: '/suivi' },
];
const isActive = (path, href) => path === href || path.startsWith(href + '/');

export function layout(ctx, { title, description = '', body, canonical, image, noindex = false, jsonld, activeNav = '' }) {
  const s = getSettings();
  const flash = takeFlash(ctx);
  const count = cartCount(ctx);
  const cats = db.all('SELECT name, slug, emoji FROM categories WHERE published = 1 ORDER BY sort_order, name');
  const full = title ? `${title} — ${s.site_name}` : `${s.site_name} — ${s.slogan}`;
  const desc = description || s.slogan;
  const url = absoluteUrl(canonical || ctx.path);
  const phones = phoneList(s);
  const wa = s.whatsapp ? `https://wa.me/${s.whatsapp}` : '';
  return '<!doctype html>\n' + html`
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${full}</title>
  <meta name="description" content="${desc}">
  <meta name="theme-color" content="#0e6a09">
  ${noindex ? html`<meta name="robots" content="noindex, nofollow">` : html`<link rel="canonical" href="${url}">`}
  <meta property="og:type" content="website"><meta property="og:site_name" content="${s.site_name}"><meta property="og:title" content="${full}"><meta property="og:description" content="${desc}"><meta property="og:url" content="${url}">
  <meta property="og:image" content="${image || absoluteUrl('/img/og.jpg')}">${image ? '' : html`<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">`}
  <link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" href="/img/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/img/apple-touch-icon.png"><link rel="manifest" href="/manifest.webmanifest">
  <link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="preconnect" href="https://res.cloudinary.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Sora:wght@600;700;800&display=swap" media="print" data-async-css><noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Sora:wght@600;700;800&display=swap"></noscript>
  <link rel="stylesheet" href="/css/base.css?v=${config.assetVersion}"><link rel="stylesheet" href="/css/shop.css?v=${config.assetVersion}">
  ${jsonld ? html`<script type="application/ld+json">${jsonLd(jsonld)}</script>` : ''}
</head>
<body>
  <a class="skip-link" href="#main">Aller au contenu</a>
  ${s.show_demo_banner === '1' ? html`<div class="demo-banner">Catalogue de démonstration — les produits et prix sont fictifs.</div>` : ''}
  <div class="topbar"><div class="container topbar__in"><span>${ico('fa-truck')} Livraison à domicile partout dans nos zones</span><span class="topbar__mid">Paiement à la livraison, Wave ou Orange Money</span><span class="topbar__r">${phones.length ? html`<a href="${phones[0].href}">${ico('fa-phone')} ${phones[0].show}</a>${phones[1] ? html` <span class="topbar__more">· <a href="${phones[1].href}">${phones[1].show}</a></span>` : ''}` : html`<a href="/suivi">Suivre ma commande</a>`}</span></div></div>
  <header class="hdr" id="header">
    <div class="container hdr__row">
      <button class="hdr__burger" type="button" aria-controls="drawer" aria-expanded="false" aria-label="Ouvrir le menu"><span></span><span></span><span></span></button>
      <a class="brand ${s.logo ? '' : 'brand--wide'}" href="/" aria-label="${s.site_name} — accueil">${brandMark(s, 44)}</a>
      <form class="search" method="get" action="/boutique" role="search" data-search>
        <label class="sr-only" for="q">Rechercher un produit</label>
        <input class="search__input" id="q" type="search" name="q" value="${ctx.path === '/boutique' ? ctx.query.q || '' : ''}" placeholder="Rechercher : riz, huile, lait…" maxlength="60" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="q-list" aria-autocomplete="list">
        <button class="search__btn" type="submit" aria-label="Rechercher">${ico('fa-magnifying-glass')}</button>
        <ul class="search__list" id="q-list" role="listbox" hidden></ul>
      </form>
      <a class="cart-link" href="/panier" aria-label="Panier${count ? `, ${count} article(s)` : ' vide'}">${ico('fa-cart-shopping')}<span class="cart-link__txt">Panier</span><b class="cart-link__count" data-cart-count ${count ? '' : raw('hidden')}>${count}</b></a>
    </div>
    <nav class="hdr__nav" aria-label="Navigation principale"><div class="container"><ul>
      ${NAV.map((n) => html`<li><a class="${isActive(ctx.path, n.href) || activeNav === n.href ? 'is-active' : ''}" href="${n.href}">${n.label}</a></li>`)}
    </ul></div></nav>
  </header>
  <div class="drawer" id="drawer" hidden>
    <div class="drawer__panel"><p class="drawer__title">Rayons</p>
      <ul>${cats.map((c) => html`<li><a href="/categorie/${c.slug}"><span aria-hidden="true">${c.emoji}</span> ${c.name}</a></li>`)}</ul>
      <p class="drawer__title">Infos</p>
      <ul>${NAV.map((n) => html`<li><a href="${n.href}">${n.label}</a></li>`)}<li><a href="/contact">Contact</a></li></ul>
    </div><button class="drawer__scrim" type="button" aria-label="Fermer le menu"></button>
  </div>
  <main id="main" tabindex="-1">
    ${flash ? html`<div class="container flash">${alertBox(flash.t === 'error' ? 'error' : 'success', flash.m)}</div>` : ''}
    ${body}
  </main>
  <footer class="ftr">
    <div class="container ftr__grid">
      <div><a class="brand brand--light ${s.logo ? '' : 'brand--wide brand--card'}" href="/" aria-label="${s.site_name} — accueil">${brandMark(s, 48)}</a><p>${s.slogan}</p>
        ${s.hours ? html`<p class="muted-l">${ico('fa-truck')} ${s.hours}</p>` : ''}
        <ul class="paybadges" aria-label="Modes de paiement acceptés"><li>À la livraison</li><li>Wave</li><li>Orange Money</li></ul></div>
      <div><h2>Rayons</h2><ul>${cats.slice(0, 7).map((c) => html`<li><a href="/categorie/${c.slug}">${c.name}</a></li>`)}</ul></div>
      <div><h2>Aide</h2><ul><li><a href="/livraison">Livraison et paiement</a></li><li><a href="/suivi">Suivre ma commande</a></li><li><a href="/contact">Nous contacter</a></li><li><a href="/conditions-de-vente">Conditions de vente</a></li></ul></div>
      <div><h2>Contact</h2><ul>
        ${phones.map((p) => html`<li><a href="${p.href}">${ico('fa-phone')} ${p.show}</a></li>`)}
        ${wa ? html`<li><a href="${wa}" target="_blank" rel="noopener">WhatsApp</a></li>` : ''}
        ${s.email ? html`<li><a href="mailto:${s.email}">${s.email}</a></li>` : ''}
        ${s.address ? html`<li>${s.address}</li>` : ''}
        ${[['facebook', 'Facebook'], ['instagram', 'Instagram'], ['tiktok', 'TikTok']].filter(([k]) => s[k]).map(([k, l]) => html`<li><a href="${s[k]}" target="_blank" rel="noopener noreferrer">${l}</a></li>`)}
        ${!phones.length && !wa && !s.email && !s.address ? html`<li><a href="/contact">Formulaire de contact</a></li>` : ''}
      </ul></div>
    </div>
    <div class="container ftr__bottom"><span>© ${new Date().getFullYear()} ${s.site_name}. Paiement sécurisé à la livraison, Wave ou Orange Money.</span><span><a href="/mentions-legales">Mentions légales</a> · <a href="/confidentialite">Confidentialité</a> · <a href="/plan-du-site">Plan du site</a></span></div>
    <p class="container ftr__credit">Site conçu et réalisé par <strong>Moussa Doumbouya</strong> · <a href="tel:+221777362590">77 736 25 90</a> · <a href="https://wa.me/221777362590" target="_blank" rel="noopener">WhatsApp</a></p>
  </footer>
  <div class="toast" role="status" aria-live="polite" hidden></div>
  ${wa ? html`<a class="wa-fab" href="${wa}" target="_blank" rel="noopener" aria-label="Commander ou poser une question sur WhatsApp">${ico('fa-phone-volume')}<span>WhatsApp</span></a>` : ''}
  <script src="/js/base.js?v=${config.assetVersion}" defer></script><script src="/js/shop.js?v=${config.assetVersion}" defer></script>
</body>
</html>`;
}

export function errorPage(ctx, { status, title, message }) {
  return layout(ctx, {
    title: `${status} — ${title}`, noindex: true,
    body: html`<section class="container err"><p class="err__code">${status}</p><h1>${title}</h1><p class="lead">${message || (status === 404 ? 'Cette page n’existe pas ou a été déplacée.' : 'Une erreur est survenue.')}</p><p><a class="btn btn--primary" href="/boutique">Retour à la boutique</a> <a class="btn btn--ghost" href="/">Accueil</a></p></section>`,
  });
}
