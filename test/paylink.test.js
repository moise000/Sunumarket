import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, client, formToken, sleep } from './helpers.js';

test('paiement mobile : bouton qui ouvre Wave avec le montant, Orange Money via lien ou #144#', async () => {
  const app = await boot();
  try {
    const set = (k, v) => app.db.run("INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", k, v);
    set('enable_wave', '1'); set('enable_om', '1'); set('wave_number', '77 000 00 01'); set('om_number', '77 000 00 02');
    set('wave_link', 'https://pay.wave.com/m/M_sn_TEST/c/sn/');
    const { getSettings } = await import('../src/lib/settings.js'); // le cache se vide à la sauvegarde : on force
    const { saveSettings } = await import('../src/lib/settings.js'); saveSettings({ wave_link: 'https://pay.wave.com/m/M_sn_TEST/c/sn/' });
    void getSettings;
    const place = async (payment) => {
      const c = client(app.base);
      const p = app.db.get("SELECT id FROM products WHERE kind = 'product' AND published = 1 AND stock > 5 ORDER BY id").id;
      await c.post('/panier/ajouter', { body: { id: p, qty: 1 } });
      const page = await c.get('/commande'); await sleep(2100);
      const zone = app.db.get('SELECT id FROM delivery_zones ORDER BY id').id;
      const r = await c.post('/commande', { body: { _t: formToken(page.text), customer_name: 'Awa Ba', phone: '77 321 00 00', address: 'Rue 1', zone_id: zone, payment } });
      assert.equal(r.status, 303);
      return (await c.get(r.headers.get('location'))).text;
    };
    const w = await place('wave');
    assert.match(w, /href="https:\/\/pay\.wave\.com\/m\/M_sn_TEST\/c\/sn\/\?amount=\d+"/);
    assert.match(w, /Payer [^<]*FCFA[^<]* avec Wave/);
    const o1 = await place('orange_money');
    assert.ok(o1.includes('tel:%23144%23'), 'menu USSD sans lien Orange Money');
    saveSettings({ om_link: 'https://pay.example-om.sn/m/123' });
    const o2 = await place('orange_money');
    assert.ok(o2.includes('https://pay.example-om.sn/m/123') && !o2.includes('tel:%23144%23'));
    const checkout = await client(app.base).get('/commande');
    assert.ok(!checkout.text.includes('pay.wave.com'), 'pas de bouton de paiement avant la commande');
  } finally { await app.close(); }
});
