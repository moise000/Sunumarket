import { html, formatDateTime } from '../../lib/html.js';
import { db } from '../../db.js';
import { config } from '../../config.js';
import { HttpError } from '../../lib/http.js';
import { verifyPassword, dummyVerify, createSession, destroySession, requireCsrf, rateCount, rateHit, rateReset, setFlash, takeFlash, publicFormToken, checkPublicFormToken, hashPassword, passwordProblem, audit, pendingTwoFactor, readPendingTwoFactor, totpVerify } from '../../lib/security.js';
import { getSettings } from '../../lib/settings.js';
import { isEmail } from '../../lib/validate.js';
import { adminLayout, csrf, ico } from '../../views/admin.js';

const WINDOW = 15 * 60 * 1000;
const MAX_IP = 20; const MAX_EMAIL = 5;

/** Protège toute la zone /admin : session obligatoire, pas de cache, CSRF sur les requêtes modifiantes. */
export async function requireAdmin(ctx, next) {
  ctx.setHeader('Cache-Control', 'no-store');
  ctx.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (!ctx.admin) {
    if (ctx.method === 'GET' || ctx.method === 'HEAD') return ctx.redirect('/admin/connexion');
    throw new HttpError(401, 'Session expirée. Veuillez vous reconnecter.');
  }
  if (['GET', 'HEAD'].includes(ctx.method)) return next();
  requireCsrf(ctx);
  try { await next(); } catch (e) { audit(ctx, `${ctx.method} ${ctx.path}`, '', { ok: false }); throw e; }
  audit(ctx, `${ctx.method} ${ctx.path}`);
}
export const requireRole = (role) => async (ctx, next) => {
  if (ctx.admin?.role !== role) throw new HttpError(403, 'Accès réservé aux administrateurs.');
  await next();
};

function loginPage(ctx, { error, email = '', twofa = false } = {}, status = 200) {
  const s = getSettings();
  ctx.setHeader('Cache-Control', 'no-store');
  ctx.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const page = '<!doctype html>\n' + html`
<html lang="fr"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
  <title>Connexion — Administration ${s.site_name}</title>
  <link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" href="/img/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/img/apple-touch-icon.png">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Sora:wght@600;700;800&display=swap">
  <link rel="stylesheet" href="/css/base.css?v=${config.assetVersion}"><link rel="stylesheet" href="/css/admin.css?v=${config.assetVersion}">
</head><body class="login">
  <main class="login__card">
    <div class="login__brand"><img class="brand__logo" src="${s.logo || '/img/favicon.svg'}" alt="" width="52" height="52"><div><strong>${s.site_name}</strong><small>Espace d’administration</small></div></div>
    <h1>${twofa ? 'Vérification' : 'Connexion'}</h1>
    ${error ? html`<div class="alert alert--error" role="alert"><span>${error}</span></div>` : ''}
    ${twofa ? html`<form method="post" action="/admin/connexion/2fa" data-loading autocomplete="off">
      <p class="muted">Saisissez le code à 6 chiffres affiché par votre application d’authentification.</p>
      <div class="field"><label class="field__label" for="f-code">Code de vérification</label><input class="input" id="f-code" name="code" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" required autofocus></div>
      <button class="btn btn--primary btn--block" type="submit"><span class="btn__label">Valider</span><span class="btn__spinner" aria-hidden="true"></span></button>
    </form>` : html`<form method="post" action="/admin/connexion" data-loading>
      <input type="hidden" name="_t" value="${publicFormToken()}">
      <div class="field"><label class="field__label" for="f-email">Adresse e-mail</label><input class="input" id="f-email" type="email" name="email" value="${email}" autocomplete="username" required autofocus maxlength="254"></div>
      <div class="field"><label class="field__label" for="f-password">Mot de passe</label><input class="input" id="f-password" type="password" name="password" autocomplete="current-password" required maxlength="200"></div>
      <button class="btn btn--primary btn--block" type="submit"><span class="btn__label">Se connecter</span><span class="btn__spinner" aria-hidden="true"></span></button>
    </form>`}
    <p class="login__back"><a href="/">← Retour au site</a></p>
  </main>
  <script src="/js/base.js?v=${config.assetVersion}" defer></script>
</body></html>`;
  ctx.html(page, status);
}

