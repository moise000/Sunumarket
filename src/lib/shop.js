import crypto from 'node:crypto';
import { db } from '../db.js';
import { todayISO } from './html.js';
import { setting } from './settings.js';
import { queueMessage, queueStaffAlert } from './notify.js';

export class ShopError extends Error {}

export const fcfa = (n) => `${Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ')} FCFA`;

/** Prix en vigueur : promotion si elle est renseignée, inférieure au prix normal et non expirée. */
export function priceOf(p, today = todayISO()) {
  const promo = p.promo_price != null && p.promo_price < p.price && (!p.promo_ends || p.promo_ends >= today);
  return { price: promo ? p.promo_price : p.price, old: promo ? p.price : null, promo, pct: promo ? Math.round((1 - p.promo_price / p.price) * 100) : 0 };
}

/** Colonne SQL « stock disponible » : pour un pack, le nombre de lots complets réalisables. */
export const STOCK_SQL = `CASE WHEN p.kind = 'pack'
  THEN COALESCE((SELECT MIN(i.stock / pi.qty) FROM pack_items pi JOIN products i ON i.id = pi.product_id WHERE pi.pack_id = p.id), 0)
  ELSE p.stock END`;

export const PRODUCT_SELECT = `p.*, (${STOCK_SQL}) AS available, c.name AS category_name, c.slug AS category_slug, c.emoji AS category_emoji`;
export const PRODUCT_FROM = 'products p LEFT JOIN categories c ON c.id = p.category_id';
export const VISIBLE = "p.published = 1 AND (p.category_id IS NULL OR c.published = 1)";

// ───────────── Panier (cookie « id.qté_id.qté ») ─────────────
const CART_MAX_LINES = 60;
export function readCart(ctx) {
  const out = new Map();
  for (const part of String(ctx.cookies.cart || '').split('_').slice(0, CART_MAX_LINES)) {
    const m = part.match(/^(\d{1,9})\.(\d{1,2})$/);
    if (m && Number(m[2]) > 0) out.set(Number(m[1]), Math.min(99, Number(m[2])));
  }
  return out;
}
export function writeCart(ctx, cart) {
  const v = [...cart].filter(([, q]) => q > 0).map(([id, q]) => `${id}.${Math.min(99, q)}`).join('_');
  if (v) ctx.setCookie('cart', v, { maxAge: 30 * 86400, sameSite: 'Lax' });
  else ctx.clearCookie('cart');
}
export const cartCount = (ctx) => [...readCart(ctx).values()].reduce((a, b) => a + b, 0);

/** Lignes du panier avec prix à jour ; les articles retirés du catalogue sont ignorés. */
export function cartLines(cart) {
  if (!cart.size) return [];
  const ids = [...cart.keys()];
  const rows = db.all(`SELECT ${PRODUCT_SELECT} FROM ${PRODUCT_FROM} WHERE p.id IN (${ids.map(() => '?').join(',')}) AND ${VISIBLE}`, ...ids);
  const today = todayISO();
  return ids.map((id) => rows.find((r) => r.id === id)).filter(Boolean).map((p) => {
    const pr = priceOf(p, today);
    const qty = cart.get(p.id);
    return { p, qty, unit: pr.price, old: pr.old, total: pr.price * qty, ok: p.available >= qty, available: p.available };
  });
}

// ───────────── Coupons ─────────────
export function checkCoupon(code, subtotal) {
  const c = db.get('SELECT * FROM coupons WHERE code = ? AND active = 1', String(code || '').trim());
  if (!c) return { error: 'Code promo inconnu ou inactif.' };
  if (c.ends_on && c.ends_on < todayISO()) return { error: 'Ce code promo est expiré.' };
  if (c.max_uses != null && c.used >= c.max_uses) return { error: 'Ce code promo n’est plus disponible.' };
  if (subtotal < c.min_order) return { error: `Ce code requiert un panier d’au moins ${fcfa(c.min_order)}.` };
  const discount = c.kind === 'percent' ? Math.floor((subtotal * Math.min(c.value, 100)) / 100) : Math.min(c.value, subtotal);
  return { coupon: c, discount };
}

export function deliveryFee(zone, subtotalAfterDiscount) {
  if (!zone) return 0;
  return zone.free_from != null && subtotalAfterDiscount >= zone.free_from ? 0 : zone.fee;
}

