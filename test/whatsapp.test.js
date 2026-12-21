import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, client, formToken, sleep } from './helpers.js';

let app;
test.before(async () => { app = await boot(); });
test.after(async () => { await app.close(); });

test('messages WhatsApp : file, envoi automatique, échecs et reprise', async () => {
  const n = await import('../src/lib/notify.js');
  const c = client(app.base);
  const p = app.db.get("SELECT id FROM products WHERE kind = 'product' AND published = 1 AND stock > 5 ORDER BY id").id;
  await c.post('/panier/ajouter', { body: { id: p, qty: 1 } });
  const page = await c.get('/commande'); await sleep(2100);
  const zone = app.db.get('SELECT id FROM delivery_zones ORDER BY id').id;
  const r = await c.post('/commande', { body: { _t: formToken(page.text), customer_name: 'Awa Ndiaye', phone: '77 123 45 67', address: 'Rue 1', zone_id: zone, payment: 'cod' } });
  assert.equal(r.status, 303);
  const o = app.db.get('SELECT * FROM orders ORDER BY id DESC');
  let m = app.db.get('SELECT * FROM wa_outbox WHERE order_id = ?', o.id);
  assert.equal(m.status, 'manual'); assert.equal(m.phone, '221771234567'); assert.match(m.body, new RegExp(o.code));
  // statut -> message
  const { setOrderStatus } = await import('../src/lib/shop.js');
  setOrderStatus(o.id, 'confirmed');
  assert.ok(app.db.get("SELECT 1 FROM wa_outbox WHERE order_id = ? AND kind = 'confirmed'", o.id));
  assert.equal(n.whatsappEnabled(), false);
  // envoi automatique (faux transport)
  process.env.WHATSAPP_TOKEN = 't'; process.env.WHATSAPP_PHONE_ID = '1';
  setOrderStatus(o.id, 'preparing');
  let sent = 0; assert.equal(await n.processOutbox(async () => { sent++; }), 1); assert.equal(sent, 1);
  assert.equal(app.db.get("SELECT status FROM wa_outbox WHERE kind = 'preparing' AND order_id = ?", o.id).status, 'sent');
  setOrderStatus(o.id, 'out_for_delivery');
  for (let i = 0; i < 3; i++) await n.processOutbox(async () => { throw new Error('réseau'); });
  m = app.db.get("SELECT * FROM wa_outbox WHERE kind = 'out_for_delivery' AND order_id = ?", o.id);
  assert.equal(m.status, 'failed'); assert.equal(m.attempts, 3); assert.match(m.error, /réseau/);
  delete process.env.WHATSAPP_TOKEN; delete process.env.WHATSAPP_PHONE_ID;
});
