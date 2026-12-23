import { crud } from './crud.js';
import { RESOURCES } from './resources.js';
import { requireAdmin, requireRole, loginForm, loginSubmit, logout, accountPage, accountSave, usersPage, usersCreate, usersToggle, twoFactorLoginSubmit } from './auth.js';
import * as SEC from './security.js';
import * as SYS from './system.js';
import * as PH from './photos.js';
import { dashboard, statsPage } from './dashboard.js';
import * as O from './orders.js';
import { settingsPage, settingsSave, purgeDemo } from './settings.js';
import { HttpError } from '../../lib/http.js';
import { html, formatDateTime } from '../../lib/html.js';
import { db } from '../../db.js';
import { adminLayout } from '../../views/admin.js';

const wrap = (fn) => async (ctx) => { await fn(ctx); if (!ctx.sent) throw new HttpError(404); };

function notificationsPage(ctx) {
  const rows = db.all('SELECT * FROM notifications ORDER BY id DESC LIMIT 60');
  db.run('UPDATE notifications SET is_read = 1 WHERE is_read = 0');
  const body = html`<div class="panel">${rows.length ? html`<ul class="list">${rows.map((n) => html`<li><a href="${n.link || '#'}"><strong>${n.title}</strong><br><small class="muted">${n.body}</small></a><small class="muted">${formatDateTime(n.created_at)}</small></li>`)}</ul>` : html`<p class="muted">Aucune notification.</p>`}</div>`;
  ctx.html(adminLayout(ctx, { title: 'Notifications', active: '', body }));
}

export function registerAdmin(router) {
  const g = requireAdmin;
  const adminOnly = [requireAdmin, requireRole('admin')];
  // Authentification (publique)
  router.get('/admin/connexion', loginForm);
  router.post('/admin/connexion', loginSubmit);
  router.post('/admin/connexion/2fa', twoFactorLoginSubmit);
  router.post('/admin/deconnexion', g, wrap(logout));
  router.get('/admin', g, wrap(dashboard));
  router.get('/admin/statistiques', g, wrap(statsPage));
  router.get('/admin/compte', g, wrap(accountPage));
  router.post('/admin/compte', g, wrap(accountSave));
  router.get('/admin/compte/2fa', g, wrap((ctx) => SEC.twoFactorPage(ctx)));
  router.post('/admin/compte/2fa/demarrer', g, wrap(SEC.twoFactorStart));
  router.post('/admin/compte/2fa/activer', g, wrap(SEC.twoFactorEnable));
  router.post('/admin/compte/2fa/desactiver', g, wrap(SEC.twoFactorDisable));

  for (const R of RESOURCES) crud(R).register(router, g);

  // Ventes
  router.get('/admin/commandes', g, wrap(O.ordersList));
  router.get('/admin/commandes/:id', g, wrap(O.orderDetail));
  router.get('/admin/commandes/:id/bon', g, wrap(O.orderSlip));
  router.post('/admin/commandes/:id/statut', g, wrap(O.orderStatus));
  router.post('/admin/commandes/:id/livreur', g, wrap(O.orderDriver));
  router.post('/admin/commandes/:id/paiement', g, wrap(O.orderPayment));
  router.post('/admin/commandes/:id/message/:mid', g, wrap(O.orderMessageDone));
  router.get('/admin/clients', g, wrap(O.customersList));
  router.get('/admin/stock', g, wrap(O.stockPage));
  router.post('/admin/stock', g, wrap(O.stockSave));
  router.get('/admin/messages', g, wrap(O.messagesList));
  router.post('/admin/messages/:id/traite', g, wrap(O.messageDone));
  router.post('/admin/messages/:id/supprimer', g, wrap(O.messageDelete));
  router.get('/admin/notifications', g, wrap(notificationsPage));
  router.get('/admin/etat', g, wrap((ctx) => {
    const since = Math.max(0, Number(ctx.query.since) || 0);
    const last = db.value('SELECT COALESCE(MAX(id), 0) FROM notifications');
    const items = since ? db.all('SELECT id, type, title, body, link FROM notifications WHERE id > ? ORDER BY id LIMIT 10', since) : [];
    ctx.json({ last, unread: db.value('SELECT COUNT(*) FROM notifications WHERE is_read = 0'), items });
  }));

  // Réservé aux administrateurs
  router.get('/admin/parametres', ...adminOnly, wrap(settingsPage));
  router.post('/admin/parametres', ...adminOnly, wrap(settingsSave));
  router.post('/admin/parametres/purger-demo', ...adminOnly, wrap(purgeDemo));
  router.get('/admin/utilisateurs', ...adminOnly, wrap((ctx) => usersPage(ctx)));
  router.post('/admin/utilisateurs', ...adminOnly, wrap(usersCreate));
  router.post('/admin/utilisateurs/:id/etat', ...adminOnly, wrap(usersToggle));
  router.post('/admin/utilisateurs/:id/2fa-reset', ...adminOnly, wrap(SEC.twoFactorReset));
  router.get('/admin/journal', ...adminOnly, wrap(SEC.journalPage));
  router.get('/admin/systeme', ...adminOnly, wrap(SYS.systemPage));
  router.post('/admin/systeme/sauvegarde', ...adminOnly, wrap(SYS.backupNow));
  router.get('/admin/systeme/sauvegardes/:name/base', ...adminOnly, wrap(SYS.backupDownload));
  router.get('/admin/export/commandes.csv', ...adminOnly, wrap(SYS.exportOrders));
  router.get('/admin/export/clients.csv', ...adminOnly, wrap(SYS.exportCustomers));
  router.get('/admin/import-produits', ...adminOnly, wrap((ctx) => SYS.importPage(ctx)));
  router.get('/admin/import-produits/modele.csv', ...adminOnly, wrap(SYS.importTemplate));
  router.post('/admin/import-produits', ...adminOnly, wrap(SYS.importSubmit));
  router.get('/admin/photos-lot', ...adminOnly, wrap((ctx) => PH.photosPage(ctx)));
  router.get('/admin/photos-lot/liste.csv', ...adminOnly, wrap(PH.photosList));
  router.post('/admin/photos-lot/envoyer', ...adminOnly, wrap(PH.photosUpload));
}
