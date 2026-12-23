import { html, raw, formatDateTime, esc } from '../../lib/html.js';
import { db } from '../../db.js';
import { HttpError } from '../../lib/http.js';
import { setFlash } from '../../lib/security.js';
import { adminLayout, csrf, ico, pill, pagination } from '../../views/admin.js';
import { ORDER_STATUS, ORDER_STEPS, ORDER_TONE, PAYMENT_METHODS, PAYMENT_STATUS } from '../../lib/constants.js';
import { fcfa, setOrderStatus } from '../../lib/shop.js';
import { getSettings } from '../../lib/settings.js';
import { searchClause } from '../../lib/adminsearch.js';
import { messageFor, whatsappEnabled } from '../../lib/notify.js';

const PER = 20;
const like = (q) => `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;

export function ordersList(ctx) {
  const q = String(ctx.query.q || '').trim().slice(0, 60);
  const st = Object.hasOwn(ORDER_STATUS, ctx.query.statut) ? ctx.query.statut : '';
  const page = Math.max(1, parseInt(ctx.query.page, 10) || 1);
  const toValidate = "payment_method != 'cod' AND payment_status = 'pending' AND status != 'cancelled'";
  const pay = ctx.query.paiement === 'a_valider' ? 'a_valider' : '';
  const where = []; const args = [];
  if (pay) where.push(toValidate);
  if (st) { where.push('status = ?'); args.push(st); }
  if (q) { const c = searchClause({ from: 'orders', idExpr: 'orders.id', cols: ['code', 'customer_name', 'phone', 'payment_ref'], q }); where.push(c.sql); args.push(...c.args); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.value(`SELECT COUNT(*) FROM orders ${w}`, ...args);
  const rows = db.all(`SELECT * FROM orders ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, ...args, PER, (page - 1) * PER);
  if (ctx.query.format === 'suggest') return ctx.json({ total, items: rows.slice(0, 8).map((o) => ({ title: `${o.code} — ${o.customer_name}`, sub: `${o.phone} · ${fcfa(o.total)} · ${ORDER_STATUS[o.status] || o.status}`, href: `/admin/commandes/${o.id}` })) });
  const counts = Object.fromEntries(db.all('SELECT status, COUNT(*) AS n FROM orders GROUP BY status').map((r) => [r.status, r.n]));
  const nPay = db.value(`SELECT COUNT(*) FROM orders WHERE ${toValidate}`);
  const exportQs = new URLSearchParams({ ...(st ? { statut: st } : {}), ...(q ? { q } : {}) }).toString();
  const body = html`
  <p class="exportbar"><a class="btn btn--ghost btn--sm" href="/admin/export/commandes.csv${exportQs ? '?' + exportQs : ''}">${ico('fa-download')} Exporter ces commandes (Excel)</a> <a class="btn btn--ghost btn--sm" href="/admin/export/clients.csv">${ico('fa-download')} Exporter les clients</a></p>
  <nav class="chips" aria-label="Filtrer par statut">
    <a class="chip ${st || pay ? '' : 'is-active'}" href="/admin/commandes">Toutes</a>
    <a class="chip chip--alert ${pay ? 'is-active' : ''}" href="/admin/commandes?paiement=a_valider">Paiement à valider <span>${nPay}</span></a>
    ${Object.entries(ORDER_STATUS).map(([k, l]) => html`<a class="chip ${st === k ? 'is-active' : ''}" href="/admin/commandes?statut=${k}">${l} <span>${counts[k] || 0}</span></a>`)}
  </nav>
  <div class="panel">
    <form class="toolbar" method="get" action="/admin/commandes" role="search">
      ${st ? html`<input type="hidden" name="statut" value="${st}">` : ''}${pay ? html`<input type="hidden" name="paiement" value="${pay}">` : ''}
      <label class="sr-only" for="o-q">Rechercher</label><input class="input" id="o-q" type="search" name="q" value="${q}" placeholder="Code, nom ou téléphone…" maxlength="60">
      <button class="btn btn--ghost btn--sm" type="submit">${ico('fa-filter')} Rechercher</button>
      <span class="toolbar__count muted">${total} commande${total > 1 ? 's' : ''}</span>
    </form>
    ${rows.length ? html`<div class="table-wrap"><table class="table table--cards">
      <thead><tr><th scope="col">Commande</th><th scope="col">Client</th><th scope="col">Zone</th><th scope="col">Total</th><th scope="col">Paiement</th><th scope="col">Statut</th><th scope="col">Date</th><th scope="col">Action</th></tr></thead>
      <tbody>${rows.map((o) => html`<tr>
        <td data-label="Commande" class="table__main"><a href="/admin/commandes/${o.id}">${o.code}</a></td>
        <td data-label="Client">${o.customer_name}<br><small class="muted">${o.phone}</small></td>
        <td data-label="Zone">${o.zone_name || '—'}</td>
        <td data-label="Total">${fcfa(o.total)}</td>
        <td data-label="Paiement">${PAYMENT_METHODS[o.payment_method].split(' (')[0]} ${o.payment_status === 'paid' ? pill('Payé', 'success') : o.payment_status === 'refunded' ? pill('Remboursé', 'neutral') : o.payment_method !== 'cod' ? pill(o.payment_ref ? 'Réf. reçue' : 'À payer', o.payment_ref ? 'info' : 'accent') : ''}</td>
        <td data-label="Statut">${pill(ORDER_STATUS[o.status], ORDER_TONE[o.status])}</td>
        <td data-label="Date">${formatDateTime(o.created_at)}</td>
        <td data-label="Action" class="table__actions">${rowAction(ctx, o)}</td></tr>`)}</tbody></table></div>` : html`<div class="empty"><p>Aucune commande.</p></div>`}
    ${pagination({ page, pages: Math.max(1, Math.ceil(total / PER)), path: '/admin/commandes', query: { q, statut: st, paiement: pay } })}
  </div>`;
  ctx.html(adminLayout(ctx, { title: 'Commandes', active: 'orders', body }));
}

