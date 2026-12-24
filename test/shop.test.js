import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { boot, client, formToken, csrfOf, login, sleep } from './helpers.js';

let app;
test.before(async () => { app = await boot(); });
test.after(async () => { await app.close(); });

const productId = (slug) => app.db.get('SELECT id FROM products WHERE slug = ?', slug).id;

test('pages publiques', async () => {
  const c = client(app.base);
  for (const u of ['/', '/boutique', '/promotions', '/packs', '/livraison', '/panier', '/suivi', '/contact', '/plan-du-site', '/mentions-legales', '/conditions-de-vente', '/confidentialite', '/sitemap.xml', '/robots.txt', '/boutique?q=riz', '/categorie/boissons']) {
    assert.equal((await c.get(u)).status, 200, u);
  }
  assert.equal((await c.get('/produit/inexistant')).status, 404);
  const r = await c.get('/boutique?q=huile');
  assert.match(r.text, /Huile végétale/);
  const p = await c.get('/produit/huile-vegetale-bouteille-5-l');
  assert.match(p.text, /application\/ld\+json/); assert.match(p.text, /XOF/);
});

test('commande complète : panier, coupon, stock, suivi, annulation', async () => {
  const c = client(app.base);
  const rice = productId('riz-brise-parfume-sac-5-kg'); const oil = productId('huile-vegetale-bouteille-5-l');
  const stock0 = app.db.get('SELECT stock FROM products WHERE id = ?', oil).stock;
  let r = await c.post('/panier/ajouter', { body: { id: rice, qty: 3, back: '/boutique' } });
  assert.equal(r.status, 303); assert.equal(r.location, '/boutique');
  await c.post('/panier/ajouter', { body: { id: oil, qty: 2 } });
  r = await c.post('/panier/ajouter', { body: { id: oil, qty: 1, back: 'https://evil.example' } });
  assert.equal(r.location, '/panier', 'redirection externe refusée');
  r = await c.get('/panier'); assert.match(r.text, /Riz brisé parfumé/);
  // coupon : panier minimum 10 000 → 3×2990 + 3×6900 = 29 670
  r = await c.post('/panier/code', { body: { code: 'bienvenue10' } }); assert.equal(r.status, 303);
  r = await c.get('/panier'); assert.match(r.text, /Code BIENVENUE10/);
  const page = await c.get('/commande'); assert.equal(page.status, 200); await sleep(2100);
  const zone = app.db.get('SELECT id, fee FROM delivery_zones ORDER BY id').id;
  const base = { _t: formToken(page.text), customer_name: 'Awa Ndiaye', phone: '77 123 45 67', address: 'Rue 10, Médina', zone_id: zone, payment: 'cod' };
  r = await c.post('/commande', { body: { ...base, phone: '12' } }); assert.equal(r.status, 422); assert.match(r.text, /9 chiffres/);
  r = await c.post('/commande', { body: { ...base, website: 'spam' } }); assert.equal(r.location, '/', 'leurre anti-robot');
  r = await c.post('/commande', { body: base });
  assert.equal(r.status, 303); const code = r.location.split('/').pop(); assert.match(code, /^SM-[A-Z0-9]{6}$/);
  const o = app.db.get('SELECT * FROM orders WHERE code = ?', code);
  assert.equal(o.subtotal, 3 * 2990 + 3 * 6900); assert.equal(o.discount, Math.floor(o.subtotal * 0.1));
  assert.equal(o.total, o.subtotal - o.discount + o.delivery_fee); assert.equal(o.phone, '771234567');
  assert.equal(app.db.get('SELECT stock FROM products WHERE id = ?', oil).stock, stock0 - 3);
  assert.equal(app.db.get('SELECT used FROM coupons WHERE code = ?', 'BIENVENUE10').used, 1);
  assert.match((await c.get(r.location)).text, new RegExp(code));
  assert.equal(JSON.stringify(c.jar.get('cart') || ''), '""', 'panier vidé');
  // suivi : le téléphone doit correspondre
  assert.match((await c.get(`/suivi?code=${code}&tel=0000`)).text, /Aucune commande/);
  assert.match((await c.get(`/suivi?code=${code}&tel=77%20123%2045%2067`)).text, /Nouvelle/);
  // admin : confirmer puis annuler remet le stock
  const a = client(app.base); await login(a, app.admin);
  const detail = await a.get(`/admin/commandes/${o.id}`); assert.equal(detail.status, 200);
  const csrf = csrfOf(detail.text);
  const st = (status, note = '') => a.post(`/admin/commandes/${o.id}/statut`, { body: { _csrf: csrf, status, note } });
  const cur = () => app.db.get('SELECT status FROM orders WHERE id = ?', o.id).status;
  // suivi en direct : état léger, signature qui change avec la commande
  const live1 = await c.get(`/suivi/etat?code=${code}&tel=77%20123%2045%2067`); assert.equal(live1.status, 200);
  const sig1 = JSON.parse(live1.text).sig;
  assert.equal((await c.get(`/suivi/etat?code=${code}&tel=0000`)).status, 404, 'téléphone obligatoire');
  assert.match((await c.get(`/suivi?code=${code}&tel=77%20123%2045%2067`)).text, /data-live=/);
  // annulation : motif obligatoire, remet le stock, idempotente, rétablissable
  await st('cancelled'); assert.equal(cur(), 'new', 'motif obligatoire');
  await st('cancelled', 'client injoignable'); assert.equal(cur(), 'cancelled');
  assert.equal(app.db.get('SELECT stock FROM products WHERE id = ?', oil).stock, stock0);
  await st('cancelled', 'encore'); assert.equal(app.db.get('SELECT stock FROM products WHERE id = ?', oil).stock, stock0, 'annulation idempotente');
  await st('new'); assert.equal(cur(), 'new'); assert.ok(app.db.get('SELECT stock FROM products WHERE id = ?', oil).stock < stock0, 'stock réservé à nouveau');
  // parcours normal
  await st('delivered'); assert.equal(cur(), 'new', 'on ne saute pas d’étape');
  await st('confirmed');
  assert.notEqual(JSON.parse((await c.get(`/suivi/etat?code=${code}&tel=77%20123%2045%2067`)).text).sig, sig1, 'la signature change');
  await st('preparing');
  await st('out_for_delivery'); assert.equal(cur(), 'preparing', 'livreur obligatoire');
  const dp = app.db.run("INSERT INTO delivery_people (name, phone, active) VALUES ('Test','770000000',1)").id;
  await a.post(`/admin/commandes/${o.id}/livreur`, { body: { _csrf: csrf, delivery_person_id: String(dp) } });
  await st('out_for_delivery'); await st('delivered'); assert.equal(cur(), 'delivered');
  assert.equal(app.db.get('SELECT payment_status FROM orders WHERE id = ?', o.id).payment_status, 'paid');
  assert.ok(app.db.get("SELECT id FROM order_events WHERE order_id = ? AND status = 'driver'", o.id));
  await st('cancelled', 'x'); assert.equal(cur(), 'delivered', 'livrée = définitive');
  assert.equal((await a.get(`/admin/commandes/${o.id}`)).status, 200);
  assert.equal((await a.get(`/admin/commandes/${o.id}/bon`)).status, 200);
});

