import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');

/** Charge un fichier .env minimal (KEY=value, # commentaires, guillemets optionnels). */
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    let value = m[2];
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
loadEnvFile(path.join(ROOT, '.env'));

const env = process.env;
const resolvePath = (p) => (path.isAbsolute(p) ? p : path.join(ROOT, p));

let dbFile = (env.DATABASE_URL || './data/marche.db').replace(/^file:/, '');
if (/^postgres(ql)?:/i.test(dbFile)) {
  throw new Error('DATABASE_URL : cette version utilise SQLite (chemin de fichier), pas PostgreSQL.');
}

const appUrl = (env.APP_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/+$/, '');
const isProd = env.NODE_ENV === 'production';

function cloudinaryConfig(e) {
  let cloud = e.CLOUDINARY_CLOUD_NAME || '', key = e.CLOUDINARY_API_KEY || '', secret = e.CLOUDINARY_API_SECRET || '';
  const m = String(e.CLOUDINARY_URL || '').match(/^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/);
  if (m) [, key, secret, cloud] = m;
  const folder = (e.CLOUDINARY_FOLDER || 'sunumarket').replace(/[^a-z0-9_\/-]/gi, '');
  return cloud && key && secret ? { cloud, key, secret, folder } : null;
}

export const config = {
  isProd,
  port: Number(env.PORT || 3000),
  appUrl,
  secureCookies: appUrl.startsWith('https://'),
  // À activer (TRUST_PROXY=true) derrière un reverse-proxy (Railway, Render, Nginx…) pour lire la vraie IP du visiteur.
  trustProxy: env.TRUST_PROXY === 'true',
  trustProxyHops: Math.max(1, Number(env.TRUST_PROXY_HOPS || 1)),
  dbFile: resolvePath(dbFile),
  uploadDir: resolvePath(env.UPLOAD_DIR || './uploads'),
  privateDir: resolvePath(env.PRIVATE_DIR || './data/private'),
  // Les sauvegardes vivent à côté de la base (donc sur le disque persistant de l'hébergeur).
  backupDir: env.BACKUP_DIR ? resolvePath(env.BACKUP_DIR) : path.join(path.dirname(resolvePath(dbFile)), 'backups'),
  publicDir: path.join(ROOT, 'public'),
  migrationsDir: path.join(ROOT, 'src', 'migrations'),
  sessionSecret: env.SESSION_SECRET || '',
  adminEmail: (env.ADMIN_EMAIL || '').trim().toLowerCase(),
  adminPassword: env.ADMIN_PASSWORD || '',
  seedDemo: (env.SEED_DEMO ?? 'true') !== 'false',
  assetVersion: env.ASSET_VERSION || '1',
  // Cloudinary : CLOUDINARY_URL=cloudinary://API_KEY:API_SECRET@CLOUD_NAME, ou les trois variables séparées.
  cloudinary: cloudinaryConfig(env),
  maxImageBytes: 8 * 1024 * 1024,
  maxDocBytes: 15 * 1024 * 1024,
  maxBodyBytes: 20 * 1024 * 1024,
  session: { idleMs: 2 * 60 * 60 * 1000, absoluteMs: 12 * 60 * 60 * 1000 },
};

/** Le secret de session est obligatoire en production ; en dev, un secret éphémère est généré. */
export function resolveSessionSecret() {
  if (config.sessionSecret && config.sessionSecret.length >= 32) return config.sessionSecret;
  if (config.isProd) {
    throw new Error('SESSION_SECRET (>= 32 caractères) est obligatoire en production.');
  }
  return null; // un secret de développement est généré par security.js
}