/** Bouton d’action rapide de la liste : fait avancer la commande d’une étape. */
function rowAction(ctx, o) {
  const f = (action, fields, label, cls = 'btn--primary') => html`<form method="post" action="/admin/commandes/${o.id}/${action}" data-loading>${csrf(ctx)}<input type="hidden" name="back" value="list">${raw(Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${k}" value="${v}">`).join(''))}<button class="btn ${cls} btn--sm" type="submit"><span class="btn__label">${label}</span><span class="btn__spinner" aria-hidden="true"></span></button></form>`;
  const open = html`<a class="btn btn--ghost btn--sm" href="/admin/commandes/${o.id}">Ouvrir</a>`;
  if (o.status === 'cancelled' || o.status === 'delivered') return open;
  const mobilePay = o.payment_method !== 'cod' && o.payment_status === 'pending';
  const nx = NEXT[o.status];
  const main = mobilePay && o.status !== 'out_for_delivery'
    ? f('paiement', { payment_status: 'paid' }, 'Valider le paiement', 'btn--accent')
    : o.status === 'preparing' && !o.delivery_person_id ? html`<a class="btn btn--primary btn--sm" href="/admin/commandes/${o.id}">Assigner un livreur</a>`
    : mobilePay ? html`<a class="btn btn--accent btn--sm" href="/admin/commandes/${o.id}">Valider le paiement</a>`
    : f('statut', { status: nx.to }, nx.label);
  return html`<div class="rowact">${main}${open}</div>`;
}

const loadOrder = (ctx) => {
  const o = db.get('SELECT * FROM orders WHERE id = ?', Number(ctx.params.id) || 0);
  if (!o) throw new HttpError(404, 'Commande introuvable.');
  return o;
};
const waLink = (phone) => { const d = String(phone).replace(/\D/g, ''); return d.length === 9 ? `https://wa.me/221${d}` : d.length >= 10 ? `https://wa.me/${d}` : ''; };

const NEXT = {
  new: { to: 'confirmed', label: 'Confirmer la commande', icon: 'fa-check' },
  confirmed: { to: 'preparing', label: 'Lancer la préparation', icon: 'fa-box' },
  preparing: { to: 'out_for_delivery', label: 'Envoyer en livraison', icon: 'fa-truck' },
  out_for_delivery: { to: 'delivered', label: 'Marquer comme livrée', icon: 'fa-check' },
};
/** Transitions autorisées (une commande livrée est définitive ; une annulée peut être rétablie). */
const ALLOWED = {
  new: ['confirmed', 'cancelled'], confirmed: ['preparing', 'cancelled'], preparing: ['out_for_delivery', 'cancelled'],
  out_for_delivery: ['delivered', 'cancelled'], delivered: [], cancelled: ['new'],
};
const EV_LABEL = { payment: 'Paiement', driver: 'Livreur' };

