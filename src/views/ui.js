import { html, raw } from '../lib/html.js';
import { imgUrl } from '../lib/media.js';
import { fcfa, priceOf } from '../lib/shop.js';
import { svgIcon } from './icons.js';

export const ico = (n, cls = '') => svgIcon(n, cls);

/** Image produit/catégorie optimisée, ou pastille emoji si aucune image. */
export function pic(src, alt, { w = 400, emoji = '🛒', cls = '', eager = false, sizes = '' } = {}) {
  if (!src) return html`<div class="pic pic--empty ${cls}" aria-hidden="true"><span>${emoji}</span></div>`;
  let sets = '';
  if (/res\.cloudinary\.com/.test(src)) {
    // Plusieurs largeurs : le téléphone choisit la plus petite qui suffit (économie de données importante sur mobile)
    const ws = [...new Set([0.5, 0.75, 1, 1.5, 2].map((k) => Math.min(2000, Math.max(80, Math.round((w * k) / 40) * 40))))];
    sets = ` srcset="${ws.map((x) => `${imgUrl(src, x)} ${x}w`).join(', ')}" sizes="${sizes || `${w}px`}"`;
  }
  return html`<div class="pic ${cls}"><img src="${imgUrl(src, w)}"${raw(sets)} alt="${alt}" width="${w}" height="${w}" ${eager ? raw('fetchpriority="high"') : raw('loading="lazy" decoding="async"')}></div>`;
}

export const stockBadge = (p) => {
  if (p.available <= 0) return html`<span class="stock stock--out">Rupture de stock</span>`;
  if (p.kind !== 'pack' && p.available <= p.low_stock) return html`<span class="stock stock--low">Plus que ${p.available}</span>`;
  return '';
};

export const priceBlock = (p) => {
  const pr = priceOf(p);
  return html`<p class="price"><strong class="price__now">${fcfa(pr.price)}</strong>${pr.old ? html` <s class="price__old">${fcfa(pr.old)}</s>` : ''}</p>`;
};

export function addForm(ctx, p, { back, qty = false } = {}) {
  const out = p.available <= 0;
  return html`<form class="add" method="post" action="/panier/ajouter" data-add>
    <input type="hidden" name="id" value="${p.id}"><input type="hidden" name="back" value="${back || ctx.path + ctx.url.search}">
    ${qty ? stepper('qty', 1, { max: Math.min(99, Math.max(1, p.available)), id: `q${p.id}` }) : ''}
    <button class="btn btn--primary ${qty ? 'btn--lg add__cta' : 'btn--block btn--sm'}" type="submit" ${out ? raw('disabled') : ''}>${ico('fa-cart-shopping')} ${out ? 'Indisponible' : 'Ajouter au panier'}</button></form>`;
}

/** Sélecteur de quantité (− 1 +). Fonctionne sans JavaScript (champ numérique). */
export const stepper = (name, value, { max = 99, min = 1, id, label = 'Quantité' } = {}) => html`<div class="qty" data-qty>
  <button class="qty__btn" type="button" data-step="-1" aria-label="Diminuer la quantité">${ico('fa-minus')}</button>
  <label class="sr-only" for="${id}">${label}</label><input class="qty__input" id="${id}" type="number" name="${name}" value="${value}" min="${min}" max="${max}" inputmode="numeric">
  <button class="qty__btn" type="button" data-step="1" aria-label="Augmenter la quantité">${ico('fa-plus')}</button></div>`;

export function productCard(ctx, p) {
  const pr = priceOf(p);
  const out = p.available <= 0;
  const saving = pr.old ? pr.old - pr.price : 0;
  return html`<article class="pcard ${out ? 'is-out' : ''}" data-cat="${p.category_slug || (p.kind === 'pack' ? 'packs' : '')}">
    <div class="pcard__media">
      <a class="pcard__img" href="/produit/${p.slug}" tabindex="-1" aria-hidden="true">${pic(p.image, p.name, { sizes: '(max-width: 560px) 46vw, (max-width: 960px) 30vw, 240px', emoji: p.category_emoji || (p.kind === 'pack' ? '🎁' : '🛒') })}</a>
      <div class="pcard__tags">${pr.promo ? html`<span class="tag tag--promo">−${pr.pct}%</span>` : ''}${p.kind === 'pack' ? html`<span class="tag tag--pack">Pack</span>` : ''}</div>
      ${out ? html`<span class="pcard__out">Rupture de stock</span>` : html`<form class="qadd" method="post" action="/panier/ajouter" data-add>
        <input type="hidden" name="id" value="${p.id}"><input type="hidden" name="qty" value="1"><input type="hidden" name="back" value="${ctx.path + ctx.url.search}">
        <button class="qadd__btn" type="submit" aria-label="Ajouter ${p.name} au panier"><span class="qadd__plus">${ico('fa-plus')}</span><span class="qadd__ok">${ico('fa-check')}</span></button></form>`}
    </div>
    <div class="pcard__body">
      <h3 class="pcard__name"><a href="/produit/${p.slug}">${p.name}</a></h3>
      <p class="pcard__unit">${p.unit_label || p.brand || ''}</p>
      <div class="pcard__foot"><p class="price"><strong class="price__now">${fcfa(pr.price)}</strong></p>
      ${saving ? html`<p class="pcard__save"><s>${fcfa(pr.old)}</s> <span>−${fcfa(saving)}</span></p>` : ''}</div>${!out && p.kind !== 'pack' && p.available <= p.low_stock ? html`<span class="stock stock--low">Plus que ${p.available}</span>` : ''}
    </div>
  </article>`;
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

export const crumbs = (items) => html`<nav class="crumbs" aria-label="Fil d’Ariane"><ol>${items.map((it, i) => html`<li>${it.href && i < items.length - 1 ? html`<a href="${it.href}">${it.label}</a>` : html`<span ${i === items.length - 1 ? raw('aria-current="page"') : ''}>${it.label}</span>`}</li>`)}</ol></nav>`;

export const alertBox = (kind, message) => html`<div class="alert alert--${kind}" role="${kind === 'error' ? 'alert' : 'status'}"><span>${message}</span></div>`;

export const sectionHead = (title, { href, link = 'Tout voir' } = {}) => html`<div class="sec-head"><h2>${title}</h2>${href ? html`<a class="link-arrow" href="${href}">${link} →</a>` : ''}</div>`;
