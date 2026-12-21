import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, client, formToken, csrfOf, sleep } from './helpers.js';

let app;
test.before(async () => { app = await boot(); });
test.after(async () => { await app.close(); });

const pid = () => app.db.get("SELECT id FROM products WHERE kind = 'product' AND published = 1 AND stock > 20 ORDER BY id").id;
async function order(c, phone, pay = 'cod') {
  await c.post('/panier/ajouter', { body: { id: pid(), qty: 1 } });
  const page = await c.get('/commande'); await sleep(2100);
  const zone = app.db.get('SELECT id FROM delivery_zones ORDER BY id').id;
  return c.post('/commande', { body: { _t: formToken(page.text), customer_name: 'Awa Ndiaye', phone, address: 'Rue 10, Médina', zone_id: zone, payment: pay } });
}

test('mots de passe : politique renforcée', () => {
  const { passwordProblem } = app.sec;
  assert.ok(passwordProblem('court1'));
  assert.ok(passwordProblem('Password12345'), 'mot courant refusé');
  assert.ok(passwordProblem('Azerty123456'));
  assert.ok(passwordProblem('moussa.doumbouya99', 'moussa.doumbouya@gmail.com'), 'contient l’e-mail');
  assert.equal(passwordProblem('Tr0ubadour-Rouge-47'), null);
  assert.equal(passwordProblem('Ccjs-Admin-7Kq4Wm2x'), null);
});

test('TOTP : vecteur de test RFC 6238 et anti-rejeu', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // « 12345678901234567890 »
  assert.equal(app.sec.totpCode(secret, 59000), '287082');
  assert.equal(app.sec.totpVerify(secret, '287082', 0, 59000), 1);
  assert.equal(app.sec.totpVerify(secret, '287082', 1, 59000), 0, 'un code ne sert qu’une fois');
  assert.equal(app.sec.totpVerify(secret, '000000', 0, 59000), 0);
  assert.equal(app.sec.totpVerify(secret, 'abcdef', 0, 59000), 0);
});

test('confirmation : réservée au client qui vient de commander', async () => {
  const c = client(app.base);
  const r = await order(c, '77 111 22 33'); assert.equal(r.status, 303);
  const url = r.location; const code = url.split('/').pop();
  const mine = await c.get(url); assert.equal(mine.status, 200); assert.match(mine.text, /Rue 10/);
  assert.equal(mine.headers.get('cache-control'), 'no-store');
  assert.equal(mine.headers.get('referrer-policy'), 'same-origin', 'aucun Referer vers les autres sites');
  const stranger = await client(app.base).get(url);
  assert.equal(stranger.status, 303); assert.equal(stranger.location, `/suivi?code=${code}`);
  assert.doesNotMatch(stranger.text, /Rue 10|771112233/);
  // un cookie forgé ne donne pas accès
  const forged = client(app.base); forged.jar.set('sm_o', `${code}.aaaaaaaaaaaaaaaaaaaaaa`);
  assert.equal((await forged.get(url)).status, 303);
});

test('formulaires : Origin du même site accepté, Origin « null » ou étranger refusé', async () => {
  const c = client(app.base);
  const ok = await c.post('/panier/ajouter', { body: { id: pid(), qty: 1 }, headers: { origin: app.base } }); assert.equal(ok.status, 303);
  assert.equal((await c.post('/panier/ajouter', { body: { id: pid(), qty: 1 }, headers: { origin: 'null' } })).status, 403);
  assert.equal((await c.post('/panier/ajouter', { body: { id: pid(), qty: 1 }, headers: { origin: 'https://evil.example' } })).status, 403);
});

test('anti-abus : commandes répétées d’un même numéro', async () => {
  const c = client(app.base);
  const phone = '77 999 88 77'; const results = [];
  for (let i = 0; i < 5; i++) results.push((await order(c, phone)).status);
  assert.deepEqual(results.slice(0, 4), [303, 303, 303, 303]);
  assert.equal(results[4], 429, 'la 5e commande en une heure est refusée');
});

test('codes promo : tentatives limitées', async () => {
  const c = client(app.base); let last = 0;
  for (let i = 0; i < 17; i++) last = (await c.post('/panier/code', { body: { code: 'FAUX' + i } })).status;
  assert.equal(last, 429);
});