export function orderDetail(ctx) {
  const o = loadOrder(ctx);
  const s = getSettings();
  const items = db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', o.id);
  const events = db.all('SELECT * FROM order_events WHERE order_id = ? ORDER BY id DESC', o.id);
  const people = db.all('SELECT id, name, phone FROM delivery_people WHERE active = 1 OR id = ? ORDER BY name', o.delivery_person_id || 0);
  const driver = people.find((p) => p.id === o.delivery_person_id);
  const wa = waLink(o.phone);
  const waText = messageFor(o, o.status);
  const waMsg = wa && waText ? `${wa}?text=${encodeURIComponent(waText)}` : wa;
  const outbox = db.all("SELECT * FROM wa_outbox WHERE order_id = ? AND kind <> 'staff_new' ORDER BY id DESC LIMIT 20", o.id);
  const WAST = { sent: ['Envoyé', 'success'], pending: ['En cours d’envoi', 'accent'], failed: ['Échec', 'danger'], manual: ['À envoyer', 'accent'] };
  const mobile = o.payment_method !== 'cod';
  const next = NEXT[o.status];
  const cur = ORDER_STEPS.indexOf(o.status);
  const needPay = mobile && o.payment_status !== 'paid';
  const items_n = items.reduce((n, i) => n + i.qty, 0);
  const btn = (label, ic, cls = 'btn--primary') => html`<button class="btn ${cls}" type="submit"><span class="btn__label">${ic ? ico(ic) : ''} ${label}</span><span class="btn__spinner" aria-hidden="true"></span></button>`;
  const body = html`
  <header class="ohead">
    <div class="ohead__id"><span class="muted">Commande</span><strong>${o.code}</strong><small class="muted">${formatDateTime(o.created_at)} · ${items_n} article${items_n > 1 ? 's' : ''}</small></div>
    <div class="ohead__state">${pill(ORDER_STATUS[o.status], ORDER_TONE[o.status])} ${o.payment_status === 'paid' ? pill('Payée', 'success') : o.payment_status === 'refunded' ? pill('Remboursée', 'neutral') : pill('Paiement en attente', 'accent')}</div>
    <div class="ohead__total"><span class="muted">Total</span><strong>${fcfa(o.total)}</strong></div>
  </header>

  ${o.status === 'cancelled' ? html`<div class="alert alert--error" role="status"><span>Cette commande est annulée. Les articles ont été remis en stock.${o.payment_status === 'paid' ? ' Le paiement est encore marqué « payé » : pensez à rembourser le client puis à l’indiquer ci-dessous.' : ''}</span></div>` : html`
  <ol class="otrack" aria-label="Avancement de la commande">${ORDER_STEPS.map((k, i) => html`<li class="${i < cur ? 'is-done' : i === cur ? 'is-current' : ''}" ${i === cur ? raw('aria-current="step"') : ''}><span class="otrack__dot">${i < cur ? ico('fa-check') : i + 1}</span><span>${ORDER_STATUS[k]}</span></li>`)}</ol>`}

  <section class="panel oaction" aria-label="Action suivante">
    ${next ? html`
    <div class="oaction__main">
      <div><h2>Étape suivante</h2>
        <p class="muted">${o.status === 'new' ? 'Vérifiez les articles, le stock et l’adresse, puis confirmez la commande.' : o.status === 'confirmed' ? 'Préparez les articles et préparez le colis.' : o.status === 'preparing' ? (driver ? `Livreur assigné : ${driver.name}.` : 'Assignez un livreur avant l’envoi en livraison.') : 'Confirmez la livraison une fois le colis remis au client.'}</p>
        ${needPay && ['out_for_delivery'].includes(o.status) ? html`<p class="oaction__warn">${ico('fa-clock')} Paiement ${PAYMENT_METHODS[o.payment_method]} non validé : il sera nécessaire avant de clôturer la livraison.</p>` : ''}
        ${needPay && o.status === 'new' ? html`<p class="oaction__warn">${ico('fa-clock')} Paiement ${PAYMENT_METHODS[o.payment_method]} pas encore reçu${o.payment_ref ? ` (référence indiquée : ${o.payment_ref})` : ''}. Vous pouvez confirmer dès réception.</p>` : ''}
      </div>
      <form method="post" action="/admin/commandes/${o.id}/statut" data-loading>${csrf(ctx)}<input type="hidden" name="status" value="${next.to}">${btn(next.label, next.icon)}</form>
    </div>` : o.status === 'delivered' ? html`<div class="oaction__main"><div><h2>Commande terminée</h2><p class="muted">Livrée le ${formatDateTime(events.find((e) => e.status === 'delivered')?.created_at || o.updated_at)}.</p></div></div>`
    : html`<div class="oaction__main"><div><h2>Commande annulée</h2><p class="muted">Vous pouvez la rétablir : le stock sera de nouveau réservé.</p></div>
      <form method="post" action="/admin/commandes/${o.id}/statut" data-loading>${csrf(ctx)}<input type="hidden" name="status" value="new">${btn('Rétablir la commande', 'fa-check', 'btn--ghost')}</form></div>`}
    <div class="oaction__side">
      ${waMsg ? html`<a class="btn btn--ghost btn--sm" href="${waMsg}" target="_blank" rel="noopener">Prévenir le client (WhatsApp)</a>` : ''}
      <a class="btn btn--ghost btn--sm" href="/admin/commandes/${o.id}/bon" target="_blank" rel="noopener">${ico('fa-print')} Bon de livraison</a>
      ${ALLOWED[o.status].includes('cancelled') ? html`<details class="cancel"><summary class="btn btn--danger-ghost btn--sm">Annuler la commande</summary>
        <form class="adm-form" method="post" action="/admin/commandes/${o.id}/statut" data-loading>${csrf(ctx)}<input type="hidden" name="status" value="cancelled">
          <div class="field"><label class="field__label" for="cr">Motif de l’annulation (obligatoire)</label><input class="input" id="cr" name="note" maxlength="200" required placeholder="Ex. client injoignable, rupture de stock…"></div>
          <button class="btn btn--danger btn--sm" type="submit"><span class="btn__label">Confirmer l’annulation</span><span class="btn__spinner" aria-hidden="true"></span></button>
          <p class="field__help">Les articles sont remis en stock automatiquement.</p></form></details>` : ''}
    </div>
  </section>

  <div class="order-grid">
    <section class="panel">
      <h2>Articles</h2>
      <div class="table-wrap"><table class="table table--simple"><thead><tr><th>Article</th><th class="num">Prix</th><th class="num">Qté</th><th class="num">Total</th></tr></thead><tbody>
        ${items.map((i) => html`<tr><td>${i.name}${i.unit_label ? html`<br><small class="muted">${i.unit_label}</small>` : ''}</td><td class="num">${fcfa(i.unit_price)}</td><td class="num">${i.qty}</td><td class="num">${fcfa(i.line_total)}</td></tr>`)}
        <tr><td colspan="3" class="num">Sous-total</td><td class="num">${fcfa(o.subtotal)}</td></tr>
        ${o.discount ? html`<tr><td colspan="3" class="num">Remise ${o.coupon_code ? `(${o.coupon_code})` : ''}</td><td class="num">− ${fcfa(o.discount)}</td></tr>` : ''}
        <tr><td colspan="3" class="num">Livraison (${o.zone_name || '—'})</td><td class="num">${o.delivery_fee ? fcfa(o.delivery_fee) : 'Offerte'}</td></tr>
        <tr class="total-row"><td colspan="3" class="num"><strong>Total</strong></td><td class="num"><strong>${fcfa(o.total)}</strong></td></tr>
      </tbody></table></div>
    </section>
    <section class="panel">
      <h2>Client et livraison</h2>
      <p><strong>${o.customer_name}</strong><br><a href="tel:${o.phone}">${ico('fa-phone')} ${o.phone}</a>${wa ? html` · <a href="${wa}" target="_blank" rel="noopener">WhatsApp</a>` : ''}${o.email ? html`<br>${o.email}` : ''}</p>
      <p>${o.address}${o.landmark ? html`<br><small class="muted">Repère : ${o.landmark}</small>` : ''}<br><small class="muted">Zone : ${o.zone_name || '—'}</small></p>
      ${o.note ? html`<p class="callout"><strong>Note du client :</strong> ${o.note}</p>` : ''}
    </section>
    <section class="panel">
      <h2>Paiement</h2>
      <dl class="kv"><dt>Mode</dt><dd>${PAYMENT_METHODS[o.payment_method]}</dd>
        <dt>État</dt><dd>${o.payment_status === 'paid' ? pill('Payé', 'success') : o.payment_status === 'refunded' ? pill('Remboursé', 'neutral') : pill('En attente', 'accent')}</dd>
        <dt>Montant attendu</dt><dd><strong>${fcfa(o.total)}</strong></dd>
        ${mobile ? html`<dt>Référence du client</dt><dd>${o.payment_ref ? html`<code>${o.payment_ref}</code>` : html`<span class="muted">Pas encore indiquée</span>`}</dd>` : ''}</dl>
      ${mobile && o.payment_status === 'pending' ? html`<p class="field__help">Vérifiez dans votre application ${PAYMENT_METHODS[o.payment_method]} que ${fcfa(o.total)} sont bien arrivés${o.payment_ref ? ` (réf. ${o.payment_ref})` : ''}, puis validez.</p>` : ''}
      ${o.status === 'cancelled' && o.payment_status === 'paid' ? '' : ''}
      <div class="btnrow">
        ${o.payment_status !== 'paid' && o.status !== 'cancelled' ? html`<form method="post" action="/admin/commandes/${o.id}/paiement" data-loading>${csrf(ctx)}<input type="hidden" name="payment_status" value="paid">${btn(mobile ? 'Valider le paiement reçu' : 'Marquer comme encaissé', 'fa-check', 'btn--accent btn--sm')}</form>` : ''}
        ${o.payment_status === 'paid' ? html`<form method="post" action="/admin/commandes/${o.id}/paiement" data-loading>${csrf(ctx)}<input type="hidden" name="payment_status" value="refunded">${btn('Marquer remboursé', '', 'btn--ghost btn--sm')}</form>
          <form method="post" action="/admin/commandes/${o.id}/paiement" data-loading>${csrf(ctx)}<input type="hidden" name="payment_status" value="pending">${btn('Remettre en attente', '', 'btn--ghost btn--sm')}</form>` : ''}
        ${o.payment_status === 'refunded' ? html`<form method="post" action="/admin/commandes/${o.id}/paiement" data-loading>${csrf(ctx)}<input type="hidden" name="payment_status" value="pending">${btn('Remettre en attente', '', 'btn--ghost btn--sm')}</form>` : ''}
      </div>
    </section>
    <section class="panel">
      <h2>Livreur</h2>
      <form class="adm-form" method="post" action="/admin/commandes/${o.id}/livreur" data-loading>${csrf(ctx)}
        <div class="field"><label class="field__label" for="lv">Livreur assigné</label><select class="input" id="lv" name="delivery_person_id"><option value="">— Aucun —</option>${people.map((p) => html`<option value="${p.id}" ${p.id === o.delivery_person_id ? raw('selected') : ''}>${p.name}${p.phone ? ` (${p.phone})` : ''}</option>`)}</select></div>
        <button class="btn btn--primary btn--sm" type="submit"><span class="btn__label">Assigner</span><span class="btn__spinner" aria-hidden="true"></span></button>
        ${people.length ? '' : html`<p class="field__help">Aucun livreur actif. <a href="/admin/livreurs">Ajouter un livreur</a>.</p>`}
      </form>
    </section>
    <section class="panel opanel--wide">
      <h2>Messages WhatsApp au client</h2>
      <p class="field__help">${whatsappEnabled() ? 'Envoi automatique activé : le client est prévenu à chaque étape.' : 'Envoi automatique non configuré : cliquez sur « Envoyer » pour ouvrir WhatsApp avec le message déjà écrit.'}</p>
      ${outbox.length ? html`<ul class="list">${outbox.map((m) => html`<li><span>${pill(WAST[m.status]?.[0] || m.status, WAST[m.status]?.[1] || 'neutral')} <small class="muted">${m.body}</small>${m.error ? html`<br><small class="muted">${m.error}</small>` : ''}</span>
        <span class="rowact">${m.status === 'manual' || m.status === 'failed' ? html`<a class="btn btn--ghost btn--sm" href="https://wa.me/${m.phone}?text=${encodeURIComponent(m.body)}" target="_blank" rel="noopener">Envoyer</a><form method="post" action="/admin/commandes/${o.id}/message/${m.id}" class="inline">${csrf(ctx)}<button class="btn btn--ghost btn--sm" type="submit">C’est fait</button></form>` : html`<small class="muted">${formatDateTime(m.sent_at || m.created_at)}</small>`}</span></li>`)}</ul>` : html`<p class="muted">Aucun message pour cette commande.</p>`}
    </section>
    <section class="panel opanel--wide">
      <h2>Historique</h2>
      <ul class="list">${events.map((e) => html`<li><span>${pill(ORDER_STATUS[e.status] || EV_LABEL[e.status] || e.status, ORDER_TONE[e.status] || 'neutral')}${e.note ? html`<br><small class="muted">${e.note}</small>` : ''}</span><small class="muted">${formatDateTime(e.created_at)}</small></li>`)}</ul>
    </section>
  </div>`;
  ctx.html(adminLayout(ctx, { title: `Commande ${o.code}`, active: 'orders', body, actions: html`<a class="btn btn--ghost" href="/admin/commandes">← Toutes les commandes</a>` }));
}

