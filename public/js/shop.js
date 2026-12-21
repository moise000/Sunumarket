(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const fcfa = (n) => `${Math.round(n).toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')} FCFA`;

  // Menu mobile (rayons)
  const burger = $('.hdr__burger'); const drawer = $('#drawer');
  const setDrawer = (open) => { drawer.hidden = !open; burger.setAttribute('aria-expanded', String(open)); document.body.classList.toggle('nav-open', open); };
  if (burger) burger.addEventListener('click', () => setDrawer(drawer.hidden));
  { const sc = $('.drawer__scrim'); if (sc) sc.addEventListener('click', () => setDrawer(false)); }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawer && !drawer.hidden) { setDrawer(false); burger.focus(); } });

  // Message flottant
  const toast = $('.toast'); let timer;
  const say = (msg) => { toast.textContent = msg; toast.hidden = false; clearTimeout(timer); timer = setTimeout(() => { toast.hidden = true; }, 3200); };

  // Ajout au panier sans rechargement (repli : envoi classique du formulaire)
  $$('form[data-add]').forEach((f) => f.addEventListener('submit', async (e) => {
    if (!window.fetch) return;
    e.preventDefault();
    const btn = $('button[type=submit]', f); btn.disabled = true;
    try {
      const res = await fetch(f.action, { method: 'POST', body: new URLSearchParams(new FormData(f)), headers: { 'X-Requested-With': 'fetch', Accept: 'application/json' } });
      const data = await res.json();
      say(data.message || 'Panier mis à jour');
      const badge = $('[data-cart-count]');
      if (badge && typeof data.count === 'number') { badge.textContent = data.count; badge.hidden = data.count === 0; }
    } catch { f.submit(); return; }
    btn.disabled = false;
    if (btn.classList.contains('qadd__btn')) { btn.classList.add('is-done'); setTimeout(() => btn.classList.remove('is-done'), 1400); }
  }));

  // Rangées de produits défilantes
  $$('[data-rail]').forEach((r) => {
    const track = $('.rail__track', r); const prev = $('.rail__nav--prev', r); const next = $('.rail__nav--next', r);
    const sync = () => { const max = track.scrollWidth - track.clientWidth - 4; prev.hidden = track.scrollLeft < 8; next.hidden = track.scrollLeft >= max || max <= 0; };
    prev.addEventListener('click', () => track.scrollBy({ left: -track.clientWidth * 0.85, behavior: 'smooth' }));
    next.addEventListener('click', () => track.scrollBy({ left: track.clientWidth * 0.85, behavior: 'smooth' }));
    track.addEventListener('scroll', sync, { passive: true }); window.addEventListener('resize', sync); sync();
  });

  // Sélecteurs de quantité (− / +) ; dans le panier, la mise à jour est automatique
  $$('[data-qty]').forEach((box) => {
    const input = $('input', box); const form = box.closest('form');
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-step]'); if (!b) return;
      const min = Number(input.min || 1); const max = Number(input.max || 99);
      input.value = Math.min(max, Math.max(min, (Number(input.value) || min) + Number(b.dataset.step)));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  });
  const cartForm = $('form[action="/panier/modifier"]');
  if (cartForm) {
    let t; const later = () => { clearTimeout(t); cartForm.classList.add('is-saving'); t = setTimeout(() => cartForm.submit(), 700); };
    cartForm.addEventListener('change', later);
    $$('[data-remove]', cartForm).forEach((b) => b.addEventListener('click', () => { const i = $('input[type=number]', b.closest('li')); i.value = 0; later(); }));
    { const u = $('[data-cart-update]', cartForm); const a = u && u.closest('.cart__actions'); if (a) a.setAttribute('hidden', ''); }
  }

  // Suggestions de recherche instantanées (liste accessible au clavier)
  const sform = $('[data-search]');
  if (sform && window.fetch) {
    const input = $('.search__input', sform); const list = $('.search__list', sform);
    let items = []; let sel = -1; let seq = 0; let t;
    const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); sel = -1; };
    const paint = (q) => {
      list.innerHTML = items.length
        ? items.map((it, i) => `<li class="search__item" role="option" id="sg${i}"><a href="${esc(it.url)}"><span class="search__thumb">${it.img ? `<img src="${esc(it.img)}" alt="" width="44" height="44">` : esc(it.emoji)}</span><span class="search__name">${esc(it.name)}<small>${esc(it.unit)}</small></span><span class="search__price">${esc(it.price)}</span></a></li>`).join('') + `<li role="presentation"><a class="search__all" href="/boutique?q=${encodeURIComponent(q)}">Voir tous les résultats pour « ${esc(q)} »</a></li>`
        : `<li class="search__none" role="presentation">Aucun produit pour « ${esc(q)} »</li>`;
      list.hidden = false; input.setAttribute('aria-expanded', 'true'); sel = -1;
    };
    input.addEventListener('input', () => {
      clearTimeout(t); const q = input.value.trim();
      if (q.length < 2) { close(); return; }
      t = setTimeout(async () => {
        const my = ++seq;
        try { const r = await fetch(`/recherche/suggestions?q=${encodeURIComponent(q)}`, { headers: { Accept: 'application/json' } }); const d = await r.json(); if (my !== seq) return; items = d.items || []; paint(q); } catch { close(); }
      }, 160);
    });
    const mark = () => { $$('.search__item', list).forEach((li, i) => li.classList.toggle('is-sel', i === sel)); const li = $$('.search__item', list)[sel]; input.setAttribute('aria-activedescendant', li ? li.id : ''); };
    input.addEventListener('keydown', (e) => {
      if (list.hidden) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); mark(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(-1, sel - 1); mark(); }
      else if (e.key === 'Enter' && sel >= 0) { e.preventDefault(); location.href = items[sel].url; }
      else if (e.key === 'Escape') close();
    });
    document.addEventListener('click', (e) => { if (!sform.contains(e.target)) close(); });
  }

  // Paiement après commande : n'affiche que le numéro du mode choisi
  $$('form[data-payform]').forEach((f) => {
    const sel = $('[data-paymethod]', f); const ref = $('[data-payref]', f);
    const upd = () => { $$('[data-paybox]', f).forEach((b) => { b.hidden = b.dataset.paybox !== sel.value; }); ref.hidden = sel.value === 'cod'; };
    sel.addEventListener('change', upd); upd();
  });

  // Bouton « Copier » (numéro de paiement)
  $$('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); say('Numéro copié'); b.textContent = 'Copié ✓'; setTimeout(() => { b.textContent = 'Copier'; }, 2000); }
    catch { say(`Numéro : ${b.dataset.copy}`); }
  }));

  // Filtres du catalogue : envoi automatique
  $$('[data-autosubmit]').forEach((el) => el.addEventListener('change', () => el.form.submit()));

  // Galerie produit
  $$('[data-gallery]').forEach((g) => {
    const img = $('.pdp__main img', g); if (!img) return;
    $$('.pdp__thumbs a', g).forEach((a, i) => {
      if (i === 0) a.classList.add('is-active');
      a.addEventListener('click', (e) => { e.preventDefault(); img.src = a.dataset.full; img.srcset = `${a.dataset.full} 1x, ${a.dataset.full2} 2x`; $$('.pdp__thumbs a', g).forEach((x) => x.classList.toggle('is-active', x === a)); });
    });
  });

  // Commande : frais de livraison, total et champ de référence de paiement
  const form = $('form[data-checkout]');
  if (form) {
    const zone = $('[data-zone]', form); const feeEl = $('dd[data-fee]', form); const totalEl = $('[data-total]', form); const eta = $('[data-eta]', form);
    const upd = () => {
      const o = zone.selectedOptions[0]; const has = o && o.value;
      const fee = has ? Number(o.dataset.fee) : 0;
      feeEl.textContent = has ? (fee ? fcfa(fee) : 'Offerte') : 'Choisir la zone';
      totalEl.textContent = fcfa(Number(totalEl.dataset.base) + fee);
      $$('[data-pay-total]', form).forEach((e) => { e.textContent = fcfa(Number(totalEl.dataset.base) + fee); });
      eta.textContent = has && o.dataset.eta ? `Délai indicatif : ${o.dataset.eta}` : '';
    };
    zone.addEventListener('change', upd); upd();
    const ref = $('[data-ref]', form);
    const pay = () => { const chk = $('input[data-pay]:checked', form); const v = chk ? chk.value : undefined; ref.hidden = !(v === 'wave' || v === 'orange_money'); $$('[data-paybox]', form).forEach((b) => { b.hidden = b.dataset.paybox !== v; }); };
    $$('input[data-pay]', form).forEach((r) => r.addEventListener('change', pay)); pay();
  }
})();