test('stock insuffisant et pack', async () => {
  const c = client(app.base);
  const lent = productId('lentilles-sachet-1-kg'); // stock 3
  await c.post('/panier/ajouter', { body: { id: lent, qty: 50 } });
  assert.equal(app.db.get('SELECT stock FROM products WHERE id = ?', lent).stock, 3);
  const page = await c.get('/commande'); await sleep(2100);
  const zone = app.db.get('SELECT id FROM delivery_zones').id;
  app.db.run('UPDATE products SET stock = 1 WHERE id = ?', lent);
  const r = await c.post('/commande', { body: { _t: formToken(page.text), customer_name: 'Test Client', phone: '780000000', address: 'Adresse test', zone_id: zone, payment: 'cod' } });
  assert.equal(r.status, 422); assert.match(r.text, /seulement 1 disponible/);
  // pack : décrémente les composants
  const pack = productId('pack-petit-dejeuner'); const milk = productId('lait-en-poudre-boite-400-g');
  const before = app.db.get('SELECT stock FROM products WHERE id = ?', milk).stock;
  const c2 = client(app.base); await c2.post('/panier/ajouter', { body: { id: pack, qty: 1 } });
  const p2 = await c2.get('/commande'); await sleep(2100);
  const r2 = await c2.post('/commande', { body: { _t: formToken(p2.text), customer_name: 'Test Client', phone: '780000000', address: 'Adresse test', zone_id: zone, payment: 'cod' } });
  assert.equal(r2.status, 303);
  assert.equal(app.db.get('SELECT stock FROM products WHERE id = ?', milk).stock, before - 1);
});