export function orderStatus(ctx) {
  const o = loadOrder(ctx);
  const status = String(ctx.body.status || '');
  const note = String(ctx.body.note || '').trim().slice(0, 200);
  const back = () => ctx.redirect(ctx.body.back === 'list' ? '/admin/commandes' : `/admin/commandes/${o.id}`);
  const fail = (m) => { setFlash(ctx, 'error', m); back(); };
  if (!Object.hasOwn(ORDER_STATUS, status)) throw new HttpError(400, 'Statut invalide.');
  if (status === o.status) return back();
  if (!ALLOWED[o.status].includes(status)) return fail(`Passage impossible : « ${ORDER_STATUS[o.status]} » → « ${ORDER_STATUS[status]} ».`);
  if (status === 'cancelled' && !note) return fail('Indiquez le motif de l’annulation.');
  if (status === 'out_for_delivery' && !o.delivery_person_id) return fail('Assignez d’abord un livreur à cette commande.');
  if (status === 'delivered' && o.payment_method !== 'cod' && o.payment_status !== 'paid') return fail('Validez d’abord le paiement reçu avant de clôturer la livraison.');
  setOrderStatus(o.id, status, note || (status === 'delivered' && o.payment_method === 'cod' ? 'Espèces encaissées à la livraison' : ''));
  setFlash(ctx, 'success', status === 'cancelled' ? 'Commande annulée, stock remis à jour.' : `Commande : ${ORDER_STATUS[status].toLowerCase()}.`);
  back();
}

