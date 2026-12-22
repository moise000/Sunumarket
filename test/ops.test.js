import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { boot, client, csrfOf, login } from './helpers.js';

let app; let c;
test.before(async () => { app = await boot(); c = client(app.base); await login(c, app.admin); });
test.after(async () => { await app.close(); });

test('/sante répond sans authentification', async () => {
  const r = await client(app.base).get('/sante'); assert.equal(r.status, 200); assert.equal(JSON.parse(r.text).ok, true);
});

test('exports et système : réservés à l’admin connecté', async () => {
  const anon = client(app.base);
  for (const u of ['/admin/systeme', '/admin/export/commandes.csv', '/admin/export/clients.csv', '/admin/import-produits']) {
    const r = await anon.get(u); assert.ok([302, 303, 401, 403].includes(r.status), u);
  }
  const ok = await c.get('/admin/systeme'); assert.equal(ok.status, 200);
});

test('sauvegarde : création, téléchargement, traversée de chemin refusée', async () => {
  const page = await c.get('/admin/systeme');
  const r = await c.post('/admin/systeme/sauvegarde', { body: { _csrf: csrfOf(page.text) } });
  assert.equal(r.status, 303);
  const after = await c.get('/admin/systeme');
  const name = after.text.match(/sauvegardes\/([^/"]+)\/base/)?.[1]; assert.ok(name, 'sauvegarde listée');
  const dl = await c.get(`/admin/systeme/sauvegardes/${name}/base`); assert.equal(dl.status, 200);
  assert.ok(dl.headers.get('content-disposition').includes('attachment'));
  for (const bad of ['..', '%2e%2e', '..%2f..%2fetc', 'x'])  { const b = await c.get(`/admin/systeme/sauvegardes/${bad}/base`); assert.ok([400, 404].includes(b.status), bad); }
});

test('export CSV : BOM, séparateur, neutralisation des formules', async () => {
  app.db.run("UPDATE orders SET customer_name = '=HYPERLINK(\"x\")' WHERE id = (SELECT MIN(id) FROM orders)");
  if (!app.db.get('SELECT 1 FROM orders')) return;
  const r = await c.get('/admin/export/commandes.csv');
  assert.equal(r.status, 200); assert.ok(r.text.startsWith('\ufeffCode;'));
  assert.ok(r.text.includes('"\'=HYPERLINK(""x"")"'), 'formule neutralisée');
});

test('import du catalogue : création, mise à jour, erreurs', async () => {
  const send = async (csv) => {
    const page = await c.get('/admin/import-produits');
    const form = new FormData(); form.set('_csrf', csrfOf(page.text)); form.set('file', new Blob([csv], { type: 'text/csv' }), 'p.csv');
    return c.req('POST', '/admin/import-produits', { form });
  };
  const csv = 'nom;categorie;prix;stock\nTest Import A;Rayon Import;1 500 FCFA;12\n;X;100;1\nTest Import B;Rayon Import;abc;1\n';
  let r = await send(csv); assert.equal(r.status, 200);
  assert.match(r.text, /<strong>1<\/strong> produit\(s\) créé\(s\)/); assert.match(r.text, /2<\/strong> ligne/);
  const p = app.db.get("SELECT * FROM products WHERE name = 'Test Import A'"); assert.equal(p.price, 1500); assert.equal(p.stock, 12);
  r = await send('nom;prix;stock\nTest Import A;1800;20\n');
  assert.match(r.text, /<strong>1<\/strong> mis à jour/);
  const q = app.db.get("SELECT * FROM products WHERE name = 'Test Import A'"); assert.equal(q.price, 1800); assert.equal(q.stock, 20);
  assert.ok(app.db.get("SELECT 1 FROM stock_movements WHERE product_id = ? AND reason = 'Import CSV' AND delta = 8", p.id));
  const bad = await send('foo;bar\n1;2\n'); assert.equal(bad.status, 400);
});

test('recherche admin : accents, majuscules, œ, téléphone avec espaces', async () => {
  const names = app.db.all("SELECT name FROM products WHERE kind = 'product' AND published = 1").map((r) => r.name);
  const accented = names.find((n) => /[éèêàçœ]/i.test(n));
  if (accented) {
    const plain = accented.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/gi, 'oe').toUpperCase();
    const r = await c.get(`/admin/produits?q=${encodeURIComponent(plain)}`);
    assert.ok(r.text.includes(accented.replace(/&/g, '&amp;')) || r.text.includes(accented), `« ${plain} » doit trouver « ${accented} »`);
  }
  const o = app.db.get('SELECT * FROM orders ORDER BY id LIMIT 1');
  if (o) {
    const spaced = `+221 ${o.phone.slice(0, 2)} ${o.phone.slice(2, 5)} ${o.phone.slice(5)}`;
    const r = await c.get(`/admin/commandes?q=${encodeURIComponent(spaced)}`);
    assert.ok(r.text.includes(o.code), 'téléphone avec +221 et espaces');
    const r2 = await c.get(`/admin/commandes?q=${encodeURIComponent(o.code.toLowerCase())}`);
    assert.ok(r2.text.includes(o.code), 'code en minuscules');
  }
  const none = await c.get('/admin/produits?q=zzzzintrouvable'); assert.equal(none.status, 200);
});

test('XSS : les champs saisis par les clients sont échappés partout (admin, suivi, WhatsApp)', async () => {
  const { formToken, sleep } = await import('./helpers.js');
  const evil = '<img src=x onerror=alert(1)>';
  const cl = client(app.base);
  const pid = app.db.get("SELECT id FROM products WHERE kind = 'product' AND published = 1 AND stock > 5 ORDER BY id").id;
  await cl.post('/panier/ajouter', { body: { id: pid, qty: 1 } });
  const page = await cl.get('/commande'); await sleep(2100);
  const zone = app.db.get('SELECT id FROM delivery_zones ORDER BY id').id;
  const r = await cl.post('/commande', { body: { _t: formToken(page.text), customer_name: evil, phone: '77 999 88 77', address: evil, landmark: evil, note: evil, zone_id: zone, payment: 'cod' } });
  assert.equal(r.status, 303);
  const o = app.db.get('SELECT id, code FROM orders ORDER BY id DESC');
  const pages = [await cl.get(r.location), await c.get('/admin/commandes'), await c.get(`/admin/commandes/${o.id}`), await c.get('/admin/clients'), await c.get('/admin/')];
  for (const [i, p] of pages.entries()) { assert.equal(p.status, 200); assert.ok(!p.text.includes('<img src=x onerror'), 'balise non échappée dans la page n°' + i); }
  assert.ok(pages[2].text.includes('&lt;img'), 'échappé dans le détail');
});

test('recherche admin : suggestions JSON (format=suggest) pour chaque liste', async () => {
  for (const [path, q] of [['/admin/produits', 'riz'], ['/admin/commandes', 'sm'], ['/admin/clients', '7'], ['/admin/stock', 'riz'], ['/admin/categories', 'riz']]) {
    const r = await c.get(`${path}?q=${q}&format=suggest`);
    assert.equal(r.status, 200, path);
    const d = JSON.parse(r.text); assert.ok(Array.isArray(d.items) && d.items.length <= 8, path);
    for (const it of d.items) { assert.ok(it.title && it.href.startsWith('/admin/'), path); }
  }
  const anon = await client(app.base).get('/admin/produits?q=riz&format=suggest'); assert.ok([302, 303, 401, 403].includes(anon.status));
});