test('admin : produit, pack, accès protégé', async () => {
  const anon = client(app.base);
  assert.equal((await anon.get("/admin/commandes")).status, 303);
  assert.equal((await anon.get("/admin/produits")).status, 303);
  const a = client(app.base); await login(a, app.admin);
  for (const u of ['/admin', '/admin/commandes', '/admin/clients', '/admin/stock', '/admin/produits', '/admin/produits/nouveau', '/admin/packs', '/admin/packs/nouveau', '/admin/categories', '/admin/zones-livraison', '/admin/livreurs', '/admin/promotions', '/admin/statistiques', '/admin/parametres', '/admin/messages', '/admin/notifications']) {
    assert.equal((await a.get(u)).status, 200, u);
  }
  const form = await a.get('/admin/produits/nouveau');
  const r = await a.post('/admin/produits', { body: { _csrf: csrfOf(form.text), name: 'Thé à la menthe', price: '900', promo_price: '1200', stock: '10', published: '1' } });
  assert.equal(r.status, 422); assert.match(r.text, /inférieur au prix normal/);
  const ok = await a.post('/admin/produits', { body: { _csrf: csrfOf(form.text), name: 'Thé à la menthe', price: '900', stock: '10', published: '1' } });
  assert.equal(ok.status, 303);
  assert.ok(app.db.get("SELECT id FROM products WHERE slug = 'the-a-la-menthe'"));
});

test('Cloudinary : signature et envoi signé (fetch simulé)', async () => {
  const { signParams } = await import('../src/lib/media.js');
  const expected = crypto.createHash('sha1').update('folder=x&timestamp=1' + 'sekret').digest('hex');
  assert.equal(signParams({ timestamp: 1, folder: 'x', api_key: undefined }, 'sekret'), expected);
  const { config } = await import('../src/config.js');
  config.cloudinary = { cloud: 'demo', key: 'k', secret: 's', folder: 'sunumarket' };
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), body: init.body }); return new Response(JSON.stringify({ secure_url: 'https://res.cloudinary.com/demo/image/upload/v1/sunumarket/products/a1.jpg' }), { status: 200 }); };
  try {
    const fs = await import('node:fs');
    const { saveImage, publicIdFromUrl, imgUrl, deleteImage } = await import('../src/lib/media.js');
    const out = await saveImage({ filename: 'pic.jpg', data: fs.readFileSync(new URL('./fixtures/pic.jpg', import.meta.url)) }, { sub: 'products' });
    assert.match(out.url, /^https:\/\/res\.cloudinary\.com\/demo\//);
    assert.equal(calls[0].url, 'https://api.cloudinary.com/v1_1/demo/image/upload');
    assert.equal(calls[0].body.get('folder'), 'sunumarket/products'); assert.equal(calls[0].body.get('api_key'), 'k');
    assert.equal(calls[0].body.get('signature'), signParams({ folder: 'sunumarket/products', transformation: 'c_limit,w_1600,h_1600,q_auto:good', timestamp: calls[0].body.get('timestamp') }, 's'));
    assert.equal(calls[0].body.get('transformation'), 'c_limit,w_1600,h_1600,q_auto:good');
    assert.equal(publicIdFromUrl(out.url), 'sunumarket/products/a1');
    assert.match(imgUrl(out.url, 300), /upload\/f_auto,q_auto:eco,c_limit,w_300\/v1\//);
    deleteImage(out.url); await sleep(20);
    assert.equal(calls[1].url, 'https://api.cloudinary.com/v1_1/demo/image/destroy');
    await assert.rejects(() => saveImage({ filename: 'x.jpg', data: Buffer.from('pas une image') }), /Format non autorisé/);
  } finally { globalThis.fetch = realFetch; config.cloudinary = null; }
});