export function orderDriver(ctx) {
  const o = loadOrder(ctx);
  const id = Number(ctx.body.delivery_person_id) || null;
  const p = id && db.get('SELECT id, name FROM delivery_people WHERE id = ?', id);
  if (id && !p) throw new HttpError(400, 'Livreur introuvable.');
  db.tx(() => {
    db.run("UPDATE orders SET delivery_person_id = ?, updated_at = datetime('now') WHERE id = ?", id, o.id);
    db.run('INSERT INTO order_events (order_id, status, note) VALUES (?,?,?)', o.id, 'driver', p ? `Livreur assigné : ${p.name}` : 'Livreur retiré');
  });
  setFlash(ctx, 'success', id ? 'Livreur assigné.' : 'Livreur retiré.');
  ctx.redirect(`/admin/commandes/${o.id}`);
}

export function orderPayment(ctx) {
  const o = loadOrder(ctx);
  const s = String(ctx.body.payment_status || '');
  if (!Object.hasOwn(PAYMENT_STATUS, s)) throw new HttpError(400, 'État invalide.');
  if (s !== o.payment_status) {
    const note = { paid: o.payment_method === 'cod' ? 'Paiement encaissé' : `Paiement validé${o.payment_ref ? ` (réf. ${o.payment_ref})` : ''}`, refunded: 'Paiement remboursé au client', pending: 'Paiement remis en attente' }[s];
    db.tx(() => {
      db.run("UPDATE orders SET payment_status = ?, updated_at = datetime('now') WHERE id = ?", s, o.id);
      db.run('INSERT INTO order_events (order_id, status, note) VALUES (?,?,?)', o.id, 'payment', note);
    });
  }
  setFlash(ctx, 'success', 'Paiement mis à jour.');
  ctx.redirect(ctx.body.back === 'list' ? '/admin/commandes' : `/admin/commandes/${o.id}`);
}

