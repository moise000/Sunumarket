import { html, formatDateTime } from '../../lib/html.js';
import { db } from '../../db.js';
import { config } from '../../config.js';
import { HttpError } from '../../lib/http.js';
import { verifyPassword, totpNewSecret, totpVerify, totpUri, setFlash, audit, rateCount, rateHit, rateReset } from '../../lib/security.js';
import { getSettings } from '../../lib/settings.js';
import { adminLayout, csrf, pill, pagination } from '../../views/admin.js';

const group4 = (s) => s.match(/.{1,4}/g).join(' ');

// ───────────── Double authentification ─────────────
export function twoFactorPage(ctx, { error } = {}) {
  const me = db.get('SELECT email, totp_secret, totp_enabled FROM admins WHERE id = ?', ctx.admin.id);
  const issuer = getSettings().site_name || 'SunuMarket';
  const body = html`
  <div class="panel adm-form adm-form--narrow">
    <h2>Double authentification (2FA) ${me.totp_enabled ? pill('Activée', 'success') : pill('Désactivée', 'accent')}</h2>
    ${error ? html`<div class="alert alert--error" role="alert"><span>${error}</span></div>` : ''}
    ${me.totp_enabled ? html`
      <p>À chaque connexion, un code à 6 chiffres généré par votre application (Google Authenticator, Microsoft Authenticator, Authy…) est demandé en plus du mot de passe. Même si votre mot de passe est volé, personne ne peut entrer sans votre téléphone.</p>
      <form method="post" action="/admin/compte/2fa/desactiver" autocomplete="off">${csrf(ctx)}
        <div class="field"><label class="field__label" for="d-pw">Mot de passe actuel</label><input class="input" id="d-pw" type="password" name="password" autocomplete="current-password" required></div>
        <div class="field"><label class="field__label" for="d-code">Code à 6 chiffres</label><input class="input" id="d-code" name="code" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" required></div>
        <button class="btn btn--danger btn--sm" type="submit">Désactiver la 2FA</button></form>`
    : me.totp_secret ? html`
      <ol class="steps-help">
        <li>Installez une application d’authentification sur votre téléphone.</li>
        <li>Ajoutez un compte « saisie manuelle » avec cette clé (ou ouvrez le lien depuis votre téléphone) :
          <p class="secretbox"><code>${group4(me.totp_secret)}</code></p>
          <p><a href="${totpUri(me.totp_secret, me.email, issuer)}">Ouvrir dans l’application d’authentification</a></p></li>
        <li>Saisissez le code à 6 chiffres affiché pour confirmer :</li>
      </ol>
      <form method="post" action="/admin/compte/2fa/activer" autocomplete="off">${csrf(ctx)}
        <div class="field"><label class="field__label" for="a-code">Code à 6 chiffres</label><input class="input" id="a-code" name="code" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" required autofocus></div>
        <button class="btn btn--primary btn--sm" type="submit">Activer la 2FA</button></form>`
    : html`
      <p>Protégez votre accès : en plus du mot de passe, un code temporaire généré sur votre téléphone sera demandé à chaque connexion. <strong>Recommandé pour tous les administrateurs.</strong></p>
      <form method="post" action="/admin/compte/2fa/demarrer">${csrf(ctx)}<button class="btn btn--primary" type="submit">Configurer la 2FA</button></form>`}
    <p class="field__help"><a href="/admin/compte">← Mon compte</a></p>
  </div>`;
  ctx.html(adminLayout(ctx, { title: 'Double authentification', body }));
}

export function twoFactorStart(ctx) {
  const me = db.get('SELECT totp_enabled FROM admins WHERE id = ?', ctx.admin.id);
  if (!me.totp_enabled) db.run('UPDATE admins SET totp_secret = ?, totp_last_step = 0 WHERE id = ?', totpNewSecret(), ctx.admin.id);
  ctx.redirect('/admin/compte/2fa');
}

export function twoFactorEnable(ctx) {
  const bucket = `2fa:setup:${ctx.admin.id}`;
  if (rateCount(bucket, 15 * 60_000) >= 8) throw new HttpError(429, 'Trop de tentatives. Réessayez dans quelques minutes.');
  const me = db.get('SELECT totp_secret FROM admins WHERE id = ?', ctx.admin.id);
  const step = totpVerify(me.totp_secret, ctx.body.code);
  if (!step) { rateHit(bucket); return twoFactorPage(ctx, { error: 'Code incorrect. Vérifiez l’heure de votre téléphone et réessayez.' }); }
  db.run('UPDATE admins SET totp_enabled = 1, totp_last_step = ? WHERE id = ?', step, ctx.admin.id);
  audit(ctx, '2FA activée');
  setFlash(ctx, 'success', 'Double authentification activée.');
  ctx.redirect('/admin/compte/2fa');
}

export async function twoFactorDisable(ctx) {
  const bucket = `2fa:setup:${ctx.admin.id}`;
  if (rateCount(bucket, 15 * 60_000) >= 8) throw new HttpError(429, 'Trop de tentatives. Réessayez dans quelques minutes.');
  const me = db.get('SELECT * FROM admins WHERE id = ?', ctx.admin.id);
  const okPw = await verifyPassword(String(ctx.body.password || ''), me.password_hash);
  const step = totpVerify(me.totp_secret, ctx.body.code, me.totp_last_step);
  if (!okPw || !step) { rateHit(bucket); audit(ctx, 'Désactivation 2FA refusée', '', { ok: false }); return twoFactorPage(ctx, { error: 'Mot de passe ou code incorrect.' }); }
  rateReset(bucket);
  db.run("UPDATE admins SET totp_enabled = 0, totp_secret = '', totp_last_step = 0 WHERE id = ?", me.id);
  audit(ctx, '2FA désactivée');
  setFlash(ctx, 'success', 'Double authentification désactivée.');
  ctx.redirect('/admin/compte/2fa');
}