/* Suivi en direct : interroge l’état de la commande et rafraîchit la page quand il change. */
(() => {
  const root = document.querySelector('[data-live]'); if (!root) return;
  const { live: code, tel } = root.dataset; let sig = root.dataset.sig; let busy = false; let notified = false;
  const typing = () => { const a = document.activeElement; return a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName); };
  const banner = (label) => {
    if (notified) return; notified = true;
    const b = document.createElement('div'); b.className = 'live-banner'; b.setAttribute('role', 'status');
    const t = document.createElement('span'); t.textContent = `Votre commande a évolué : ${label}.`;
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn btn--accent btn--sm'; btn.textContent = 'Actualiser';
    btn.addEventListener('click', () => location.reload()); b.append(t, btn); document.body.append(b);
  };
  const tick = async () => {
    if (busy || document.hidden) return; busy = true;
    try {
      const r = await fetch(`/suivi/etat?code=${encodeURIComponent(code)}&tel=${encodeURIComponent(tel)}`, { cache: 'no-store', headers: { Accept: 'application/json' } });
      if (!r.ok) return;
      const d = await r.json();
      if (d.ok && d.sig !== sig) { sig = d.sig; if (typing()) banner(d.label); else location.reload(); }
    } catch { /* hors ligne : on réessaie au prochain tour */ } finally { busy = false; }
  };
  const timer = setInterval(tick, 10000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  window.addEventListener('pagehide', () => clearInterval(timer));
})();
