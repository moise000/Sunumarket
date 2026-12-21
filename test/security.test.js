import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boot, sleep } from './helpers.js';

const t = await boot({ seed: false });
const { sec } = t;
const { detectType, saveUpload, UploadError } = await import('../src/lib/uploads.js');
const { safeResolve } = await import('../src/lib/http.js');
const { validate } = await import('../src/lib/validate.js');
const fx = (n) => fs.readFileSync(path.join(import.meta.dirname, 'fixtures', n));
test.after(() => t.close());

test('mots de passe : hachage scrypt, jamais en clair, vérification correcte', async () => {
  const h = await sec.hashPassword('Motdepasse123');
  assert.ok(!h.includes('Motdepasse123'));
  assert.equal(await sec.verifyPassword('Motdepasse123', h), true);
  assert.equal(await sec.verifyPassword('autre', h), false);
  assert.equal(await sec.verifyPassword('x', 'format-invalide'), false);
  assert.ok(sec.passwordProblem('court1'));
  assert.ok(sec.passwordProblem('uniquementdeslettres'));
  assert.equal(sec.passwordProblem('Suffisant1234'), null);
});

test('jeton de formulaire public : trop rapide, falsifié et valide', async () => {
  const tok = sec.publicFormToken();
  assert.equal(sec.checkPublicFormToken(tok), false, 'refusé avant 2 s');
  await sleep(2100);
  assert.equal(sec.checkPublicFormToken(tok), true);
  assert.equal(sec.checkPublicFormToken(tok.slice(0, -2) + 'xx'), false);
  assert.equal(sec.checkPublicFormToken(''), false);
});

test('limitation de débit persistante', () => {
  const b = 'test:bucket';
  for (let i = 0; i < 3; i++) sec.rateHit(b);
  assert.equal(sec.rateCount(b, 60000), 3);
  sec.rateReset(b);
  assert.equal(sec.rateCount(b, 60000), 0);
});

test('détection de type par octets magiques', () => {
  assert.equal(detectType(fx('pic.png')), 'png');
  assert.equal(detectType(fx('pic.jpg')), 'jpg');
  assert.equal(detectType(fx('pic.webp')), 'webp');
  assert.equal(detectType(fx('doc.pdf')), 'pdf');
  assert.equal(detectType(fx('doc.docx')), 'docx');
  assert.equal(detectType(fx('sheet.xlsx')), 'xlsx');
  assert.equal(detectType(fx('fake.png')), null);
  assert.equal(detectType(Buffer.from('<?php echo 1; ?>   ')), null);
  assert.equal(detectType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')), null);
});

test('téléversement : refuse faux PNG, extension trompeuse, mauvais type, fichier trop gros', () => {
  assert.throws(() => saveUpload({ filename: 'a.png', data: fx('fake.png') }, { allow: ['image'], sub: 't' }), UploadError);
  assert.throws(() => saveUpload({ filename: 'a.jpg', data: fx('pic.png') }, { allow: ['image'], sub: 't' }), /extension/);
  assert.throws(() => saveUpload({ filename: 'a.pdf', data: fx('doc.pdf') }, { allow: ['image'], sub: 't' }), /Format non autorisé/);
  assert.throws(() => saveUpload({ filename: 'a.png', data: Buffer.concat([fx('pic.png'), Buffer.alloc(9 * 1024 * 1024)]) }, { allow: ['image'], sub: 't' }), /volumineux/);
  assert.throws(() => saveUpload({ filename: 'a.png', data: Buffer.alloc(0) }, { allow: ['image'], sub: 't' }), UploadError);
});

test('téléversement valide : nom aléatoire, extension réelle, nom d’origine jamais utilisé comme chemin', () => {
  const r = saveUpload({ filename: '../../../etc/passwd.png', data: fx('pic.png') }, { allow: ['image'], sub: 'tests' });
  assert.match(r.path, /^tests\/[a-z0-9-]+\.png$/);
  assert.ok(!r.path.includes('..'));
  assert.ok(fs.existsSync(path.join(process.env.UPLOAD_DIR, r.path)));
  const d = saveUpload({ filename: 'rapport.docx', data: fx('doc.docx') }, { allow: ['doc'], sub: 'docs', isPrivate: true });
  assert.equal(d.url, null);
  assert.ok(fs.existsSync(path.join(process.env.PRIVATE_DIR, d.path)));
});

test('résolution de chemin : traversal bloqué', () => {
  const root = '/srv/app/public';
  assert.equal(safeResolve(root, '../etc/passwd'), null);
  assert.equal(safeResolve(root, '..%2f..%2fetc/passwd'), null);
  assert.equal(safeResolve(root, 'a/../../b'), null);
  assert.equal(safeResolve(root, '%00.png'), null);
  assert.equal(safeResolve(root, '.env'), null);
  assert.equal(safeResolve(root, 'css/site.css'), path.join(root, 'css', 'site.css'));
});

test('validation : types, bornes, injections de contrôle', () => {
  const r = validate({ name: '  Awa\u0000 ', email: 'pas-un-email', phone: '12', d: '2026-13-45', n: '12x' }, {
    name: { required: true, max: 50 }, email: { type: 'email' }, phone: { type: 'phone' }, d: { type: 'date' }, n: { type: 'int' },
  });
  assert.equal(r.values.name, 'Awa');
  assert.ok(r.errors.email && r.errors.phone && r.errors.d && r.errors.n);
  assert.equal(validate({ e: ['a@b.co', 'x'] }, { e: { type: 'email' } }).ok, true, 'paramètres répétés : premier seulement');
});

test('messages flash : signature vérifiée', () => {
  const ctx = { cookies: {}, setCookie(n, v) { this.cookies[n] = v; }, clearCookie() {} };
  sec.setFlash(ctx, 'success', 'ok');
  const good = { cookies: { sm_flash: ctx.cookies.sm_flash }, clearCookie() {} };
  assert.deepEqual(sec.takeFlash(good), { t: 'success', m: 'ok' });
  const [p, s] = ctx.cookies.sm_flash.split('.');
  const forged = Buffer.from(JSON.stringify({ t: 'success', m: '<script>' })).toString('base64url');
  assert.equal(sec.takeFlash({ cookies: { sm_flash: `${forged}.${s}` }, clearCookie() {} }), null);
});
