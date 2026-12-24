import { html, raw, esc, slugify, sanitizeHtml, formatDateTime, todayISO, truncate } from '../lib/html.js';
import { db } from '../db.js';
import { config } from '../config.js';
import { HttpError } from '../lib/http.js';
import { setFlash, limitForm, publicFormToken, checkPublicFormToken, grantOrderAccess, hasOrderAccess } from '../lib/security.js';
import { getSettings, phoneList } from '../lib/settings.js';
import { validate, str } from '../lib/validate.js';
import { ORDER_STATUS, ORDER_STEPS, PAYMENT_METHODS } from '../lib/constants.js';
import { fcfa, priceOf, PRODUCT_SELECT, PRODUCT_FROM, VISIBLE, readCart, writeCart, cartLines, checkCoupon, deliveryFee, paymentMethods, createOrder, ShopError } from '../lib/shop.js';
import { imgUrl } from '../lib/media.js';
import { search } from '../lib/search.js';
import { layout, absoluteUrl } from '../views/layout.js';
import { ico, pic, stepper, productCard, addForm, priceBlock, stockBadge, pagination, crumbs, alertBox, sectionHead } from '../views/ui.js';

const PER_PAGE = 24;
const like = (q) => `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
const safeBack = (b, fallback = '/panier') => (/^\/(?!\/)[\w\-./?=&%+]*$/.test(String(b || '')) ? String(b) : fallback);
const products = (where = '1=1', args = [], tail = 'ORDER BY p.featured DESC, p.id DESC', limit = 8) =>
  db.all(`SELECT ${PRODUCT_SELECT} FROM ${PRODUCT_FROM} WHERE ${VISIBLE} AND ${where} ${tail} LIMIT ${limit}`, ...args);
const PROMO_SQL = "p.promo_price IS NOT NULL AND p.promo_price < p.price AND (p.promo_ends IS NULL OR p.promo_ends = '' OR p.promo_ends >= ?)";
/** Rangée horizontale défilante (accueil) : toujours une seule ligne, quel que soit le nombre de produits. */
const rail = (ctx, list) => html`<div class="rail" data-rail><button class="rail__nav rail__nav--prev" type="button" aria-label="Précédent" hidden>${ico('fa-chevron-left')}</button><div class="rail__track">${list.map((p) => productCard(ctx, p))}</div><button class="rail__nav rail__nav--next" type="button" aria-label="Suivant" hidden>${ico('fa-chevron-right')}</button></div>`;
const grid = (ctx, list) => html`<div class="pgrid">${list.map((p) => productCard(ctx, p))}</div>`;

// ───────────── Accueil ─────────────
export function home(ctx) {
  const s = getSettings(); const today = todayISO();
  const cats = db.all('SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.published = 1) AS n FROM categories c WHERE c.published = 1 ORDER BY c.sort_order, c.name');
  const promos = products(PROMO_SQL, [today], 'ORDER BY (p.price - p.promo_price) * 100 / p.price DESC', 8);
  const featured = products("p.featured = 1 AND p.kind = 'product'", [], 'ORDER BY p.id DESC', 8);
  const packs = products("p.kind = 'pack'", [], 'ORDER BY p.featured DESC, p.id DESC', 4);
  const fresh = products("p.kind = 'product'", [], 'ORDER BY p.id DESC', 8);
  const zones = db.all('SELECT * FROM delivery_zones WHERE active = 1 ORDER BY sort_order, name LIMIT 6');
  const body = html`
  <section class="hero"><div class="hero__bg" aria-hidden="true"></div><div class="container hero__in">
    <div class="hero__txt"><p class="hero__badge">${ico('fa-truck')} Supermarché en ligne · Sénégal</p><h1>${s.slogan}</h1>
      <p class="lead">Riz, huile, légumes frais, produits ménagers… Composez votre panier en quelques clics et recevez vos courses chez vous.</p>
      <p class="hero__cta"><a class="btn btn--accent btn--lg" href="/boutique">${ico('fa-cart-shopping')} Faire mes courses</a> <a class="btn btn--glass btn--lg" href="/livraison">Zones et tarifs</a></p>
      ${cats.length ? html`<ul class="hero__chips" aria-label="Accès rapide aux rayons">${cats.slice(0, 5).map((c) => html`<li><a href="/categorie/${c.slug}"><span aria-hidden="true">${c.emoji}</span> ${c.name}</a></li>`)}</ul>` : ''}</div>
    <figure class="hero__shop"><picture><source type="image/webp" srcset="/img/magasin-sm.webp 640w, /img/magasin.webp 960w" sizes="(max-width: 960px) 92vw, 480px"><img src="/img/magasin-sm.jpg" srcset="/img/magasin-sm.jpg 640w, /img/magasin.jpg 960w" sizes="(max-width: 960px) 92vw, 480px" width="640" height="281" alt="La boutique ${s.site_name} : façade verte et rose avec auvent vert" fetchpriority="high"></picture>
      <figcaption><strong>Notre magasin</strong><span>Achetez malin, vivez mieux !</span></figcaption></figure>
  </div></section>
  <section class="trust"><div class="container"><ul>
    <li>${ico('fa-truck')}<span><strong>Livraison à domicile</strong>Frais affichés avant de payer</span></li>
    <li>${ico('fa-circle-check')}<span><strong>Paiement flexible</strong>Livraison, Wave ou Orange Money</span></li>
    <li>${ico('fa-percent')}<span><strong>Promotions et packs</strong>Des prix doux chaque semaine</span></li>
    <li>${ico('fa-box')}<span><strong>Suivi de commande</strong>De la validation à la livraison</span></li>
  </ul></div></section>
  ${cats.length ? html`<section class="section"><div class="container">${sectionHead('Nos rayons')}
    <ul class="cats">${cats.map((c) => html`<li><a class="cat" data-cat="${c.slug}" href="/categorie/${c.slug}">${c.image ? pic(c.image, '', { w: 120, cls: 'cat__pic' }) : html`<span class="cat__emoji" aria-hidden="true">${c.emoji}</span>`}<span class="cat__name">${c.name}</span><small>${c.n} produit${c.n > 1 ? 's' : ''}</small></a></li>`)}</ul></div></section>` : ''}
  ${promos.length ? html`<section class="section section--tint"><div class="container">${sectionHead('Promotions du moment', { href: '/promotions' })}${rail(ctx, promos)}</div></section>` : ''}
  ${packs.length ? html`<section class="section"><div class="container">${sectionHead('Packs et lots', { href: '/packs' })}${rail(ctx, packs)}</div></section>` : ''}
  ${featured.length ? html`<section class="section ${packs.length ? 'section--tint' : ''}"><div class="container">${sectionHead('Les incontournables', { href: '/boutique' })}${rail(ctx, featured)}</div></section>` : ''}
  ${fresh.length ? html`<section class="section"><div class="container">${sectionHead('Nouveautés', { href: '/boutique?tri=nouveautes' })}${rail(ctx, fresh)}</div></section>` : ''}
  ${!cats.length && !fresh.length ? html`<section class="section"><div class="container"><p class="empty">Le catalogue sera bientôt disponible.</p></div></section>` : ''}
  <section class="section shopx-sec"><div class="container shopx">
    <figure class="shopx__pic"><picture><source type="image/webp" srcset="/img/magasin-sm.webp 640w, /img/magasin.webp 960w" sizes="(max-width: 860px) 92vw, 560px"><img src="/img/magasin-sm.jpg" srcset="/img/magasin-sm.jpg 640w, /img/magasin.jpg 960w" sizes="(max-width: 860px) 92vw, 560px" width="640" height="281" loading="lazy" decoding="async" alt="Devanture de la boutique ${s.site_name}"></picture></figure>
    <div class="shopx__txt"><p class="shopx__tag">Achetez malin, vivez mieux !</p><h2>Votre supermarché de proximité au Sénégal</h2>
      <p class="lead">Une vraie boutique, une équipe à votre écoute, et maintenant vos courses livrées chez vous. Passez commande en ligne ou venez nous voir au magasin.</p>
      <ul class="shopx__pts"><li>${ico('fa-cart-shopping')}<span>Large choix<br>de produits</span></li><li>${ico('fa-shield')}<span>Qualité<br>garantie</span></li><li>${ico('fa-tags')}<span>Prix<br>abordables</span></li><li>${ico('fa-handshake')}<span>Service client<br>de qualité</span></li></ul>
      <ul class="shopx__info">${s.address ? html`<li>${ico('fa-location-dot')}<span>${s.address}</span></li>` : ''}${s.hours ? html`<li>${ico('fa-clock')}<span>${s.hours}</span></li>` : ''}</ul>
      <p class="shopx__cta"><a class="btn btn--accent" href="/boutique">${ico('fa-cart-shopping')} Commander en ligne</a>${phoneList(s)[0] ? html` <a class="btn btn--ghost" href="${phoneList(s)[0].href}">${ico('fa-phone')} ${phoneList(s)[0].show}</a>` : ''}</p></div>
  </div></section>
  <section class="section section--dark"><div class="container steps">
    <div><h2>Comment ça marche ?</h2><p>Commander prend moins de trois minutes.</p></div>
    <ol><li><b>1</b><span><strong>Choisissez</strong> vos produits et ajoutez-les au panier.</span></li><li><b>2</b><span><strong>Indiquez</strong> votre adresse et votre zone de livraison.</span></li><li><b>3</b><span><strong>Recevez</strong> vos courses et payez comme vous préférez.</span></li></ol>
  </div></section>
  ${zones.length ? html`<section class="section"><div class="container">${sectionHead('Nous livrons dans votre zone', { href: '/livraison', link: 'Tous les tarifs' })}<ul class="zones">${zones.map((z) => html`<li><strong>${z.name}</strong><span>${fcfa(z.fee)}${z.free_from != null ? html`<small>offerte dès ${fcfa(z.free_from)}</small>` : ''}</span></li>`)}</ul></div></section>` : ''}`;
  ctx.html(layout(ctx, { title: '', body, jsonld: { '@context': 'https://schema.org', '@type': 'GroceryStore', name: s.site_name, url: config.appUrl, description: s.slogan, telephone: phoneList(s)[0] ? `+221${phoneList(s)[0].tel}` : undefined, currenciesAccepted: 'XOF' } }));
}

// ───────────── Catalogue ─────────────
const SORTS = {
  pertinence: ['Pertinence', 'p.featured DESC, p.id DESC'], 'prix-asc': ['Prix croissant', 'COALESCE(CASE WHEN p.promo_price < p.price THEN p.promo_price END, p.price) ASC'],
  'prix-desc': ['Prix décroissant', 'COALESCE(CASE WHEN p.promo_price < p.price THEN p.promo_price END, p.price) DESC'], nouveautes: ['Nouveautés', 'p.id DESC'], nom: ['Nom (A–Z)', 'p.name COLLATE NOCASE ASC'],
};

function catalog(ctx, { title, base, category = null, kind = '', promoOnly = false, lead = '' }) {
  const q = String(ctx.query.q || '').trim().slice(0, 60);
  const sort = Object.hasOwn(SORTS, ctx.query.tri) ? ctx.query.tri : 'pertinence';
  const page = Math.max(1, parseInt(ctx.query.page, 10) || 1);
  const where = []; const args = [];
  if (category) { where.push('p.category_id = ?'); args.push(category.id); }
  if (kind) { where.push('p.kind = ?'); args.push(kind); }
  if (promoOnly || ctx.query.promo === '1') { where.push(PROMO_SQL); args.push(todayISO()); }
  if (ctx.query.stock === '1') where.push(`(${'CASE WHEN p.kind = \'pack\' THEN 1 ELSE p.stock > 0 END'})`);
  let ranked = null;
  if (q) { ranked = search(q); where.push(`p.id IN (${ranked.length ? ranked.map((r) => r.id).join(',') : 'NULL'})`); }
  const w = where.length ? ' AND ' + where.join(' AND ') : '';
  const total = db.value(`SELECT COUNT(*) FROM ${PRODUCT_FROM} WHERE ${VISIBLE}${w}`, ...args);
  const list = db.all(`SELECT ${PRODUCT_SELECT} FROM ${PRODUCT_FROM} WHERE ${VISIBLE}${w} ORDER BY ${ranked?.length && sort === 'pertinence' ? `CASE p.id ${ranked.map((r, i) => `WHEN ${r.id} THEN ${i}`).join(' ')} END` : SORTS[sort][1]} LIMIT ? OFFSET ?`, ...args, PER_PAGE, (page - 1) * PER_PAGE);
  const cats = db.all("SELECT c.name, c.slug, c.emoji, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.published = 1) AS n FROM categories c WHERE c.published = 1 ORDER BY c.sort_order, c.name");
  const keep = { q, tri: sort === 'pertinence' ? '' : sort, promo: ctx.query.promo === '1' ? '1' : '', stock: ctx.query.stock === '1' ? '1' : '' };
  const body = html`
  <div class="container page">
    ${crumbs([{ label: 'Accueil', href: '/' }, { label: 'Boutique', href: '/boutique' }, ...(category ? [{ label: category.name }] : title !== 'Boutique' ? [{ label: title }] : [])])}
    <div class="cat-layout">
      <aside class="filters" aria-label="Filtres">
        <details class="filters__box" open><summary>Rayons</summary>
          <ul class="filters__cats"><li><a class="${!category ? 'is-active' : ''}" href="/boutique">Tous les produits</a></li>${cats.map((c) => html`<li><a class="${category?.slug === c.slug ? 'is-active' : ''}" href="/categorie/${c.slug}"><span aria-hidden="true">${c.emoji}</span> ${c.name} <small>${c.n}</small></a></li>`)}</ul></details>
      </aside>
      <section>
        <header class="cat-head"><h1>${q ? `Résultats pour « ${q} »` : title}</h1>${lead ? html`<p class="lead">${lead}</p>` : ''}</header>
        <form class="sortbar" method="get" action="${base}">
          ${q ? html`<input type="hidden" name="q" value="${q}">` : ''}
          <span class="muted">${total} produit${total > 1 ? 's' : ''}</span>
          <label class="check"><input type="checkbox" name="promo" value="1" ${keep.promo ? raw('checked') : ''} data-autosubmit><span>Promotions</span></label>
          <label class="check"><input type="checkbox" name="stock" value="1" ${keep.stock ? raw('checked') : ''} data-autosubmit><span>En stock</span></label>
          <label class="sortbar__sort"><span class="sr-only">Trier par</span><select class="input" name="tri" data-autosubmit>${Object.entries(SORTS).map(([k, [l]]) => html`<option value="${k}" ${k === sort ? raw('selected') : ''}>${l}</option>`)}</select></label>
          <noscript><button class="btn btn--ghost btn--sm" type="submit">Appliquer</button></noscript>
        </form>
        ${list.length ? html`${grid(ctx, list)}${pagination({ page, pages: Math.max(1, Math.ceil(total / PER_PAGE)), path: base, query: keep })}`
          : html`<div class="empty"><p class="empty__t">${q ? `Aucun produit ne correspond à « ${q} ».` : 'Aucun produit pour le moment.'}</p>${q ? html`<p>Vérifiez l’orthographe ou essayez un mot plus simple (« riz », « huile », « lait »), ou parcourez un rayon :</p><p class="empty__cats">${cats.map((c) => html`<a class="chip" href="/categorie/${c.slug}">${c.emoji} ${c.name}</a>`)}</p>` : ''}<p><a class="btn btn--primary" href="/boutique">Voir toute la boutique</a></p></div>`}
      </section>
    </div>
  </div>`;
  ctx.html(layout(ctx, { title: q ? `Recherche : ${q}` : title, description: lead || `${title} sur ${getSettings().site_name} : livraison à domicile au Sénégal.`, body, noindex: Boolean(q) || page > 1, canonical: base }));
}

export const shop = (ctx) => catalog(ctx, { title: 'Boutique', base: '/boutique' });
export const promotions = (ctx) => catalog(ctx, { title: 'Promotions', base: '/promotions', promoOnly: true, lead: 'Les meilleurs prix du moment, pendant la durée de l’offre.' });
export const packsPage = (ctx) => catalog(ctx, { title: 'Packs et lots', base: '/packs', kind: 'pack', lead: 'Des paniers composés pour les familles, les fêtes et les économies.' });
export function categoryPage(ctx) {
  const c = db.get('SELECT * FROM categories WHERE slug = ? AND published = 1', ctx.params.slug);
  if (!c) throw new HttpError(404);
  catalog(ctx, { title: c.name, base: `/categorie/${c.slug}`, category: c });
}

/** Suggestions instantanées pour la barre de recherche (JSON). */
export function suggest(ctx) {
  const q = String(ctx.query.q || '').trim().slice(0, 60);
  if (q.length < 2) return ctx.json({ items: [] });
  const ids = search(q, 6).map((r) => r.id);
  if (!ids.length) return ctx.json({ items: [] });
  const rows = db.all(`SELECT ${PRODUCT_SELECT} FROM ${PRODUCT_FROM} WHERE p.id IN (${ids.join(',')})`);
  const items = ids.map((id) => rows.find((r) => r.id === id)).filter(Boolean).map((p) => ({ name: p.name, unit: p.unit_label, url: `/produit/${p.slug}`, price: fcfa(priceOf(p).price), img: p.image ? imgUrl(p.image, 80) : '', emoji: p.category_emoji || '🛒' }));
  ctx.json({ items });
}

// ───────────── Produit ─────────────
export function productPage(ctx) {
  const p = db.get(`SELECT ${PRODUCT_SELECT} FROM ${PRODUCT_FROM} WHERE p.slug = ? AND ${VISIBLE}`, ctx.params.slug);
  if (!p) throw new HttpError(404);
  const s = getSettings(); const pr = priceOf(p);
  const extra = db.all('SELECT path, caption FROM product_images WHERE product_id = ? ORDER BY sort_order, id', p.id);
  const shots = [p.image, ...extra.map((e) => e.path)].filter(Boolean);
  const items = p.kind === 'pack' ? db.all('SELECT i.name, i.unit_label, pi.qty FROM pack_items pi JOIN products i ON i.id = pi.product_id WHERE pi.pack_id = ? ORDER BY i.name', p.id) : [];
  const related = products('p.category_id = ? AND p.id <> ?', [p.category_id || 0, p.id], 'ORDER BY p.featured DESC, p.id DESC', 4);
  const body = html`
  <div class="container page">
    ${crumbs([{ label: 'Accueil', href: '/' }, { label: 'Boutique', href: '/boutique' }, ...(p.category_slug ? [{ label: p.category_name, href: `/categorie/${p.category_slug}` }] : []), { label: p.name }])}
    <article class="pdp" data-cat="${p.category_slug || (p.kind === 'pack' ? 'packs' : '')}">
      <div class="pdp__gallery" data-gallery>
        <div class="pdp__main">${pic(shots[0], p.name, { sizes: '(max-width: 860px) 92vw, 560px', w: 640, emoji: p.category_emoji || '🛒', eager: true, cls: 'pic--lg' })}${pr.promo ? html`<span class="tag tag--promo">−${pr.pct}%</span>` : ''}</div>
        ${shots.length > 1 ? html`<ul class="pdp__thumbs">${shots.map((u, i) => html`<li><a href="${imgUrl(u, 900)}" data-full="${imgUrl(u, 640)}" data-full2="${imgUrl(u, 1280)}" aria-label="Voir la photo ${i + 1}"><img src="${imgUrl(u, 96)}" alt="" width="64" height="64" loading="lazy"></a></li>`)}</ul>` : ''}
      </div>
      <div class="pdp__info">
        <div class="pdp__top">${p.category_slug ? html`<a class="chip-link" href="/categorie/${p.category_slug}">${p.category_emoji || ''} ${p.category_name}</a>` : ''}${p.brand ? html`<span class="muted">${p.brand}</span>` : ''}</div>
        <h1>${p.name}</h1>
        <p class="muted pdp__unit">${p.unit_label}${p.sku ? html` · Réf. ${p.sku}` : ''}</p>
        <div class="pdp__price"><p class="price"><strong class="price__now">${fcfa(pr.price)}</strong>${pr.old ? html` <s class="price__old">${fcfa(pr.old)}</s>` : ''}</p>${pr.old ? html`<span class="pdp__save">Vous économisez ${fcfa(pr.old - pr.price)} (−${pr.pct} %)</span>` : ''}${stockBadge(p)}</div>
        <div class="pdp__buy">${addForm(ctx, p, { qty: true })}</div>
        <ul class="pdp__pts">
          <li><span class="pdp__ic">${ico('fa-truck')}</span><div><strong>Livraison à domicile</strong><small>Selon votre zone, avec le délai indiqué à la commande.</small></div></li>
          <li><span class="pdp__ic">${ico('fa-circle-check')}</span><div><strong>Paiement au choix</strong><small>À la livraison, par Wave ou Orange Money.</small></div></li>
          ${s.whatsapp ? html`<li><span class="pdp__ic">${ico('fa-whatsapp')}</span><div><strong>Une question ?</strong><small><a href="https://wa.me/${String(s.whatsapp).replace(/\D/g, '')}?text=${encodeURIComponent(`Bonjour, une question sur : ${p.name}`)}" target="_blank" rel="noopener noreferrer">Écrivez-nous sur WhatsApp</a></small></div></li>` : ''}
        </ul>
        ${p.description ? html`<h2 class="h3">Description</h2><p>${p.description}</p>` : ''}
        ${items.length ? html`<h2 class="h3">Contenu du pack</h2><ul class="checklist">${items.map((i) => html`<li>${i.qty} × ${i.name}${i.unit_label ? ` (${i.unit_label})` : ''}</li>`)}</ul>` : ''}
      </div>
    </article>
    ${related.length ? html`<section class="section">${sectionHead('Vous aimerez aussi')}${grid(ctx, related)}</section>` : ''}
  </div>`;
  ctx.html(layout(ctx, {
    title: p.name, description: truncate(p.description || `${p.name} ${p.unit_label} — ${fcfa(pr.price)}. Livraison à domicile.`, 155), body, image: shots[0] ? imgUrl(shots[0], 800) : undefined,
    jsonld: { '@context': 'https://schema.org', '@type': 'Product', name: p.name, brand: p.brand || undefined, sku: p.sku || undefined, image: shots[0] ? [imgUrl(shots[0], 800)] : undefined, description: p.description || undefined, offers: { '@type': 'Offer', priceCurrency: 'XOF', price: pr.price, availability: p.available > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock', url: absoluteUrl(`/produit/${p.slug}`) } },
  }));
}

// ───────────── Panier ─────────────
const couponOf = (ctx, subtotal) => {
  const code = ctx.cookies.coupon; if (!code) return { code: '', discount: 0 };
  const r = checkCoupon(code, subtotal);
  return r.error ? { code: '', discount: 0, error: r.error } : { code: r.coupon.code, discount: r.discount };
};

export function cartPage(ctx) {
  const lines = cartLines(readCart(ctx));
  const s = getSettings();
  const subtotal = lines.reduce((a, l) => a + l.total, 0);
  const cp = couponOf(ctx, subtotal);
  const min = Number(s.min_order) || 0;
  const bad = lines.some((l) => !l.ok);
  const body = html`
  <div class="container page"><h1>Mon panier</h1>
  ${lines.length ? html`<div class="cart-layout">
    <section aria-label="Articles du panier">
      <form method="post" action="/panier/modifier" data-loading>
        <ul class="cart">${lines.map((l) => html`<li class="cart__line ${l.ok ? '' : 'is-bad'}" data-cat="${l.p.category_slug || (l.p.kind === 'pack' ? 'packs' : '')}">
          <a class="cart__pic" href="/produit/${l.p.slug}">${pic(l.p.image, l.p.name, { w: 96, emoji: l.p.category_emoji || '🛒' })}</a>
          <div class="cart__info"><a class="cart__name" href="/produit/${l.p.slug}">${l.p.name}</a><span class="muted">${l.p.unit_label}</span>
            <span class="cart__unit"><b>${fcfa(l.unit)}</b>${l.old ? html` <s class="price__old">${fcfa(l.old)}</s>` : ''} <small class="muted">l’unité</small></span>${l.ok ? '' : html`<span class="stock stock--out">${l.available > 0 ? `Seulement ${l.available} disponible(s)` : 'Rupture de stock'}</span>`}</div>
          <div class="cart__buy"><div class="cart__qty">${stepper(`q_${l.p.id}`, l.qty, { min: 0, max: 99, id: `c${l.p.id}`, label: `Quantité de ${l.p.name}` })}</div>
          <strong class="cart__total">${fcfa(l.total)}</strong></div>
          <button class="cart__rm" type="button" data-remove aria-label="Retirer ${l.p.name} du panier">${ico('fa-xmark')}</button>
        </li>`)}</ul>
        <p class="cart__actions"><button class="btn btn--ghost btn--sm" type="submit" data-cart-update><span class="btn__label">Mettre à jour les quantités</span><span class="btn__spinner" aria-hidden="true"></span></button> <small class="muted">Mettez 0 pour retirer un article.</small></p>
      </form>
    </section>
    <aside class="summary" aria-label="Récapitulatif">
      <h2>Récapitulatif</h2>
      <dl class="sum"><div><dt>Sous-total</dt><dd>${fcfa(subtotal)}</dd></div>${cp.discount ? html`<div class="sum__disc"><dt>Code ${cp.code}</dt><dd>− ${fcfa(cp.discount)}</dd></div>` : ''}<div><dt>Livraison</dt><dd class="muted">calculée à l’étape suivante</dd></div></dl>
      <form class="coupon" method="post" action="/panier/code">
        <label class="field__label" for="cp">Code promo</label>
        <div class="coupon__row"><input class="input" id="cp" name="code" value="${cp.code}" maxlength="30" autocomplete="off" placeholder="Votre code"><button class="btn btn--ghost btn--sm" type="submit">${cp.code ? 'Changer' : 'Appliquer'}</button></div>
        ${cp.error ? html`<p class="field__error">${cp.error}</p>` : ''}${cp.code ? html`<button class="linklike" type="submit" name="code" value="">Retirer le code</button>` : ''}
      </form>
      ${min && subtotal < min ? alertBox('info', `Commande minimum : ${fcfa(min)} (il vous manque ${fcfa(min - subtotal)}).`) : ''}
      ${bad ? alertBox('error', 'Certains articles ne sont plus disponibles en quantité suffisante. Ajustez-les pour continuer.') : ''}
      ${min && subtotal < min || bad ? html`<span class="btn btn--primary btn--block is-disabled" aria-disabled="true">Passer la commande</span>` : html`<a class="btn btn--accent btn--block" href="/commande">Passer la commande</a>`}
      <p class="muted center"><a href="/boutique">← Continuer mes achats</a></p>
    </aside></div>`
  : html`<div class="empty"><p class="lead">Votre panier est vide.</p><p><a class="btn btn--primary" href="/boutique">Découvrir la boutique</a></p></div>`}
  </div>`;
  ctx.html(layout(ctx, { title: 'Mon panier', body, noindex: true }));
}

export function cartAdd(ctx) {
  const id = Number(ctx.body.id) || 0; const qty = Math.max(1, Math.min(99, parseInt(ctx.body.qty, 10) || 1));
  const p = db.get(`SELECT ${PRODUCT_SELECT} FROM ${PRODUCT_FROM} WHERE p.id = ? AND ${VISIBLE}`, id);
  const xhr = ctx.headers['x-requested-with'] === 'fetch';
  const cart = readCart(ctx);
  let msg = ''; let ok = true;
  if (!p) { ok = false; msg = 'Produit introuvable.'; }
  else if (p.available <= 0) { ok = false; msg = `« ${p.name} » est en rupture de stock.`; }
  else {
    const next = Math.min(99, (cart.get(id) || 0) + qty);
    if (next > p.available) { cart.set(id, p.available); msg = `Quantité limitée à ${p.available} pour « ${p.name} ».`; }
    else { cart.set(id, next); msg = `« ${p.name} » ajouté au panier.`; }
    writeCart(ctx, cart);
  }
  const count = [...cart.values()].reduce((a, b) => a + b, 0);
  if (xhr) return ctx.json({ ok, message: msg, count });
  setFlash(ctx, ok ? 'success' : 'error', msg);
  ctx.redirect(safeBack(ctx.body.back, '/panier'));
}

export function cartUpdate(ctx) {
  const cart = readCart(ctx);
  for (const [k, v] of Object.entries(ctx.body)) {
    const m = k.match(/^q_(\d+)$/); if (!m) continue;
    const id = Number(m[1]); if (!cart.has(id)) continue;
    const q = parseInt(v, 10);
    if (!(q > 0)) cart.delete(id); else cart.set(id, Math.min(99, q));
  }
  writeCart(ctx, cart);
  ctx.redirect('/panier');
}

export function cartCode(ctx) {
  limitForm(ctx, 'coupon', 15, 3600 * 1000); // empêche de deviner les codes promo
  const code = String(ctx.body.code || '').trim().slice(0, 30);
  if (!code) { ctx.clearCookie('coupon'); return ctx.redirect('/panier'); }
  const subtotal = cartLines(readCart(ctx)).reduce((a, l) => a + l.total, 0);
  const r = checkCoupon(code, subtotal);
  if (r.error) { ctx.clearCookie('coupon'); setFlash(ctx, 'error', r.error); }
  else { ctx.setCookie('coupon', r.coupon.code, { maxAge: 7 * 86400 }); setFlash(ctx, 'success', `Code ${r.coupon.code} appliqué.`); }
  ctx.redirect('/panier');
}

// ───────────── Instructions de paiement mobile ─────────────
const PAY = { wave: { label: 'Wave', num: 'wave_number', holder: 'wave_holder', cls: 'wave' }, orange_money: { label: 'Orange Money', num: 'om_number', holder: 'om_holder', cls: 'om' } };
/** Lien d'ouverture de l'appli de paiement : le lien marchand configuré (montant ajouté pour Wave) ; Orange Money sans lien : menu USSD #144#. */
export function payLink(s, method, total) {
  const raw = method === 'wave' ? s.wave_link : s.om_link;
  if (raw && /^https:\/\//.test(raw)) {
    try { const u = new URL(raw); if (/(^|\.)wave\.com$/.test(u.hostname)) u.searchParams.set('amount', String(total)); return { href: u.toString(), ext: true }; } catch { /* lien invalide : ignoré */ }
  }
  return method === 'orange_money' ? { href: 'tel:%23144%23', ext: false, ussd: true } : null;
}
export function payBox(s, method, total, { hidden = false, actions = true } = {}) {
  const m = PAY[method]; if (!m) return '';
  const num = s[m.num];
  return html`<div class="paybox paybox--${m.cls}" data-paybox="${method}" ${hidden ? raw('hidden') : ''}>
    <p class="paybox__t">Envoyez votre paiement par ${m.label} à ce numéro :</p>
    <div class="paybox__num"><strong data-copy-src>${num}</strong><button class="btn btn--ghost btn--sm" type="button" data-copy="${num.replace(/\s/g, '')}">Copier</button></div>
    ${s[m.holder] ? html`<p class="paybox__holder">Au nom de : <strong>${s[m.holder]}</strong></p>` : ''}
    <p class="paybox__amt">Montant exact à envoyer : <strong data-pay-total>${fcfa(total)}</strong></p>
    <ol class="paybox__steps"><li>Ouvrez ${m.label} sur votre téléphone.</li><li>Envoyez le montant ci-dessus au numéro indiqué.</li><li>Notez la référence de la transaction et indiquez-la ici (ou après la commande).</li></ol>
    ${actions ? (() => { const l = payLink(s, method, total); return l ? html`<p class="paybox__go"><a class="btn btn--primary" href="${l.href}" ${l.ext ? raw('target="_blank" rel="noopener noreferrer"') : ''}>${ico('fa-phone')} ${l.ussd ? 'Ouvrir Orange Money (#144#)' : html`Payer ${fcfa(total)} avec ${m.label}`}</a></p>${l.ussd ? html`<p class="muted paybox__hint">Le menu Orange Money s’ouvre sur votre téléphone : choisissez « Transfert d’argent », entrez le numéro ci-dessus et le montant exact.</p>` : html`<p class="muted paybox__hint">L’application ${m.label} s’ouvre avec le montant déjà rempli. Revenez ensuite ici indiquer la référence.</p>`}` : ''; })() : ''}
  </div>`;
}

/** Bloc « Payer ma commande » : choix du mode, numéro à utiliser, référence. Réservé aux commandes non payées et en cours. */
export function paySection(s, o) {
  if (o.payment_status !== 'pending' || ['delivered', 'cancelled'].includes(o.status)) return '';
  const methods = paymentMethods();
  const mobile = methods.filter((m) => m !== 'cod');
  if (!mobile.length && o.payment_method === 'cod') return '';
  const cur = methods.includes(o.payment_method) ? o.payment_method : methods[0];
  return html`<form class="payref panel" method="post" action="/commande/confirmation/${o.code}/paiement" novalidate data-payform>
    <h3>Payer ma commande${o.payment_method === 'cod' ? ' en ligne' : ''}</h3>
    <p class="muted">Vous pouvez payer maintenant ou plus tard : revenez à tout moment sur « Suivre ma commande » avec votre numéro ${o.code}.</p>
    <input type="hidden" name="phone" value="${o.phone}">
    <div class="field"><label class="field__label" for="pm">Mode de paiement</label><select class="input" id="pm" name="method" data-paymethod>${methods.map((m) => html`<option value="${m}" ${m === cur ? raw('selected') : ''}>${PAYMENT_METHODS[m]}</option>`)}</select></div>
    ${mobile.map((m) => payBox(s, m, o.total))}
    <div class="field" data-payref><label class="field__label" for="pr">Référence de la transaction${o.payment_ref ? ` (actuelle : ${o.payment_ref})` : ''}</label><input class="input" id="pr" name="payment_ref" maxlength="60" placeholder="Référence Wave / Orange Money"></div>
    <button class="btn btn--primary" type="submit">Enregistrer</button>
  </form>`;
}

// ───────────── Commande ─────────────
export function normalizePhone(v) {
  let d = String(v || '').replace(/[^\d+]/g, '');
  d = d.replace(/^\+?(00)?221/, '');
  return /^\d{9}$/.test(d) ? d : '';
}
const fmtPhone = (d) => d.replace(/(\d{2})(\d{3})(\d{2})(\d{2})/, '$1 $2 $3 $4');

function checkoutPage(ctx, { values = {}, errors = {}, status = 200 } = {}) {
  const lines = cartLines(readCart(ctx));
  if (!lines.length) return ctx.redirect('/panier');
  const s = getSettings();
  const zones = db.all('SELECT * FROM delivery_zones WHERE active = 1 ORDER BY sort_order, name');
  const subtotal = lines.reduce((a, l) => a + l.total, 0);
  const cp = couponOf(ctx, subtotal);
  const methods = paymentMethods();
  const v = (k) => values[k] ?? '';
  const err = (k) => (errors[k] ? html`<p class="field__error" role="alert">${errors[k]}</p>` : '');
  const fee = (z) => deliveryFee(z, subtotal - cp.discount);
  const sel = zones.find((z) => String(z.id) === String(v('zone_id')));
  const body = html`
  <div class="container page"><ol class="steps3" aria-label="Étapes"><li class="is-done"><span>✓</span> Panier</li><li class="is-now"><span>2</span> Livraison et paiement</li><li><span>3</span> Confirmation</li></ol><h1>Finaliser ma commande</h1>
  ${errors._ ? alertBox('error', errors._) : Object.keys(errors).length ? alertBox('error', 'Veuillez corriger les champs signalés.') : ''}
  ${!zones.length ? alertBox('error', 'Aucune zone de livraison n’est configurée pour le moment. Contactez-nous pour commander.') : ''}
  <form class="cart-layout" method="post" action="/commande" novalidate data-loading data-checkout>
    <input type="hidden" name="_t" value="${publicFormToken()}">
    <div class="hp" aria-hidden="true"><label>Ne pas remplir<input name="website" tabindex="-1" autocomplete="off"></label></div>
    <div>
      <fieldset class="panel"><legend class="panel__legend">1. Vos coordonnées</legend>
        <div class="form-grid">
          <div class="field ${errors.customer_name ? 'has-error' : ''}"><label class="field__label" for="f-name">Nom complet *</label><input class="input" id="f-name" name="customer_name" value="${v('customer_name')}" required maxlength="100" autocomplete="name">${err('customer_name')}</div>
          <div class="field ${errors.phone ? 'has-error' : ''}"><label class="field__label" for="f-phone">Téléphone *</label><input class="input" id="f-phone" name="phone" type="tel" value="${v('phone')}" required maxlength="20" autocomplete="tel" placeholder="77 123 45 67" inputmode="tel">${err('phone')}</div>
          <div class="field field--wide ${errors.email ? 'has-error' : ''}"><label class="field__label" for="f-mail">E-mail (facultatif)</label><input class="input" id="f-mail" name="email" type="email" value="${v('email')}" maxlength="150" autocomplete="email">${err('email')}</div>
        </div></fieldset>
      <fieldset class="panel"><legend class="panel__legend">2. Livraison</legend>
        <div class="form-grid">
          <div class="field field--wide ${errors.zone_id ? 'has-error' : ''}"><label class="field__label" for="f-zone">Zone de livraison *</label>
            <select class="input" id="f-zone" name="zone_id" required data-zone>${raw('<option value="">Choisir votre zone…</option>')}${zones.map((z) => html`<option value="${z.id}" data-fee="${fee(z)}" data-eta="${z.eta_text}" ${String(z.id) === String(v('zone_id')) ? raw('selected') : ''}>${z.name} — ${fee(z) ? fcfa(fee(z)) : 'offerte'}</option>`)}</select>${err('zone_id')}
            <p class="field__help" data-eta>${sel?.eta_text ? `Délai indicatif : ${sel.eta_text}` : ''}</p></div>
          <div class="field field--wide ${errors.address ? 'has-error' : ''}"><label class="field__label" for="f-addr">Adresse de livraison *</label><textarea class="input" id="f-addr" name="address" rows="2" required maxlength="300" autocomplete="street-address">${v('address')}</textarea>${err('address')}</div>
          <div class="field field--wide"><label class="field__label" for="f-land">Point de repère (facultatif)</label><input class="input" id="f-land" name="landmark" value="${v('landmark')}" maxlength="150" placeholder="Près de la mosquée, en face de la pharmacie…"></div>
          <div class="field field--wide"><label class="field__label" for="f-note">Instructions (facultatif)</label><textarea class="input" id="f-note" name="note" rows="2" maxlength="300">${v('note')}</textarea></div>
        </div></fieldset>
      <fieldset class="panel"><legend class="panel__legend">3. Paiement</legend>
        <div class="pay">${methods.map((m, i) => html`<label class="pay__opt"><input type="radio" name="payment" value="${m}" ${(v('payment') || methods[0]) === m ? raw('checked') : ''} data-pay><span><strong>${PAYMENT_METHODS[m]}</strong>
          ${m === 'cod' ? html`<small>Vous payez au livreur à la réception.</small>` : html`<small>Vous envoyez l’argent au numéro de la boutique (affiché ci-dessous) — maintenant ou après la commande.</small>`}</span></label>`)}</div>
        ${methods.filter((m) => m !== 'cod').map((m) => payBox(s, m, subtotal - cp.discount + (sel ? fee(sel) : 0), { hidden: true, actions: false }))}
        <div class="field ${errors.payment_ref ? 'has-error' : ''}" data-ref hidden><label class="field__label" for="f-ref">Référence de la transaction (facultatif, vous pouvez l’envoyer après la commande)</label><input class="input" id="f-ref" name="payment_ref" value="${v('payment_ref')}" maxlength="60">${err('payment_ref')}<p class="field__help">Votre commande est confirmée dès que nous recevons le paiement.</p></div>
        ${err('payment')}</fieldset>
    </div>
    <aside class="summary" aria-label="Votre commande"><h2>Votre commande</h2>
      <ul class="mini">${lines.map((l) => html`<li><span>${l.qty} × ${l.p.name}</span><span>${fcfa(l.total)}</span></li>`)}</ul>
      <dl class="sum"><div><dt>Sous-total</dt><dd>${fcfa(subtotal)}</dd></div>${cp.discount ? html`<div class="sum__disc"><dt>Code ${cp.code}</dt><dd>− ${fcfa(cp.discount)}</dd></div>` : ''}
        <div><dt>Livraison</dt><dd data-fee>${sel ? (fee(sel) ? fcfa(fee(sel)) : 'Offerte') : 'Choisir la zone'}</dd></div>
        <div class="sum__total"><dt>Total</dt><dd data-total data-base="${subtotal - cp.discount}">${fcfa(subtotal - cp.discount + (sel ? fee(sel) : 0))}</dd></div></dl>
      <button class="btn btn--accent btn--block" type="submit" ${zones.length ? '' : raw('disabled')}><span class="btn__label">Confirmer la commande</span><span class="btn__spinner" aria-hidden="true"></span></button>
      <ul class="trust">${s.min_order ? '' : ''}<li>${ico('fa-truck')} Livraison à domicile</li><li>${ico('fa-shield')} Vos données restent confidentielles</li><li>${ico('fa-phone')} Confirmation par téléphone</li></ul>
      <p class="muted center"><a href="/panier">← Modifier mon panier</a></p>
    </aside>
  </form></div>`;
  ctx.html(layout(ctx, { title: 'Commande', body, noindex: true }), status);
}
export const checkoutGet = (ctx) => checkoutPage(ctx);

export function checkoutPost(ctx) {
  limitForm(ctx, 'order', 60, 3600 * 1000);
  if (ctx.body.website) return ctx.redirect('/'); // leurre anti-robot
  if (!checkPublicFormToken(ctx.body._t)) return checkoutPage(ctx, { values: ctx.body, errors: { _: 'Le formulaire a expiré. Merci de valider à nouveau.' }, status: 422 });
  const { values, errors } = validate(ctx.body, {
    customer_name: { label: 'Nom', required: true, max: 100, min: 3 }, email: { label: 'E-mail', type: 'email', max: 150 },
    address: { label: 'Adresse', required: true, max: 300, min: 5, type: 'textarea' }, landmark: { label: 'Repère', max: 150 }, note: { label: 'Instructions', max: 300, type: 'textarea' },
    zone_id: { label: 'Zone', required: true, type: 'int', minValue: 1 }, payment_ref: { label: 'Référence', max: 60 },
  });
  const phone = normalizePhone(ctx.body.phone);
  if (!phone) errors.phone = 'Téléphone : numéro sénégalais à 9 chiffres (ex. 77 123 45 67).';
  const payment = String(ctx.body.payment || '');
  if (!paymentMethods().includes(payment)) errors.payment = 'Choisissez un mode de paiement.';
  const echo = { ...ctx.body };
  if (Object.keys(errors).length) return checkoutPage(ctx, { values: echo, errors, status: 422 });
  // Anti-abus : le stock est réservé dès la commande, on limite donc les commandes répétées d’un même numéro.
  if (db.value("SELECT COUNT(*) FROM orders WHERE phone = ? AND created_at > datetime('now', '-1 hour')", phone) >= 4
    || db.value("SELECT COUNT(*) FROM orders WHERE phone = ? AND status = 'new'", phone) >= 5) {
    return checkoutPage(ctx, { values: echo, errors: { _: 'Vous avez déjà plusieurs commandes en attente avec ce numéro. Contactez-nous pour en passer une nouvelle.' }, status: 429 });
  }
  let code;
  try {
    code = createOrder({ cart: readCart(ctx), customer: { ...values, name: values.customer_name, phone }, zoneId: values.zone_id, payment, couponCode: ctx.cookies.coupon || '', paymentRef: values.payment_ref });
  } catch (e) {
    if (e instanceof ShopError) return checkoutPage(ctx, { values: echo, errors: { _: e.message }, status: 422 });
    throw e;
  }
  writeCart(ctx, new Map()); ctx.clearCookie('coupon');
  grantOrderAccess(ctx, code);
  ctx.redirect(`/commande/confirmation/${code}`);
}

export function paymentRef(ctx) {
  limitForm(ctx, 'payref', 15, 3600 * 1000);
  const o = db.get('SELECT * FROM orders WHERE code = ?', String(ctx.params.code || '').toUpperCase());
  if (!o) throw new HttpError(404);
  const back = `/commande/confirmation/${o.code}`;
  const fail = (m) => { setFlash(ctx, 'error', m); ctx.redirect(back); };
  if (o.phone !== normalizePhone(ctx.body.phone)) return fail('Vérification impossible.');
  if (o.payment_status !== 'pending' || ['delivered', 'cancelled'].includes(o.status)) return fail('Cette commande ne peut plus être payée en ligne.');
  const method = ctx.body.method ? String(ctx.body.method) : o.payment_method;
  if (!paymentMethods().includes(method)) return fail('Mode de paiement indisponible.');
  const ref = method === 'cod' ? '' : String(ctx.body.payment_ref || '').trim().slice(0, 60);
  if (method === o.payment_method && method === 'cod') return fail('Aucun changement.');
  db.tx(() => {
    db.run("UPDATE orders SET payment_method = ?, payment_ref = ?, updated_at = datetime('now') WHERE id = ?", method, ref || (method === o.payment_method ? o.payment_ref : ''), o.id);
    if (method !== o.payment_method) db.run('INSERT INTO order_events (order_id, status, note) VALUES (?,?,?)', o.id, o.status, `Mode de paiement changé : ${PAYMENT_METHODS[method]}`);
    if (ref) {
      db.run('INSERT INTO order_events (order_id, status, note) VALUES (?,?,?)', o.id, o.status, `Référence de paiement indiquée : ${ref}`);
      db.run("INSERT INTO notifications (type, title, body, link) VALUES ('payment', ?, ?, ?)", `Paiement signalé ${o.code}`, `${o.customer_name} — ${PAYMENT_METHODS[method]} — réf. ${ref}`, `/admin/commandes/${o.id}`);
    }
  });
  setFlash(ctx, 'success', ref ? 'Merci ! Nous vérifions votre paiement.' : method === 'cod' ? 'Vous paierez à la livraison.' : 'Enregistré. Envoyez le paiement au numéro indiqué, puis indiquez la référence.');
  ctx.redirect(back);
}

const orderSig = (o) => [o.status, o.payment_status, o.payment_ref, o.delivery_person_id || 0, o.updated_at].join('|');
const liveAttrs = (o) => (['delivered', 'cancelled'].includes(o.status) ? raw('') : raw(`data-live="${o.code}" data-tel="${o.phone}" data-sig="${esc(orderSig(o))}"`));
const liveBadge = (o) => (['delivered', 'cancelled'].includes(o.status) ? '' : html`<p class="live" role="status"><span class="live__dot" aria-hidden="true"></span> Suivi en direct : cette page se met à jour automatiquement</p>`);

/** État léger d’une commande (sondé par la page de suivi). Exige le code ET le téléphone. */
export function trackState(ctx) {
  limitForm(ctx, 'track-live', 1500, 3600 * 1000);
  const code = String(ctx.query.code || '').trim().toUpperCase().slice(0, 20);
  const phone = normalizePhone(ctx.query.tel);
  const o = code && phone ? db.get('SELECT * FROM orders WHERE code = ? AND phone = ?', code, phone) : null;
  if (!o) return ctx.json({ ok: false }, 404);
  ctx.json({ ok: true, sig: orderSig(o), status: o.status, label: ORDER_STATUS[o.status], final: ['delivered', 'cancelled'].includes(o.status) });
}

const waLink = (s, text) => { const n = String(s.whatsapp || '').replace(/\D/g, ''); return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : ''; };
const etaOf = (o) => (o.zone_id ? db.value('SELECT eta_text FROM delivery_zones WHERE id = ?', o.zone_id) : '') || '';
const supportBox = (s, o) => {
  const wa = waLink(s, `Bonjour, j’ai une question sur ma commande ${o.code}.`);
  return html`<section class="help"><div><strong>Une question sur votre commande ?</strong><p class="muted">Notre équipe vous répond${s.hours ? ` (${s.hours})` : ''}.</p></div>
    <div class="help__btns">${wa ? html`<a class="btn btn--ghost btn--sm" href="${wa}" target="_blank" rel="noopener noreferrer">${ico('fa-whatsapp')} WhatsApp</a>` : ''}${phoneList(s).slice(0, 2).map((p) => html`<a class="btn btn--ghost btn--sm" href="${p.href}">${ico('fa-phone')} ${p.show}</a>`)}</div></section>`;
};
const recap = (o, items) => html`<section class="panel"><h2>Récapitulatif</h2>
  <ul class="mini">${items.map((i) => html`<li><span>${i.qty} × ${i.name}${i.unit_label ? html` <small class="muted">${i.unit_label}</small>` : ''}</span><span>${fcfa(i.line_total)}</span></li>`)}</ul>
  <dl class="sum"><div><dt>Sous-total</dt><dd>${fcfa(o.subtotal)}</dd></div>${o.discount ? html`<div class="sum__disc"><dt>Remise</dt><dd>− ${fcfa(o.discount)}</dd></div>` : ''}<div><dt>Livraison (${o.zone_name})</dt><dd>${o.delivery_fee ? fcfa(o.delivery_fee) : 'Offerte'}</dd></div><div class="sum__total"><dt>Total</dt><dd>${fcfa(o.total)}</dd></div></dl>
  <p class="recap__meta"><span>${ico('fa-location-dot')} ${o.address}${o.landmark ? ` (${o.landmark})` : ''}</span><span>${PAYMENT_METHODS[o.payment_method]} · ${o.payment_status === 'paid' ? 'payé' : o.payment_status === 'refunded' ? 'remboursé' : 'à régler'}</span></p></section>`;

export function confirmation(ctx) {
  const o = db.get('SELECT * FROM orders WHERE code = ?', String(ctx.params.code || '').toUpperCase());
  if (!o) throw new HttpError(404);
  // La page affiche nom, adresse et téléphone : seul le client qui vient de commander (cookie signé) y accède.
  // Sinon, il passe par le suivi, qui exige le code ET le téléphone.
  if (!hasOrderAccess(ctx, o.code)) return ctx.redirect(`/suivi?code=${o.code}`);
  const items = db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', o.id);
  const s = getSettings();
  const eta = etaOf(o);
  const mobilePending = o.payment_method !== 'cod' && o.payment_status === 'pending' && o.status !== 'cancelled';
  const body = html`<div class="container container--narrow page conf" ${liveAttrs(o)}>
    <div class="conf__hero"><span class="ok__ico">${ico('fa-circle-check')}</span>
      <h1>Merci ${o.customer_name.split(' ')[0]} !</h1><p class="lead">Votre commande est bien enregistrée.</p>
      <div class="conf__code"><span class="code">${o.code}</span><button class="btn btn--ghost btn--sm" type="button" data-copy="${o.code}">Copier</button></div>
      <p class="muted">Gardez ce numéro : il sert à suivre votre commande avec votre téléphone.</p>${liveBadge(o)}</div>
    ${mobilePending ? html`<div class="conf__todo" role="status">${ico('fa-clock')}<div><strong>Dernière étape : réglez ${fcfa(o.total)} par ${PAYMENT_METHODS[o.payment_method]}</strong><p>Votre commande est validée dès que nous recevons le paiement. Vous pouvez le faire maintenant ci-dessous, ou plus tard depuis « Suivre ma commande ».</p></div></div>` : ''}
    ${mobilePending ? paySection(s, o) : ''}
    <section class="panel"><h2>Et maintenant ?</h2>
      <ol class="next">
        <li class="is-done"><span class="next__n">${ico('fa-check')}</span><div><strong>Commande reçue</strong><small>${formatDateTime(o.created_at)}</small></div></li>
        <li><span class="next__n">2</span><div><strong>${mobilePending ? 'Validation du paiement' : 'Confirmation par téléphone'}</strong><small>${mobilePending ? 'Nous vérifions votre paiement puis confirmons la commande.' : `Nous vous appelons au ${fmtPhone(o.phone)} pour confirmer.`}</small></div></li>
        <li><span class="next__n">3</span><div><strong>Préparation et livraison</strong><small>${o.address}${eta ? ` · délai indicatif : ${eta}` : ''}</small></div></li>
      </ol>
      <p class="conf__actions"><a class="btn btn--primary" href="/suivi?code=${o.code}&amp;tel=${o.phone}">Suivre ma commande</a> <a class="btn btn--ghost" href="/boutique">Continuer mes achats</a></p></section>
    ${recap(o, items)}
    ${!mobilePending ? paySection(s, o) : ''}
    ${supportBox(s, o)}</div>`;
  ctx.html(layout(ctx, { title: `Commande ${o.code}`, body, noindex: true }));
}

// ───────────── Suivi ─────────────
export function track(ctx) {
  const code = String(ctx.query.code || '').trim().toUpperCase().slice(0, 20);
  const telRaw = String(ctx.query.tel || '').trim();
  let order = null; let error = '';
  if (code || telRaw) {
    limitForm(ctx, 'track', 30, 3600 * 1000);
    const phone = normalizePhone(telRaw);
    order = code && phone ? db.get('SELECT * FROM orders WHERE code = ? AND phone = ?', code, phone) : null;
    if (!order) error = 'Aucune commande ne correspond à ce numéro et à ce téléphone.';
  }
  const events = order ? db.all('SELECT * FROM order_events WHERE order_id = ? ORDER BY id', order.id) : [];
  const driver = order?.delivery_person_id && order.status === 'out_for_delivery' ? db.get('SELECT name, phone FROM delivery_people WHERE id = ?', order.delivery_person_id) : null;
  const stepIdx = order ? ORDER_STEPS.indexOf(order.status) : -1;
  const s = getSettings();
  const MSG_ST = {
    new: ['Commande reçue', 'Nous allons la vérifier et vous contacter très vite.'],
    confirmed: ['Commande confirmée', 'Nous préparons bientôt vos articles.'],
    preparing: ['Préparation en cours', 'Vos articles sont en train d’être préparés.'],
    out_for_delivery: ['Votre commande est en route', 'Le livreur arrive : gardez votre téléphone à portée de main.'],
    delivered: ['Commande livrée', 'Merci pour votre confiance !'],
    cancelled: ['Commande annulée', 'Contactez-nous si vous avez une question.'],
  };
  const items = order ? db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', order.id) : [];
  const pubEvents = events.filter((e) => Object.hasOwn(ORDER_STATUS, e.status)).reverse();
  const body = html`<div class="container container--narrow page" ${order ? liveAttrs(order) : ''}><h1>Suivre ma commande</h1>
    <form class="panel trackform" method="get" action="/suivi" role="search"><div class="form-grid">
      <div class="field"><label class="field__label" for="t-code">Numéro de commande</label><input class="input" id="t-code" name="code" value="${code}" placeholder="SM-XXXXXX" maxlength="20" required></div>
      <div class="field"><label class="field__label" for="t-tel">Téléphone utilisé</label><input class="input" id="t-tel" name="tel" value="${telRaw}" type="tel" placeholder="77 123 45 67" maxlength="20" required inputmode="tel"></div></div>
      <button class="btn btn--primary" type="submit">Suivre</button></form>
    ${error ? alertBox('error', error) : ''}
    ${order ? html`
    <section class="panel tstate tstate--${order.status}"><p class="muted">Commande ${order.code} · ${formatDateTime(order.created_at)}</p>
      <h2>${MSG_ST[order.status][0]}</h2><p>${MSG_ST[order.status][1]}</p>${liveBadge(order)}
      ${order.status === 'cancelled' ? '' : html`<ol class="track">${ORDER_STEPS.map((st, i) => html`<li class="${i < stepIdx ? 'is-done' : i === stepIdx ? 'is-now' : ''}"><span class="track__dot">${i < stepIdx ? '✓' : i + 1}</span><span>${ORDER_STATUS[st]}</span></li>`)}</ol>`}
      ${order.status !== 'delivered' && order.status !== 'cancelled' && etaOf(order) ? html`<p class="tstate__eta">${ico('fa-clock')} Délai de livraison indicatif : <strong>${etaOf(order)}</strong></p>` : ''}
      ${driver ? html`<p class="tstate__driver">${ico('fa-truck')} <span>Votre livreur : <strong>${driver.name}</strong></span>${driver.phone ? html`<a class="btn btn--ghost btn--sm" href="tel:${driver.phone}">${ico('fa-phone')} Appeler</a>` : ''}</p>` : ''}
    </section>
    ${paySection(s, order)}
    <section class="panel"><h2>Paiement</h2><p>${PAYMENT_METHODS[order.payment_method]} — <strong class="payst payst--${order.payment_status}">${order.payment_status === 'paid' ? 'reçu ✓' : order.payment_status === 'refunded' ? 'remboursé' : order.payment_ref ? 'en cours de vérification' : 'en attente'}</strong></p></section>
    ${recap(order, items)}
    <section class="panel"><h2>Historique</h2><ul class="list">${pubEvents.map((e) => html`<li><span>${ORDER_STATUS[e.status]}</span><small class="muted">${formatDateTime(e.created_at)}</small></li>`)}</ul></section>
    ${supportBox(s, order)}` : ''}
  </div>`;
  ctx.html(layout(ctx, { title: 'Suivre ma commande', body, noindex: true }));
}

// ───────────── Infos ─────────────
export function delivery(ctx) {
  const s = getSettings();
  const zones = db.all('SELECT * FROM delivery_zones WHERE active = 1 ORDER BY sort_order, name');
  const methods = paymentMethods();
  const PAY_INFO = { cod: ['fa-truck', 'À la livraison', 'Vous réglez en espèces au livreur, à la réception de vos courses.'], wave: ['fa-phone', 'Wave', 'Envoyez le montant exact au numéro indiqué à la commande.'], orange_money: ['fa-phone', 'Orange Money', 'Envoyez le montant exact au numéro indiqué à la commande.'] };
  const body = html`<div class="container container--medium page info"><header class="info__head"><h1>Livraison et paiement</h1><p class="lead">Choisissez votre zone et votre mode de paiement au moment de commander.</p></header>
    <ul class="facts">
      ${s.hours ? html`<li><span class="facts__ic">${ico('fa-clock')}</span><div><strong>Horaires</strong><small>${s.hours}</small></div></li>` : ''}
      <li><span class="facts__ic">${ico('fa-truck')}</span><div><strong>Frais selon la zone</strong><small>Offerts au-delà d’un montant d’achat.</small></div></li>
      ${Number(s.min_order) ? html`<li><span class="facts__ic">${ico('fa-cart-shopping')}</span><div><strong>Commande minimum</strong><small>${fcfa(s.min_order)}</small></div></li>` : ''}
    </ul>
    <section class="info__sec"><h2>Zones et tarifs de livraison</h2>
    ${zones.length ? html`<div class="panel panel--flush"><div class="table-wrap"><table class="table"><thead><tr><th scope="col">Zone</th><th scope="col">Frais</th><th scope="col">Offerte dès</th><th scope="col">Délai</th></tr></thead><tbody>${zones.map((z) => html`<tr><th scope="row">${z.name}</th><td>${fcfa(z.fee)}</td><td>${z.free_from ? fcfa(z.free_from) : '—'}</td><td>${z.eta_text || '—'}</td></tr>`)}</tbody></table></div></div>` : html`<p class="muted">Les zones de livraison seront bientôt disponibles.</p>`}</section>
    <section class="info__sec"><h2>Modes de paiement</h2><ul class="paycards">${methods.map((m) => html`<li><span class="facts__ic">${ico(PAY_INFO[m]?.[0] || 'fa-check')}</span><div><strong>${PAY_INFO[m]?.[1] || PAYMENT_METHODS[m]}</strong><small>${PAY_INFO[m]?.[2] || ''}</small></div></li>`)}</ul></section>
    <p><a class="btn btn--primary btn--lg" href="/boutique">Commencer mes courses</a></p></div>`;
  ctx.html(layout(ctx, { title: 'Livraison et paiement', description: 'Zones, tarifs et modes de paiement.', body }));
}

export function legal(key, title) {
  return (ctx) => {
    const body = html`<div class="container container--narrow page"><h1>${title}</h1><div class="prose">${raw(sanitizeHtml(getSettings()[key]))}</div></div>`;
    ctx.html(layout(ctx, { title, body }));
  };
}

export function contactPage(ctx, { values = {}, errors = {}, status = 200, done = false } = {}) {
  const s = getSettings();
  const err = (k) => (errors[k] ? html`<p class="field__error" role="alert">${errors[k]}</p>` : '');
  const body = html`<div class="container page contact"><div><h1>Nous contacter</h1><p class="lead">Une question sur une commande, un produit, une livraison ? Écrivez-nous, nous répondons rapidement.</p>
    <ul class="facts facts--col">
      ${phoneList(s).length ? html`<li><span class="facts__ic">${ico('fa-phone')}</span><div><strong>Téléphones</strong><small>${phoneList(s).map((p, i) => html`${i ? ' · ' : ''}<a href="${p.href}">${p.show}</a>`)}</small></div></li>` : ''}
      ${s.whatsapp ? html`<li><span class="facts__ic">${ico('fa-whatsapp')}</span><div><strong>WhatsApp</strong><small><a href="https://wa.me/${String(s.whatsapp).replace(/\D/g, '')}" target="_blank" rel="noopener noreferrer">Discuter avec nous</a></small></div></li>` : ''}
      ${s.email ? html`<li><span class="facts__ic">${ico('fa-envelope')}</span><div><strong>E-mail</strong><small><a href="mailto:${s.email}">${s.email}</a></small></div></li>` : ''}
      ${s.hours ? html`<li><span class="facts__ic">${ico('fa-clock')}</span><div><strong>Horaires</strong><small>${s.hours}</small></div></li>` : ''}
      ${s.address ? html`<li><span class="facts__ic">${ico('fa-location-dot')}</span><div><strong>Adresse</strong><small>${s.address}</small></div></li>` : ''}
    </ul></div>
    <div>${done ? alertBox('success', 'Merci, votre message a bien été envoyé. Nous vous répondons rapidement.') : html`
    <form class="panel" method="post" action="/contact" novalidate data-loading><input type="hidden" name="_t" value="${publicFormToken()}"><div class="hp" aria-hidden="true"><label>Ne pas remplir<input name="website" tabindex="-1" autocomplete="off"></label></div>
      ${errors._ ? alertBox('error', errors._) : ''}
      <div class="field ${errors.name ? 'has-error' : ''}"><label class="field__label" for="m-name">Nom *</label><input class="input" id="m-name" name="name" value="${values.name || ''}" required maxlength="100">${err('name')}</div>
      <div class="field ${errors.phone ? 'has-error' : ''}"><label class="field__label" for="m-tel">Téléphone</label><input class="input" id="m-tel" name="phone" type="tel" value="${values.phone || ''}" maxlength="20">${err('phone')}</div>
      <div class="field ${errors.email ? 'has-error' : ''}"><label class="field__label" for="m-mail">E-mail</label><input class="input" id="m-mail" name="email" type="email" value="${values.email || ''}" maxlength="150">${err('email')}</div>
      <div class="field ${errors.message ? 'has-error' : ''}"><label class="field__label" for="m-msg">Message *</label><textarea class="input" id="m-msg" name="message" rows="5" required maxlength="2000">${values.message || ''}</textarea>${err('message')}</div>
      <button class="btn btn--primary" type="submit"><span class="btn__label">Envoyer</span><span class="btn__spinner" aria-hidden="true"></span></button></form>`}</div></div>`;
  ctx.html(layout(ctx, { title: 'Contact', body }), status);
}
export function contactSubmit(ctx) {
  limitForm(ctx, 'contact', 5, 3600 * 1000);
  if (ctx.body.website) return ctx.redirect('/contact?envoye=1');
  if (!checkPublicFormToken(ctx.body._t)) return contactPage(ctx, { values: ctx.body, errors: { _: 'Le formulaire a expiré, merci de renvoyer.' }, status: 422 });
  const { values, errors } = validate(ctx.body, { name: { label: 'Nom', required: true, max: 100 }, phone: { label: 'Téléphone', max: 20 }, email: { label: 'E-mail', type: 'email', max: 150 }, message: { label: 'Message', required: true, max: 2000, min: 5, type: 'textarea' } });
  if (!values.phone && !values.email) errors.phone = 'Indiquez un téléphone ou un e-mail pour que nous puissions vous répondre.';
  if (Object.keys(errors).length) return contactPage(ctx, { values: ctx.body, errors, status: 422 });
  db.run('INSERT INTO contact_messages (name, phone, email, message) VALUES (?,?,?,?)', values.name, values.phone, values.email, values.message);
  db.run("INSERT INTO notifications (type, title, body, link) VALUES ('message', ?, ?, '/admin/messages')", `Message de ${values.name}`, values.message.slice(0, 120));
  ctx.redirect('/contact?envoye=1');
}

export function sitemapPage(ctx) {
  const cats = db.all('SELECT name, slug FROM categories WHERE published = 1 ORDER BY sort_order');
  const body = html`<div class="container container--narrow page"><h1>Plan du site</h1><ul class="checklist"><li><a href="/">Accueil</a></li><li><a href="/boutique">Boutique</a></li>${cats.map((c) => html`<li>— <a href="/categorie/${c.slug}">${c.name}</a></li>`)}<li><a href="/promotions">Promotions</a></li><li><a href="/packs">Packs</a></li><li><a href="/livraison">Livraison et paiement</a></li><li><a href="/suivi">Suivre ma commande</a></li><li><a href="/contact">Contact</a></li><li><a href="/conditions-de-vente">Conditions de vente</a></li><li><a href="/mentions-legales">Mentions légales</a></li><li><a href="/confidentialite">Confidentialité</a></li></ul></div>`;
  ctx.html(layout(ctx, { title: 'Plan du site', body }));
}

export function sitemapXml(ctx) {
  const urls = ['/', '/boutique', '/promotions', '/packs', '/livraison', '/contact', '/conditions-de-vente', '/mentions-legales', '/confidentialite'];
  for (const c of db.all('SELECT slug FROM categories WHERE published = 1')) urls.push(`/categorie/${c.slug}`);
  for (const p of db.all("SELECT p.slug FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.published = 1 AND (p.category_id IS NULL OR c.published = 1)")) urls.push(`/produit/${p.slug}`);
  ctx.text(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${absoluteUrl(u)}</loc></url>`).join('\n')}\n</urlset>`, 200, 'application/xml; charset=utf-8');
}
export const robotsTxt = (ctx) => ctx.text(`User-agent: *\nDisallow: /admin\nDisallow: /panier\nDisallow: /commande\nDisallow: /suivi\nSitemap: ${absoluteUrl('/sitemap.xml')}\n`);
void slugify; void str;
