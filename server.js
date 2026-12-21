import http from 'node:http';
import { config, resolveSessionSecret } from './src/config.js';
import { migrate, closeDb, db } from './src/db.js';
import { handler } from './src/app.js';
import { hashPassword, passwordProblem } from './src/lib/security.js';
import { startMaintenance } from './src/lib/maintenance.js';
import { startOutbox } from './src/lib/notify.js';

resolveSessionSecret();
migrate();

// Premier démarrage : crée le compte administrateur depuis ADMIN_EMAIL / ADMIN_PASSWORD s'il n'en existe aucun.
if (!db.value('SELECT COUNT(*) FROM admins')) {
  if (config.adminEmail && config.adminPassword) {
    const problem = passwordProblem(config.adminPassword);
    if (problem) console.error(`[admin] ADMIN_PASSWORD refusé : ${problem}`);
    else {
      db.run('INSERT INTO admins (email, name, password_hash, role) VALUES (?,?,?,?)', config.adminEmail, 'Administrateur', await hashPassword(config.adminPassword), 'admin');
      console.log(`[admin] compte administrateur créé : ${config.adminEmail}`);
    }
  } else {
    console.warn('[admin] aucun administrateur : définissez ADMIN_EMAIL et ADMIN_PASSWORD, ou lancez « npm run create-admin ».');
  }
}

if (config.seedDemo && !db.value("SELECT value FROM site_settings WHERE key = 'demo_seeded'")) {
  try { (await import('./scripts/seed.js')).seed(); } catch (e) { console.error('[seed] ignoré :', e.message); }
}

const server = http.createServer((req, res) => { handler(req, res); });
server.requestTimeout = 60_000;
server.headersTimeout = 20_000;
server.keepAliveTimeout = 5_000;
server.maxHeadersCount = 60;
server.maxRequestsPerSocket = 1000;

if (config.isProd) {
  if (!config.secureCookies) console.warn('[sécurité] APP_URL n’est pas en https:// : les cookies ne seront pas « Secure ». Utilisez HTTPS en production.');
  if (config.secureCookies && !config.trustProxy) console.warn('[sécurité] Derrière un reverse-proxy (Railway, Render…), définissez TRUST_PROXY=true sinon toutes les limitations de débit se partagent la même IP.');
  if (config.adminPassword && /^(admin|password|motdepasse|change)/i.test(config.adminPassword)) console.warn('[sécurité] ADMIN_PASSWORD est trop prévisible : changez-le dans Mon compte dès la première connexion.');
}

startOutbox();
startMaintenance();

server.listen(config.port, () => console.log(`SunuMarket — ${config.appUrl} (port ${config.port})`));

const stop = () => { server.close(() => { closeDb(); process.exit(0); }); setTimeout(() => process.exit(0), 5000).unref(); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
// Erreur imprévue : on journalise puis on s’arrête proprement ; l’hébergeur (ou systemd/pm2) relance le service.
process.on('uncaughtException', (e) => { console.error('[uncaughtException]', e); stop(); process.exitCode = 1; });