test('admin : journal, 2FA de bout en bout', async () => {
  const a = client(app.base);
  const doLogin = async (email, password) => { const p = await a.get('/admin/connexion'); await sleep(2100); return a.post('/admin/connexion', { body: { _t: formToken(p.text), email, password } }); };
  let r = await doLogin(app.admin.email, 'mauvais-mot-de-passe'); assert.equal(r.status, 401);
  r = await doLogin(app.admin.email, app.admin.password); assert.equal(r.status, 303); assert.equal(r.location, '/admin');
  assert.match(a.jar.get('sm_sid') || '', /./);
  // activation 2FA
  let page = await a.get('/admin/compte/2fa'); assert.match(page.text, /Configurer la 2FA/);
  const csrf = csrfOf(page.text);
  await a.post('/admin/compte/2fa/demarrer', { body: { _csrf: csrf } });
  const secret = app.db.get('SELECT totp_secret FROM admins WHERE email = ?', app.admin.email).totp_secret; assert.match(secret, /^[A-Z2-7]{32}$/);
  page = await a.get('/admin/compte/2fa'); assert.match(page.text, /otpauth:\/\//);
  r = await a.post('/admin/compte/2fa/activer', { body: { _csrf: csrf, code: '000000' } }); assert.equal(r.status, 200); assert.match(r.text, /Code incorrect/);
  r = await a.post('/admin/compte/2fa/activer', { body: { _csrf: csrf, code: app.sec.totpCode(secret) } }); assert.equal(r.status, 303);
  assert.equal(app.db.get('SELECT totp_enabled FROM admins WHERE email = ?', app.admin.email).totp_enabled, 1);
  // nouvelle connexion : le mot de passe seul ne suffit plus
  const b = client(app.base);
  const p2 = await b.get('/admin/connexion'); await sleep(2100);
  r = await b.post('/admin/connexion', { body: { _t: formToken(p2.text), email: app.admin.email, password: app.admin.password } });
  assert.equal(r.status, 200); assert.match(r.text, /Code de vérification/); assert.equal((await b.get('/admin')).status, 303, 'pas de session sans code');
  r = await b.post('/admin/connexion/2fa', { body: { code: '123456' } }); assert.equal(r.status, 401);
  // le code de l’activation est déjà consommé (anti-rejeu) : on présente celui du pas suivant (tolérance ±1)
  const next = app.sec.totpCode(secret, Date.now() + 30_000);
  r = await b.post('/admin/connexion/2fa', { body: { code: app.sec.totpCode(secret) } }); assert.equal(r.status, 401, 'code déjà utilisé refusé');
  r = await b.post('/admin/connexion/2fa', { body: { code: next } });
  assert.equal(r.status, 303); assert.equal(r.location, '/admin');
  assert.equal((await b.get('/admin')).status, 200);
  assert.equal(b.jar.has('sm_2fa'), false, 'jeton intermédiaire supprimé');
  // la 2FA ne peut être contournée avec un faux cookie intermédiaire
  const f = client(app.base); f.jar.set('sm_2fa', '1.9999999999999.forgee');
  assert.equal((await f.post('/admin/connexion/2fa', { body: { code: next } })).location, '/admin/connexion');
  // journal
  const j = await b.get('/admin/journal'); assert.equal(j.status, 200);
  assert.match(j.text, /Connexion échouée/); assert.match(j.text, /2FA activée/);
  assert.equal((await b.get('/admin/journal?echecs=1')).status, 200);
  const ed = client(app.base); const pe = await ed.get('/admin/connexion'); await sleep(2100);
  await ed.post('/admin/connexion', { body: { _t: formToken(pe.text), email: 'editor@test.org', password: 'Editeur12345' } });
  assert.equal((await ed.get('/admin/journal')).status, 403, 'journal réservé aux administrateurs');
});

test('limiteur global : rafale de requêtes freinée', async () => {
  const c = client(app.base); let blocked = 0;
  for (let i = 0; i < 1250; i++) { const r = await c.get('/livraison'); if (r.status === 429) { blocked++; assert.ok(r.headers.get('retry-after')); break; } }
  assert.equal(blocked, 1);
});

