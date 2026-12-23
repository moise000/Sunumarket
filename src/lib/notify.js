// Messages WhatsApp aux clients. Avec l'API WhatsApp Business (Meta Cloud API) configurée, l'envoi est automatique ;
// sinon les messages sont préparés (statut « manual ») et l'admin les envoie d'un clic (lien wa.me pré-rempli).
import { db } from '../db.js';
import { config } from '../config.js';
import { getSettings, parsePhones } from './settings.js';

const fcfa = (n) => `${Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ')} FCFA`;
const cfg = () => ({ token: process.env.WHATSAPP_TOKEN || '', phoneId: process.env.WHATSAPP_PHONE_ID || '', template: process.env.WHATSAPP_TEMPLATE || '', lang: process.env.WHATSAPP_TEMPLATE_LANG || 'fr', auto: (process.env.WHATSAPP_AUTO ?? 'true') !== 'false' });
export const whatsappEnabled = () => { const c = cfg(); return !!(c.token && c.phoneId && c.auto); };

export const TEXT = {
  new: (o, n, link) => `Bonjour ${o.customer_name}, nous avons bien reçu votre commande ${o.code} chez ${n} (${fcfa(o.total)}). Suivez-la ici : ${link}`,
  confirmed: (o, n) => `Bonjour ${o.customer_name}, votre commande ${o.code} chez ${n} est confirmée. Total : ${fcfa(o.total)}. Merci !`,
  preparing: (o, n) => `Bonjour ${o.customer_name}, votre commande ${o.code} est en cours de préparation chez ${n}.`,
  out_for_delivery: (o) => `Bonjour ${o.customer_name}, votre commande ${o.code} est en route. Montant à régler à la livraison : ${o.payment_status === 'paid' ? '0 FCFA (déjà payée)' : fcfa(o.total)}.`,
  delivered: (o, n) => `Bonjour ${o.customer_name}, votre commande ${o.code} a été livrée. Merci de votre confiance chez ${n} !`,
  cancelled: (o, n) => `Bonjour ${o.customer_name}, votre commande ${o.code} chez ${n} a été annulée. N’hésitez pas à nous contacter pour toute question.`,
};
export const messageFor = (o, kind) => (TEXT[kind] ? TEXT[kind](o, getSettings().site_name || 'SunuMarket', `${config.appUrl}/suivi?code=${o.code}`) : '');
export const waNumber = (phone) => { const d = String(phone).replace(/\D/g, ''); return d.length === 9 ? `221${d}` : d.length >= 10 && d.length <= 15 ? d : ''; };

/** Prépare le message d'un changement de statut. Ne lève jamais d'erreur (ne doit pas bloquer une commande). */
export function queueMessage(orderId, kind) {
  try {
    const o = db.get('SELECT * FROM orders WHERE id = ?', orderId);
    const body = o && messageFor(o, kind); const to = o && waNumber(o.phone);
    if (!body || !to) return;
    db.run('INSERT INTO wa_outbox (order_id, kind, phone, body, status) VALUES (?,?,?,?,?)', orderId, kind, to, body, whatsappEnabled() ? 'pending' : 'manual');
  } catch (e) { console.error('[whatsapp] file d’attente :', e.message); }
}

async function sendOne(m, c) {
  const payload = c.template
    ? { messaging_product: 'whatsapp', to: m.phone, type: 'template', template: { name: c.template, language: { code: c.lang }, components: [{ type: 'body', parameters: [{ type: 'text', text: m.body.replace(/\s+/g, ' ').slice(0, 1000) }] }] } }
    : { messaging_product: 'whatsapp', to: m.phone, type: 'text', text: { body: m.body, preview_url: true } };
  const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(c.phoneId)}/messages`, {
    method: 'POST', headers: { authorization: `Bearer ${c.token}`, 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) { const t = await res.text().catch(() => ''); throw new Error(`HTTP ${res.status} ${t.slice(0, 200)}`); }
}

let running = false;
/** Envoie les messages en attente (3 essais max, puis « failed » : l'admin peut renvoyer à la main). */
export async function processOutbox(send = sendOne) {
  const c = cfg(); if (running || !whatsappEnabled()) return 0;
  running = true; let n = 0;
  try {
    for (const m of db.all("SELECT * FROM wa_outbox WHERE status = 'pending' AND attempts < 3 ORDER BY id LIMIT 20")) {
      try { await send(m, c); db.run("UPDATE wa_outbox SET status = 'sent', sent_at = datetime('now'), attempts = attempts + 1, error = '' WHERE id = ?", m.id); n++; }
      catch (e) { db.run("UPDATE wa_outbox SET attempts = attempts + 1, error = ?, status = CASE WHEN attempts + 1 >= 3 THEN 'failed' ELSE 'pending' END WHERE id = ?", String(e.message).slice(0, 300), m.id); }
    }
  } finally { running = false; }
  return n;
}
export function startOutbox() { const t = setInterval(() => processOutbox().catch(() => {}), 15_000); t.unref(); return t; }

const PAY = { cod: 'à la livraison', wave: 'Wave', orange_money: 'Orange Money' };
/** Alerte WhatsApp à l'équipe à chaque nouvelle commande (uniquement avec l'envoi automatique : sinon l'alerte sonore de l'admin s'en charge). */
export function queueStaffAlert(orderId) {
  try {
    if (!whatsappEnabled()) return;
    const o = db.get('SELECT * FROM orders WHERE id = ?', orderId); if (!o) return;
    const body = `🛒 Nouvelle commande ${o.code} — ${o.customer_name} (${o.phone}) — ${o.zone_name || 'zone ?'} — ${fcfa(o.total)} — paiement ${PAY[o.payment_method] || o.payment_method} — à traiter : ${config.appUrl}/admin/commandes/${o.id}`;
    for (const p of parsePhones(getSettings().alert_phones)) {
      db.run('INSERT INTO wa_outbox (order_id, kind, phone, body, status) VALUES (?,?,?,?,?)', orderId, 'staff_new', waNumber(p.tel), body, 'pending');
    }
  } catch (e) { console.error('[whatsapp] alerte équipe :', e.message); }
}
