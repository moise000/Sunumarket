import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, client, formToken, login, sleep } from './helpers.js';

let app;
test.before(async () => { app = await boot(); });
test.after(async () => { await app.close(); });

async function order(c, phone) {
  const p = app.db.get("SELECT id FROM products WHERE kind = 'product' AND published = 1 AND stock > 5 ORDER BY id").id;
  await c.post('/panier/ajouter', { body: { id: p, qty: 1 } });
  const page = await c.get('/commande'); await sleep(2100);
  const zone = app.db.get('SELECT id FROM delivery_zones ORDER BY id').id;
  const r = await c.post('/commande', { body: { _t: formToken(page.text), customer_name: 'Fatou Sow', phone, address: 'Rue 2', zone_id: zone, payment: 'cod' } });
  assert.equal(r.status, 303);
  return app.db.get('SELECT * FROM orders ORDER BY id DESC');
}

test('alerte équipe : WhatsApp automatique à chaque commande, rien sans envoi automatique', async () => {
  await order(client(app.base), '77 111 22 33');
  assert.equal(app.db.get("SELECT COUNT(*) n FROM wa_outbox WHERE kind = 'staff_new'").n, 0, 'pas d’alerte sans API');
  process.env.WHATSAPP_TOKEN = 't'; process.env.WHATSAPP_PHONE_ID = '1';
  try {
    const o = await order(client(app.base), '77 444 55 66');
    const m = app.db.get("SELECT * FROM wa_outbox WHERE kind = 'staff_new'");
    assert.ok(m, 'alerte créée'); assert.equal(m.phone, '221779186043'); assert.equal(m.status, 'pending');
    assert.match(m.body, new RegExp(o.code)); assert.match(m.body, /livraison/); assert.match(m.body, /\/admin\/commandes\//);
    assert.ok(!m.body.includes('\n'), 'une seule ligne (modèles Meta)');
  } finally { delete process.env.WHATSAPP_TOKEN; delete process.env.WHATSAPP_PHONE_ID; }
});

test('alerte en direct : /admin/etat renvoie les nouveautés et exige la connexion', async () => {
  const anon = client(app.base);
  const r0 = await anon.get('/admin/etat'); assert.ok(r0.status >= 300 && r0.status !== 200, 'status ' + r0.status);
  const c = client(app.base); await login(c, app.admin);
  const base = JSON.parse((await c.get('/admin/etat?since=0')).text);
  assert.ok(base.last >= 1); assert.deepEqual(base.items, []);
  await order(client(app.base), '77 777 88 99');
  const d = JSON.parse((await c.get('/admin/etat?since=' + base.last)).text);
  assert.equal(d.items.length, 1); assert.match(d.items[0].title, /Nouvelle commande/); assert.match(d.items[0].link, /^\/admin\/commandes\/\d+$/);
  assert.ok(d.unread >= 1);
});