/** Bon de livraison imprimable (page autonome, sans menu). */
export function orderSlip(ctx) {
  const o = loadOrder(ctx); const s = getSettings();
  const items = db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', o.id);
  const driver = o.delivery_person_id ? db.get('SELECT name, phone FROM delivery_people WHERE id = ?', o.delivery_person_id) : null;
  const css = 'body{font:14px/1.5 system-ui,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0}table{border-collapse:collapse;width:100%;margin:16px 0}td,th{border-bottom:1px solid #ccc;padding:6px;text-align:left}.r{text-align:right}.box{border:1px solid #999;padding:10px;margin:10px 0}@media print{button{display:none}}';
  ctx.html('<!doctype html>' + html`<html lang="fr"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Bon ${o.code}</title><link rel="stylesheet" href="/css/slip.css"></head><body>
    <button type="button" data-print>Imprimer</button>
    <h1>${s.site_name} — Bon de livraison ${o.code}</h1><p>${formatDateTime(o.created_at)}</p>
    <div class="box"><strong>${o.customer_name}</strong> — ${o.phone}<br>${o.address}${o.landmark ? ` (${o.landmark})` : ''}<br>Zone : ${o.zone_name}${driver ? html`<br>Livreur : ${driver.name} ${driver.phone}` : ''}</div>
    <table><thead><tr><th>Article</th><th class="r">Qté</th><th class="r">Total</th></tr></thead><tbody>${items.map((i) => html`<tr><td>${i.name} ${i.unit_label}</td><td class="r">${i.qty}</td><td class="r">${fcfa(i.line_total)}</td></tr>`)}</tbody></table>
    <p class="r">Sous-total : ${fcfa(o.subtotal)}${o.discount ? ` · Remise : −${fcfa(o.discount)}` : ''} · Livraison : ${fcfa(o.delivery_fee)}</p>
    <h2 class="r">À encaisser : ${o.payment_status === 'paid' ? '0 FCFA (déjà payé)' : fcfa(o.total)}</h2>
    ${o.note ? html`<p>Note : ${o.note}</p>` : ''}
    <script src="/js/slip.js"></script></body></html>`);
  void css; void esc;
}