export const loginForm = (ctx) => (ctx.admin ? ctx.redirect('/admin') : loginPage(ctx));

export async function loginSubmit(ctx) {
  const email = String(ctx.body.email || '').trim().toLowerCase().slice(0, 254);
  const password = String(ctx.body.password || '').slice(0, 200);
  const ipBucket = `login:ip:${ctx.ip}`; const mailBucket = `login:email:${email}`;
  if (rateCount(ipBucket, WINDOW) >= MAX_IP || (email && rateCount(mailBucket, WINDOW) >= MAX_EMAIL)) {
    audit(ctx, 'Connexion bloquée (trop de tentatives)', email, { ok: false, admin: null });
    return loginPage(ctx, { error: 'Trop de tentatives. Réessayez dans quelques minutes.', email }, 429);
  }
  const fail = (msg = 'Identifiants incorrects.') => { rateHit(ipBucket); if (email) rateHit(mailBucket); audit(ctx, 'Connexion échouée', email, { ok: false, admin: null }); return loginPage(ctx, { error: msg, email }, 401); };
  if (!checkPublicFormToken(ctx.body._t)) return fail('Formulaire expiré. Veuillez réessayer.');
  if (!isEmail(email) || !password) { await dummyVerify(password); return fail(); }
  const admin = db.get('SELECT * FROM admins WHERE email = ?', email);
  // Même durée de calcul que le compte existe ou non (pas d'énumération par le temps de réponse).
  const ok = admin ? await verifyPassword(password, admin.password_hash) : await dummyVerify(password);
  if (!admin || !ok || !admin.active) return fail();
  rateReset(mailBucket);
  if (admin.totp_enabled) { // mot de passe validé : il reste le code de l’application d’authentification
    ctx.setCookie('sm_2fa', pendingTwoFactor(admin.id), { maxAge: 300, sameSite: 'Strict' });
    return loginPage(ctx, { twofa: true });
  }
  finishLogin(ctx, admin);
}

function finishLogin(ctx, admin) {
  db.run("UPDATE admins SET last_login_at = datetime('now') WHERE id = ?", admin.id);
  createSession(ctx, admin);
  audit(ctx, 'Connexion', '', { admin });
  ctx.redirect('/admin');
}

export function twoFactorLoginSubmit(ctx) {
  const id = readPendingTwoFactor(ctx.cookies.sm_2fa);
  const admin = id && db.get('SELECT * FROM admins WHERE id = ? AND active = 1 AND totp_enabled = 1', id);
  if (!admin) { ctx.clearCookie('sm_2fa'); return ctx.redirect('/admin/connexion'); }
  const bucket = `login:2fa:${admin.id}`;
  if (rateCount(bucket, WINDOW) >= MAX_EMAIL) {
    audit(ctx, 'Connexion bloquée (trop de codes 2FA erronés)', admin.email, { ok: false, admin: null });
    return loginPage(ctx, { twofa: true, error: 'Trop de tentatives. Réessayez dans quelques minutes.' }, 429);
  }
  const step = totpVerify(admin.totp_secret, ctx.body.code, admin.totp_last_step);
  if (!step) { rateHit(bucket); audit(ctx, 'Connexion échouée (code 2FA)', admin.email, { ok: false, admin: null }); return loginPage(ctx, { twofa: true, error: 'Code incorrect ou expiré.' }, 401); }
  rateReset(bucket);
  db.run('UPDATE admins SET totp_last_step = ? WHERE id = ?', step, admin.id); // un code ne sert qu’une fois
  ctx.clearCookie('sm_2fa');
  finishLogin(ctx, admin);
}