test('recherche : accents, pluriels, fautes, suggestions', async () => {
  const { search } = await import('../src/lib/search.js');
  const name = (q) => search(q).map((r) => app.db.get('SELECT name FROM products WHERE id = ?', r.id).name);
  assert.ok(name('oeufs').includes('Œufs')); assert.ok(name('the').includes('Thé vert'));
  assert.ok(name('tomate').includes('Tomates')); assert.ok(name('huille').includes('Huile végétale'));
  assert.deepEqual(name('riz').filter((n) => !/riz/i.test(n)), []);
  assert.deepEqual(name('zzzxxx'), []);
  const c = client(app.base);
  const j = JSON.parse((await c.get('/recherche/suggestions?q=lait')).text);
  assert.ok(j.items.length && j.items[0].url.startsWith('/produit/'));
  assert.deepEqual(JSON.parse((await c.get('/recherche/suggestions?q=a')).text).items, []);
  assert.match((await c.get('/boutique?q=zzzxxx')).text, /Aucun produit ne correspond/);
});

test('paiement Wave : numéro affiché, référence envoyée après la commande', async () => {
  const { saveSettings } = await import('../src/lib/settings.js');
  saveSettings({ enable_wave: '1', wave_number: '77 000 11 22', wave_holder: 'Boutique Test' });
  const c = client(app.base);
  await c.post('/panier/ajouter', { body: { id: productId('sel-fin-sachet-1-kg'), qty: 2 } });
  const page = await c.get('/commande');
  assert.match(page.text, /77 000 11 22/); assert.match(page.text, /Boutique Test/);
  await sleep(2100);
  const zone = app.db.get('SELECT id FROM delivery_zones').id;
  const r = await c.post('/commande', { body: { _t: formToken(page.text), customer_name: 'Moussa Test', phone: '700000000', address: 'Rue test 1', zone_id: zone, payment: 'wave' } });
  assert.equal(r.status, 303);
  const conf = await c.get(r.location);
  assert.match(conf.text, /77 000 11 22/); assert.match(conf.text, /Montant exact/);
  const bad = await c.post(`${r.location}/paiement`, { body: { payment_ref: 'T123', phone: '711111111' } });
  assert.equal(bad.status, 303); assert.equal(app.db.get('SELECT payment_ref FROM orders WHERE code = ?', r.location.split('/').pop()).payment_ref, '');
  await c.post(`${r.location}/paiement`, { body: { payment_ref: 'T123', phone: '70 000 00 00' } });
  assert.equal(app.db.get('SELECT payment_ref FROM orders WHERE code = ?', r.location.split('/').pop()).payment_ref, 'T123');
  saveSettings({ enable_wave: '0' });
});

test('payer après la commande : passer du paiement à la livraison à Wave', async () => {
  const { saveSettings } = await import('../src/lib/settings.js');
  saveSettings({ enable_wave: '1', wave_number: '77 000 11 22' });
  const c = client(app.base);
  await c.post('/panier/ajouter', { body: { id: productId('sel-fin-sachet-1-kg'), qty: 1 } });
  const page = await c.get('/commande'); await sleep(2100);
  const zone = app.db.get('SELECT id FROM delivery_zones').id;
  const r = await c.post('/commande', { body: { _t: formToken(page.text), customer_name: 'Awa Test', phone: '700000001', address: 'Rue test 2', zone_id: zone, payment: 'cod' } });
  const code = r.location.split('/').pop();
  const track = await client(app.base).get(`/suivi?code=${code}&tel=70%20000%2000%2001`);
  assert.match(track.text, /Payer ma commande en ligne/); assert.match(track.text, /77 000 11 22/);
  const pay = client(app.base);
  await pay.post(`/commande/confirmation/${code}/paiement`, { body: { phone: '700000001', method: 'wave', payment_ref: 'W-777' } });
  const o = app.db.get('SELECT payment_method, payment_ref FROM orders WHERE code = ?', code);
  assert.equal(o.payment_method, 'wave'); assert.equal(o.payment_ref, 'W-777');
  const ev = app.db.all('SELECT note FROM order_events WHERE order_id = (SELECT id FROM orders WHERE code = ?)', code).map((e) => e.note).join('|');
  assert.match(ev, /Mode de paiement changé/);
  // téléphone incorrect : refusé
  await pay.post(`/commande/confirmation/${code}/paiement`, { body: { phone: '711111111', method: 'cod' } });
  assert.equal(app.db.get('SELECT payment_method FROM orders WHERE code = ?', code).payment_method, 'wave');
  saveSettings({ enable_wave: '0' });
});
