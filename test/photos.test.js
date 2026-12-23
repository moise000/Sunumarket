import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, client, csrfOf, login } from './helpers.js';

let app; let c;
test.before(async () => { app = await boot(); c = client(app.base); await login(c, app.admin); });
test.after(async () => { await app.close(); });

// PNG 1x1 valide
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('photos en lot : rattachement par référence ou nom, doublons et remplacement', async () => {
  app.db.run("INSERT INTO products (kind, name, slug, price, sku, published) VALUES ('product','Riz brisé parfumé 5 kg','riz-brise-5kg',1500,'RIZ-001',1)");
  app.db.run("INSERT INTO products (kind, name, slug, price, sku, published) VALUES ('product','Huile végétale 5 L','huile-5l',2990,'HUI-001',1)");
  const page = await c.get('/admin/photos-lot'); assert.equal(page.status, 200);
  assert.match(page.text, /Envoyer des photos en lot/);
  const csrf = page.text.match(/data-csrf="([^"]+)"/)[1];
  const send = async (filename, extra = {}) => {
    const form = new FormData(); form.set('name', filename); for (const [k, v] of Object.entries(extra)) form.set(k, v);
    form.set('file', new Blob([PNG], { type: 'image/png' }), filename);
    const r = await c.req('POST', '/admin/photos-lot/envoyer', { form, headers: { 'x-csrf-token': csrf } });
    return { http: r.status, ...JSON.parse(r.text) };
  };
  let r = await send('riz-001.png'); assert.equal(r.status, 'ok');
  const row = () => app.db.get("SELECT image FROM products WHERE sku = 'RIZ-001'");
  assert.ok(row().image, 'photo enregistrée');
  r = await send('RIZ-001.png'); assert.equal(r.status, 'skipped');
  const j = await send('Riz-001 (1).png'); assert.equal(j.status, 'skipped');
  const first = row().image;
  const again = await send('riz-001.png'); assert.equal(again.status, 'skipped');
  assert.equal(row().image, first, 'pas de remplacement sans demande');
  const ok2 = await send('Huile végétale 5 L.png'); assert.equal(ok2.status, 'ok');
  assert.ok(app.db.get("SELECT image FROM products WHERE sku = 'HUI-001'").image);
  const none = JSON.parse((await c.req('POST', '/admin/photos-lot/envoyer', { form: (() => { const f = new FormData(); f.set('name', 'inconnu.png'); f.set('file', new Blob([PNG]), 'inconnu.png'); return f; })(), headers: { 'x-csrf-token': csrf } })).text);
  assert.equal(none.status, 'none');
  const rep = await send('riz-001.png', { replace: '1' }); assert.equal(rep.status, 'ok');
  assert.notEqual(row().image, first, 'remplacé sur demande');
  const csv = await c.get('/admin/photos-lot/liste.csv'); assert.equal(csv.status, 200); assert.ok(csv.text.startsWith('Nom du fichier'));
});

test('photos en lot : refuse sans jeton CSRF et les fichiers non image', async () => {
  const f = new FormData(); f.set('name', 'x.png'); f.set('file', new Blob([PNG]), 'x.png');
  const r = await c.req('POST', '/admin/photos-lot/envoyer', { form: f });
  assert.ok([400, 403].includes(r.status));
  const page = await c.get('/admin/photos-lot'); const csrf = page.text.match(/data-csrf="([^"]+)"/)[1];
  app.db.run("INSERT INTO products (kind, name, slug, price, sku, published) VALUES ('product','Sel fin','sel-fin',300,'SEL-001',1)");
  const g = new FormData(); g.set('name', 'SEL-001.png'); g.set('file', new Blob([Buffer.from('<?php echo 1;')]), 'SEL-001.png');
  const x = await c.req('POST', '/admin/photos-lot/envoyer', { form: g, headers: { 'x-csrf-token': csrf } });
  assert.equal(JSON.parse(x.text).status, 'error');
  assert.equal(app.db.get("SELECT image FROM products WHERE sku='SEL-001'").image, '');
});