export function logout(ctx) {
  audit(ctx, 'Déconnexion');
  destroySession(ctx);
  setFlash(ctx, 'success', 'Vous êtes déconnecté.');
  ctx.redirect('/admin/connexion');
}

// ───────────── Mon compte & utilisateurs ─────────────
export function accountPage(ctx, { error } = {}) {
  const body = html`
  <div class="panel adm-form adm-form--narrow">
    <h2>Changer mon mot de passe</h2>
    ${error ? html`<div class="alert alert--error" role="alert"><span>${error}</span></div>` : ''}
    <form method="post" action="/admin/compte" autocomplete="off">${csrf(ctx)}
      <div class="field"><label class="field__label" for="f-cur">Mot de passe actuel</label><input class="input" id="f-cur" type="password" name="current" autocomplete="current-password" required></div>
      <div class="field"><label class="field__label" for="f-new">Nouveau mot de passe</label><input class="input" id="f-new" type="password" name="password" autocomplete="new-password" required minlength="10"><p class="field__help">10 caractères minimum, avec au moins une lettre et un chiffre.</p></div>
      <div class="field"><label class="field__label" for="f-new2">Confirmer</label><input class="input" id="f-new2" type="password" name="password2" autocomplete="new-password" required></div>
      <button class="btn btn--primary" type="submit">Mettre à jour</button>
    </form>
  </div>`;
  const tf = db.value('SELECT totp_enabled FROM admins WHERE id = ?', ctx.admin.id);
  const full = html`${body}<div class="panel adm-form adm-form--narrow"><h2>Double authentification ${tf ? html`<span class="pill pill--success">Activée</span>` : html`<span class="pill pill--accent">Recommandée</span>`}</h2>
    <p>Ajoutez un code temporaire sur votre téléphone en plus du mot de passe.</p><a class="btn btn--ghost btn--sm" href="/admin/compte/2fa">${tf ? 'Gérer la 2FA' : 'Activer la 2FA'}</a></div>`;
  ctx.html(adminLayout(ctx, { title: 'Mon compte', body: full }));
}

export async function accountSave(ctx) {
  const { current = '', password = '', password2 = '' } = ctx.body;
  const row = db.get('SELECT * FROM admins WHERE id = ?', ctx.admin.id);
  if (!(await verifyPassword(String(current), row.password_hash))) return accountPage(ctx, { error: 'Le mot de passe actuel est incorrect.' });
  if (password !== password2) return accountPage(ctx, { error: 'La confirmation ne correspond pas.' });
  const problem = passwordProblem(String(password), row.email);
  if (problem) return accountPage(ctx, { error: problem });
  db.run("UPDATE admins SET password_hash = ?, updated_at = datetime('now') WHERE id = ?", await hashPassword(String(password)), row.id);
  // Toutes les autres sessions de ce compte sont fermées.
  db.run('DELETE FROM admin_sessions WHERE admin_id = ? AND id <> ?', row.id, ctx.session.id);
  setFlash(ctx, 'success', 'Mot de passe mis à jour.');
  ctx.redirect('/admin/compte');
}