/** Un administrateur peut réinitialiser la 2FA d’un collègue qui a perdu son téléphone. */
export function twoFactorReset(ctx) {
  const id = Number(ctx.params.id) || 0;
  const u = db.get('SELECT id, email FROM admins WHERE id = ?', id);
  if (!u) throw new HttpError(404);
  db.run("UPDATE admins SET totp_enabled = 0, totp_secret = '', totp_last_step = 0 WHERE id = ?", id);
  db.run('DELETE FROM admin_sessions WHERE admin_id = ? AND id <> ?', id, ctx.session.id);
  audit(ctx, '2FA réinitialisée', u.email);
  setFlash(ctx, 'success', `2FA réinitialisée pour ${u.email}.`);
  ctx.redirect('/admin/utilisateurs');
}

// ───────────── Journal d'activité ─────────────
const LABELS = [
  [/^POST \/admin\/compte\/2fa\/demarrer/, 'Configuration de la 2FA démarrée'],
  [/^POST \/admin\/compte\/2fa\/activer/, 'Activation de la 2FA validée'],
  [/^POST \/admin\/compte\/2fa\/desactiver/, 'Désactivation de la 2FA demandée'],
  [/^POST \/admin\/utilisateurs\/\d+\/2fa-reset/, '2FA réinitialisée (utilisateur)'],
  [/^POST \/admin\/commandes\/\d+\/statut/, 'Statut de commande modifié'],
  [/^POST \/admin\/commandes\/\d+\/paiement/, 'Paiement de commande modifié'],
  [/^POST \/admin\/commandes\/\d+\/livreur/, 'Livreur assigné'],
  [/^POST \/admin\/parametres\/purger-demo/, 'Données de démonstration supprimées'],
  [/^POST \/admin\/parametres/, 'Paramètres modifiés'],
  [/^POST \/admin\/stock/, 'Stock modifié'],
  [/^POST \/admin\/compte$/, 'Mot de passe changé'],
  [/^POST \/admin\/utilisateurs\/\d+\/etat/, 'Compte activé/désactivé'],
  [/^POST \/admin\/utilisateurs$/, 'Utilisateur créé'],
  [/^POST \/admin\/messages\/\d+\/supprimer/, 'Message supprimé'],
  [/^POST \/admin\/messages/, 'Message traité'],
  [/^POST \/admin\/[\w-]+\/\d+\/supprimer/, 'Élément supprimé'],
  [/^POST \/admin\/[\w-]+\/\d+\/images/, 'Images modifiées'],
  [/^POST \/admin\/[\w-]+$/, 'Élément créé'],
  [/^POST \/admin\/[\w-]+\/\d+$/, 'Élément modifié'],
  [/^POST \/admin\/deconnexion/, 'Déconnexion'],
];
export const auditLabel = (a) => LABELS.find(([re]) => re.test(a))?.[1] || a;

export function journalPage(ctx) {
  const page = Math.max(1, parseInt(ctx.query.page, 10) || 1); const PER = 40;
  const onlyFail = ctx.query.echecs === '1';
  const w = onlyFail ? 'WHERE ok = 0' : '';
  const total = db.value(`SELECT COUNT(*) FROM audit_log ${w}`);
  const rows = db.all(`SELECT * FROM audit_log ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, PER, (page - 1) * PER);
  const failed24 = db.value("SELECT COUNT(*) FROM audit_log WHERE ok = 0 AND action LIKE 'Connexion%' AND created_at > datetime('now','-1 day')");
  const body = html`
  <nav class="chips" aria-label="Filtre"><a class="chip ${onlyFail ? '' : 'is-active'}" href="/admin/journal">Toute l’activité</a><a class="chip chip--alert ${onlyFail ? 'is-active' : ''}" href="/admin/journal?echecs=1">Échecs et refus <span>${db.value('SELECT COUNT(*) FROM audit_log WHERE ok = 0')}</span></a></nav>
  ${failed24 >= 5 ? html`<div class="alert alert--error" role="alert"><span>${failed24} tentatives de connexion échouées ces dernières 24 h. Si ce n’est pas vous, changez vos mots de passe et activez la double authentification.</span></div>` : ''}
  <div class="panel"><div class="table-wrap"><table class="table table--cards"><thead><tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Détail</th><th>IP</th><th>Résultat</th></tr></thead>
    <tbody>${rows.length ? rows.map((r) => html`<tr><td data-label="Date" class="nowrap">${formatDateTime(r.created_at)}</td><td data-label="Utilisateur">${r.actor || '—'}</td><td data-label="Action">${auditLabel(r.action)}</td><td data-label="Détail"><small class="muted">${r.detail || (/^(POST|GET)/.test(r.action) ? r.action.replace(/^POST /, '') : '')}</small></td><td data-label="IP"><small>${r.ip}</small></td><td data-label="Résultat">${r.ok ? pill('OK', 'success') : pill('Refusé', 'danger')}</td></tr>`) : html`<tr><td colspan="6" class="muted">Aucune activité enregistrée.</td></tr>`}</tbody></table></div>
    ${pagination({ page, pages: Math.max(1, Math.ceil(total / PER)), path: '/admin/journal', query: { echecs: onlyFail ? '1' : '' } })}</div>
  <p class="muted">Le journal conserve les 12 derniers mois d’activité (connexions, modifications de commandes, de produits, de paramètres et de comptes).</p>`;
  ctx.html(adminLayout(ctx, { title: 'Journal de sécurité', active: 'journal', body }));
}
void config;