// ───────────── Clients (regroupés par téléphone) ─────────────
export function customersList(ctx) {
  const q = String(ctx.query.q || '').trim().slice(0, 60);
  const page = Math.max(1, parseInt(ctx.query.page, 10) || 1);
  const cs = q ? searchClause({ from: 'orders', idExpr: 'orders.id', cols: ['customer_name', 'phone'], q }) : null;
  const w = cs ? `WHERE ${cs.sql}` : ''; const a = cs ? cs.args : [];
  const total = db.value(`SELECT COUNT(DISTINCT phone) FROM orders ${w}`, ...a);
  const rows = db.all(`SELECT phone, MAX(customer_name) AS name, MAX(zone_name) AS zone, COUNT(*) AS n, SUM(CASE WHEN status <> 'cancelled' THEN total ELSE 0 END) AS spent, MAX(created_at) AS last FROM orders ${w} GROUP BY phone ORDER BY last DESC LIMIT ? OFFSET ?`, ...a, PER, (page - 1) * PER);
  if (ctx.query.format === 'suggest') return ctx.json({ total, items: rows.slice(0, 8).map((r) => ({ title: r.name, sub: `${r.phone} · ${r.n} commande${r.n > 1 ? 's' : ''} · ${fcfa(r.spent)}`, href: `/admin/commandes?q=${encodeURIComponent(r.phone)}` })) });
  const body = html`<div class="panel">
    <form class="toolbar" method="get" action="/admin/clients" role="search"><label class="sr-only" for="c-q">Rechercher</label><input class="input" id="c-q" type="search" name="q" value="${q}" placeholder="Nom ou téléphone…" maxlength="60"><button class="btn btn--ghost btn--sm" type="submit">${ico('fa-filter')} Rechercher</button><span class="toolbar__count muted">${total} client${total > 1 ? 's' : ''}</span></form>
    ${rows.length ? html`<div class="table-wrap"><table class="table table--cards"><thead><tr><th scope="col">Client</th><th scope="col">Téléphone</th><th scope="col">Zone</th><th scope="col">Commandes</th><th scope="col">Total dépensé</th><th scope="col">Dernière</th></tr></thead><tbody>
    ${rows.map((r) => html`<tr><td data-label="Client" class="table__main"><a href="/admin/commandes?q=${encodeURIComponent(r.phone)}">${r.name}</a></td><td data-label="Téléphone">${r.phone}</td><td data-label="Zone">${r.zone || '—'}</td><td data-label="Commandes">${r.n}</td><td data-label="Total dépensé">${fcfa(r.spent)}</td><td data-label="Dernière">${formatDateTime(r.last)}</td></tr>`)}</tbody></table></div>` : html`<div class="empty"><p>Aucun client.</p></div>`}
    ${pagination({ page, pages: Math.max(1, Math.ceil(total / PER)), path: '/admin/clients', query: { q } })}</div>`;
  ctx.html(adminLayout(ctx, { title: 'Clients', active: 'customers', body }));
}

// ───────────── Stock ─────────────
export function stockPage(ctx) {
  const q = String(ctx.query.q || '').trim().slice(0, 60); const low = ctx.query.bas === '1';
  const page = Math.max(1, parseInt(ctx.query.page, 10) || 1);
  const where = ["kind = 'product'"]; const args = [];
  if (q) { const c = searchClause({ from: 'products', idExpr: 'products.id', cols: ['name', 'sku', 'brand'], q, baseWhere: "kind = 'product'" }); where.push(c.sql); args.push(...c.args); }
  if (low) where.push('stock <= low_stock');
  const w = 'WHERE ' + where.join(' AND ');
  const total = db.value(`SELECT COUNT(*) FROM products ${w}`, ...args);
  const rows = db.all(`SELECT id, name, unit_label, stock, low_stock FROM products ${w} ORDER BY stock, name LIMIT 30 OFFSET ?`, ...args, (page - 1) * 30);
  if (ctx.query.format === 'suggest') return ctx.json({ total, items: rows.slice(0, 8).map((p) => ({ title: p.name, sub: `${p.unit_label || ''} · stock : ${p.stock}`, href: `/admin/produits/${p.id}` })) });
  const moves = db.all('SELECT m.*, p.name FROM stock_movements m JOIN products p ON p.id = m.product_id ORDER BY m.id DESC LIMIT 8');
  const body = html`<div class="panel">
    <form class="toolbar" method="get" action="/admin/stock" role="search"><label class="sr-only" for="s-q">Rechercher</label><input class="input" id="s-q" type="search" name="q" value="${q}" placeholder="Produit ou référence…" maxlength="60">
      <label class="check"><input type="checkbox" name="bas" value="1" ${low ? raw('checked') : ''}><span>Stock bas uniquement</span></label>
      <button class="btn btn--ghost btn--sm" type="submit">${ico('fa-filter')} Filtrer</button><span class="toolbar__count muted">${total} produit${total > 1 ? 's' : ''}</span></form>
    ${rows.length ? html`<form method="post" action="/admin/stock" data-loading>${csrf(ctx)}<input type="hidden" name="back" value="${ctx.url.search}">
      <div class="table-wrap"><table class="table table--cards"><thead><tr><th scope="col">Produit</th><th scope="col">Stock actuel</th><th scope="col">Nouveau stock</th></tr></thead><tbody>
      ${rows.map((r) => html`<tr><td data-label="Produit" class="table__main"><a href="/admin/produits/${r.id}">${r.name}</a> <small class="muted">${r.unit_label}</small></td><td data-label="Stock actuel">${r.stock <= 0 ? pill('Rupture', 'danger') : r.stock <= r.low_stock ? pill(`${r.stock} (bas)`, 'accent') : r.stock}</td><td data-label="Nouveau stock"><input type="hidden" name="old_${r.id}" value="${r.stock}"><label class="sr-only" for="n${r.id}">Nouveau stock de ${r.name}</label><input class="input input--qty" id="n${r.id}" type="number" min="0" max="1000000" inputmode="numeric" name="new_${r.id}" value="${r.stock}"></td></tr>`)}</tbody></table></div>
      <div class="form-actions"><button class="btn btn--primary" type="submit"><span class="btn__label">${ico('fa-floppy-disk')} Enregistrer les stocks</span><span class="btn__spinner" aria-hidden="true"></span></button></div></form>` : html`<div class="empty"><p>Aucun produit.</p></div>`}
    ${pagination({ page, pages: Math.max(1, Math.ceil(total / 30)), path: '/admin/stock', query: { q, bas: low ? '1' : '' } })}</div>
  <section class="panel"><h2>Derniers mouvements</h2>${moves.length ? html`<ul class="list">${moves.map((m) => html`<li><span>${m.name}<br><small class="muted">${m.reason}</small></span><span>${m.delta > 0 ? '+' : ''}${m.delta}<br><small class="muted">${formatDateTime(m.created_at)}</small></span></li>`)}</ul>` : html`<p class="muted">Aucun mouvement.</p>`}</section>`;
  ctx.html(adminLayout(ctx, { title: 'Stock', active: 'stock', body }));
}