export function paymentMethods() {
  const list = [];
  if (setting('enable_cod') === '1') list.push('cod');
  if (setting('enable_wave') === '1' && setting('wave_number')) list.push('wave');
  if (setting('enable_om') === '1' && setting('om_number')) list.push('orange_money');
  return list.length ? list : ['cod'];
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  for (let n = 0; n < 20; n++) {
    const code = 'SM-' + Array.from(crypto.randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join('');
    if (!db.get('SELECT id FROM orders WHERE code = ?', code)) return code;
  }
  throw new ShopError('Impossible de générer le numéro de commande.');
}

/** Composants à décrémenter pour `qty` unités d'un article (un article seul, ou les éléments d'un pack). */
function components(p, qty) {
  if (p.kind !== 'pack') return [[p.id, qty]];
  return db.all('SELECT product_id, qty FROM pack_items WHERE pack_id = ?', p.id).map((i) => [i.product_id, i.qty * qty]);
}

function moveStock(productId, delta, reason, orderId) {
  db.run('UPDATE products SET stock = stock + ?, updated_at = datetime(\'now\') WHERE id = ?', delta, productId);
  db.run('INSERT INTO stock_movements (product_id, delta, reason, order_id) VALUES (?,?,?,?)', productId, delta, reason, orderId);
}

/**
 * Crée une commande de façon atomique : revérifie prix, disponibilité, zone, coupon, puis décrémente le stock.
 * `cart` : Map(id → qté). Retourne le code de commande.
 */
export function createOrder(args) {
  const code = createOrderTx(args);
  const o = db.get('SELECT id FROM orders WHERE code = ?', code); if (o) { queueMessage(o.id, 'new'); queueStaffAlert(o.id); }
  return code;
}
function createOrderTx({ cart, customer, zoneId, payment, couponCode, paymentRef = '' }) {
  return db.tx(() => {
    const lines = cartLines(cart);
    if (!lines.length) throw new ShopError('Votre panier est vide.');
    for (const l of lines) if (!l.ok) throw new ShopError(l.available > 0 ? `« ${l.p.name} » : seulement ${l.available} disponible(s).` : `« ${l.p.name} » n’est plus en stock.`);
    const zone = db.get('SELECT * FROM delivery_zones WHERE id = ? AND active = 1', Number(zoneId) || 0);
    if (!zone) throw new ShopError('Veuillez choisir une zone de livraison.');
    if (!paymentMethods().includes(payment)) throw new ShopError('Mode de paiement indisponible.');
    const subtotal = lines.reduce((s, l) => s + l.total, 0);
    const min = Number(setting('min_order')) || 0;
    if (subtotal < min) throw new ShopError(`Le montant minimum de commande est de ${fcfa(min)}.`);
    let discount = 0; let coupon = null;
    if (couponCode) {
      const r = checkCoupon(couponCode, subtotal);
      if (r.error) throw new ShopError(r.error);
      coupon = r.coupon; discount = r.discount;
    }
    const fee = deliveryFee(zone, subtotal - discount);
    const total = subtotal - discount + fee;
    const code = newCode();
    const id = db.run(
      `INSERT INTO orders (code, customer_name, phone, email, address, landmark, zone_id, zone_name, delivery_fee, subtotal, discount, coupon_code, total, payment_method, payment_ref, note)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      code, customer.name, customer.phone, customer.email || '', customer.address, customer.landmark || '', zone.id, zone.name, fee, subtotal, discount, coupon?.code || '', total, payment, paymentRef, customer.note || '',
    ).id;
    for (const l of lines) {
      db.run('INSERT INTO order_items (order_id, product_id, name, unit_label, unit_price, qty, line_total) VALUES (?,?,?,?,?,?,?)', id, l.p.id, l.p.name, l.p.unit_label, l.unit, l.qty, l.total);
      for (const [pid, q] of components(l.p, l.qty)) moveStock(pid, -q, 'Commande', id);
    }
    if (coupon) db.run('UPDATE coupons SET used = used + 1 WHERE id = ?', coupon.id);
    db.run("INSERT INTO order_events (order_id, status, note) VALUES (?, 'new', 'Commande passée en ligne')", id);
    db.run("INSERT INTO notifications (type, title, body, link) VALUES ('order', ?, ?, ?)", `Nouvelle commande ${code}`, `${customer.name} — ${fcfa(total)}`, `/admin/commandes/${id}`);
    return code;
  });
}

/** Change le statut d'une commande ; une annulation remet les articles en stock (une seule fois). */
export function setOrderStatus(orderId, status, note = '') {
  let changed = false;
  db.tx(() => {
    const o = db.get('SELECT * FROM orders WHERE id = ?', orderId);
    if (!o || o.status === status) return;
    changed = true;
    if (status === 'cancelled') {
      for (const it of db.all('SELECT * FROM order_items WHERE order_id = ?', orderId)) {
        const p = it.product_id && db.get('SELECT id, kind FROM products WHERE id = ?', it.product_id);
        if (p) for (const [pid, q] of components(p, it.qty)) moveStock(pid, q, 'Annulation', orderId);
      }
    } else if (o.status === 'cancelled') {
      for (const it of db.all('SELECT * FROM order_items WHERE order_id = ?', orderId)) {
        const p = it.product_id && db.get('SELECT id, kind FROM products WHERE id = ?', it.product_id);
        if (p) for (const [pid, q] of components(p, it.qty)) moveStock(pid, -q, 'Commande rétablie', orderId);
      }
    }
    db.run("UPDATE orders SET status = ?, updated_at = datetime('now')" + (status === 'delivered' && o.payment_method === 'cod' ? ", payment_status = 'paid'" : '') + ' WHERE id = ?', status, orderId);
    db.run('INSERT INTO order_events (order_id, status, note) VALUES (?,?,?)', orderId, status, note);
  });
  if (changed) queueMessage(orderId, status);
}