export function usersPage(ctx, { error } = {}) {
  const users = db.all('SELECT id, email, name, role, active, last_login_at, totp_enabled FROM admins ORDER BY id');
  const body = html`
  <div class="panel"><div class="table-wrap"><table class="table table--cards">
    <thead><tr><th>Nom</th><th>E-mail</th><th>Rôle</th><th>Dernière connexion</th><th>État</th><th><span class="sr-only">Actions</span></th></tr></thead>
    <tbody>${users.map((u) => html`<tr>
      <td data-label="Nom">${u.name}</td><td data-label="E-mail">${u.email}</td><td data-label="Rôle">${u.role === 'admin' ? 'Administrateur' : 'Éditeur'}</td>
      <td data-label="Dernière connexion">${u.last_login_at ? formatDateTime(u.last_login_at) : '—'}</td>
      <td data-label="État">${u.active ? 'Actif' : 'Désactivé'} · ${u.totp_enabled ? '2FA ✓' : '2FA non activée'}${u.totp_enabled && u.id !== ctx.admin.id ? html`<form method="post" action="/admin/utilisateurs/${u.id}/2fa-reset" class="inline">${csrf(ctx)}<button class="btn btn--ghost btn--sm" type="submit">Réinitialiser</button></form>` : ''}</td>
      <td class="table__actions">${u.id !== ctx.admin.id ? html`<form method="post" action="/admin/utilisateurs/${u.id}/etat">${csrf(ctx)}<button class="btn btn--ghost btn--sm" type="submit">${u.active ? 'Désactiver' : 'Réactiver'}</button></form>` : html`<span class="muted">Vous</span>`}</td></tr>`)}</tbody></table></div></div>
  <div class="panel adm-form adm-form--narrow"><h2>Ajouter un utilisateur</h2>
    ${error ? html`<div class="alert alert--error" role="alert"><span>${error}</span></div>` : ''}
    <form method="post" action="/admin/utilisateurs" autocomplete="off">${csrf(ctx)}
      <div class="field"><label class="field__label" for="u-name">Nom</label><input class="input" id="u-name" name="name" required maxlength="100"></div>
      <div class="field"><label class="field__label" for="u-email">E-mail</label><input class="input" id="u-email" type="email" name="email" required maxlength="254"></div>
      <div class="field"><label class="field__label" for="u-role">Rôle</label><select class="input" id="u-role" name="role"><option value="editor">Éditeur (contenus uniquement)</option><option value="admin">Administrateur</option></select></div>
      <div class="field"><label class="field__label" for="u-pw">Mot de passe initial</label><input class="input" id="u-pw" type="password" name="password" required minlength="10" autocomplete="new-password"><p class="field__help">10 caractères minimum, avec lettre et chiffre.</p></div>
      <button class="btn btn--primary" type="submit">Créer le compte</button></form></div>`;
  ctx.html(adminLayout(ctx, { title: 'Utilisateurs', active: 'users', body }));
}

export async function usersCreate(ctx) {
  const name = String(ctx.body.name || '').trim().slice(0, 100); const email = String(ctx.body.email || '').trim().toLowerCase();
  const role = ctx.body.role === 'admin' ? 'admin' : 'editor'; const pw = String(ctx.body.password || '');
  if (!name || !isEmail(email)) return usersPage(ctx, { error: 'Nom et e-mail valides obligatoires.' });
  const problem = passwordProblem(pw, email); if (problem) return usersPage(ctx, { error: problem });
  if (db.get('SELECT id FROM admins WHERE email = ?', email)) return usersPage(ctx, { error: 'Cette adresse est déjà utilisée.' });
  db.run('INSERT INTO admins (email,name,password_hash,role) VALUES (?,?,?,?)', email, name, await hashPassword(pw), role);
  setFlash(ctx, 'success', 'Compte créé.'); ctx.redirect('/admin/utilisateurs');
}

export function usersToggle(ctx) {
  const id = Number(ctx.params.id);
  if (id === ctx.admin.id) throw new HttpError(400, 'Vous ne pouvez pas désactiver votre propre compte.');
  const u = db.get('SELECT * FROM admins WHERE id = ?', id); if (!u) throw new HttpError(404);
  if (u.active && u.role === 'admin' && db.value("SELECT COUNT(*) FROM admins WHERE role='admin' AND active=1") <= 1) throw new HttpError(400, 'Il doit rester au moins un administrateur actif.');
  db.run("UPDATE admins SET active = ?, updated_at = datetime('now') WHERE id = ?", u.active ? 0 : 1, id);
  if (u.active) db.run('DELETE FROM admin_sessions WHERE admin_id = ?', id);
  setFlash(ctx, 'success', 'Compte mis à jour.'); ctx.redirect('/admin/utilisateurs');
}