export function stockSave(ctx) {
  let n = 0;
  db.tx(() => {
    for (const [k, v] of Object.entries(ctx.body)) {
      const m = k.match(/^new_(\d+)$/); if (!m) continue;
      const id = Number(m[1]); const next = parseInt(v, 10);
      if (!(next >= 0 && next <= 1_000_000)) continue;
      const cur = db.get("SELECT stock FROM products WHERE id = ? AND kind = 'product'", id);
      if (!cur || cur.stock === next) continue;
      db.run("UPDATE products SET stock = ?, updated_at = datetime('now') WHERE id = ?", next, id);
      db.run("INSERT INTO stock_movements (product_id, delta, reason) VALUES (?,?,'Ajustement manuel')", id, next - cur.stock);
      n++;
    }
  });
  setFlash(ctx, 'success', n ? `${n} stock(s) mis à jour.` : 'Aucune modification.');
  const back = String(ctx.body.back || '');
  ctx.redirect(/^\?[\w=&%+.-]*$/.test(back) ? `/admin/stock${back}` : '/admin/stock');
}

// ───────────── Messages ─────────────
export function messagesList(ctx) {
  const rows = db.all('SELECT * FROM contact_messages ORDER BY id DESC LIMIT 100');
  const body = html`<div class="panel">${rows.length ? html`<ul class="list list--msgs">${rows.map((m) => html`<li><div><strong>${m.name}</strong> ${m.status === 'new' ? pill('Nouveau', 'accent') : ''}<br><small class="muted">${[m.phone, m.email].filter(Boolean).join(' · ')} · ${formatDateTime(m.created_at)}</small><p>${m.message}</p></div>
    <div class="row-actions">${m.status === 'new' ? html`<form method="post" action="/admin/messages/${m.id}/traite">${csrf(ctx)}<button class="btn btn--ghost btn--sm" type="submit">${ico('fa-check')} Traité</button></form>` : ''}<form method="post" action="/admin/messages/${m.id}/supprimer" data-confirm="Supprimer ce message ?">${csrf(ctx)}<button class="icon-btn icon-btn--danger" type="submit" aria-label="Supprimer">${ico('fa-trash')}</button></form></div></li>`)}</ul>` : html`<div class="empty"><p>Aucun message.</p></div>`}</div>`;
  ctx.html(adminLayout(ctx, { title: 'Messages', active: 'messages', body }));
}
export function messageDone(ctx) { db.run("UPDATE contact_messages SET status = 'done' WHERE id = ?", Number(ctx.params.id) || 0); ctx.redirect('/admin/messages'); }
export function messageDelete(ctx) { db.run('DELETE FROM contact_messages WHERE id = ?', Number(ctx.params.id) || 0); setFlash(ctx, 'success', 'Message supprimé.'); ctx.redirect('/admin/messages'); }

export function orderMessageDone(ctx) {
  const o = loadOrder(ctx);
  db.run("UPDATE wa_outbox SET status = 'sent', sent_at = datetime('now') WHERE id = ? AND order_id = ? AND status IN ('manual','failed')", Number(ctx.params.mid) || 0, o.id);
  ctx.redirect(`/admin/commandes/${o.id}`);
}
