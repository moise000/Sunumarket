import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config, resolveSessionSecret } from '../config.js';
import { db } from '../db.js';
import { HttpError } from './http.js';

const scrypt = promisify(crypto.scrypt);

// Secret de signature : celui de l'environnement, sinon un secret éphémère (développement uniquement).
const SECRET = resolveSessionSecret() || crypto.randomBytes(32).toString('hex');
if (!config.sessionSecret && !config.isProd) {
  console.warn('[sécurité] SESSION_SECRET absent : secret éphémère utilisé (les jetons seront invalidés au redémarrage).');
}

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const hmac = (data) => crypto.createHmac('sha256', SECRET).update(String(data)).digest('base64url');

export function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ───────────── Mots de passe (scrypt, sel unique, comparaison à temps constant) ─────────────
const SCRYPT = { N: 16384, r: 8, p: 1 };

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [alg, N, r, p, saltB64, hashB64] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(String(password), Buffer.from(saltB64, 'base64'), expected.length, { N: +N, r: +r, p: +p });
  return crypto.timingSafeEqual(actual, expected);
}

// Hash factice : permet de dépenser le même temps de calcul quand l'e-mail est inconnu (anti-énumération).
const DUMMY_HASH = await hashPassword('dummy-password-for-timing');
export const dummyVerify = (password) => verifyPassword(password, DUMMY_HASH);

const COMMON = ['password', 'motdepasse', 'azerty', 'qwerty', '123456', 'passw0rd']; // refusés où qu’ils apparaissent
const WEAK_EXACT = new Set(['admin', 'administrateur', 'sunumarket', 'senegal', 'dakar', 'welcome', 'bienvenue', 'changeme', 'letmein', 'abcdef', 'azertyuiop']); // refusés si c’est tout le mot de passe (hors chiffres/symboles)
export function passwordProblem(pw, email = '') {
  if (typeof pw !== 'string' || pw.length < 10) return 'Le mot de passe doit contenir au moins 10 caractères.';
  if (pw.length > 200) return 'Le mot de passe est trop long.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Le mot de passe doit contenir au moins une lettre et un chiffre.';
  const low = pw.toLowerCase();
  if (COMMON.some((w) => low.includes(w)) || WEAK_EXACT.has(low.replace(/[^a-z]/g, ''))) return 'Ce mot de passe est trop courant. Choisissez-en un moins prévisible.';
  if (/^(.)\1+$/.test(pw) || /(0123|1234|2345|3456|4567|5678|6789|abcd|bcde)/i.test(pw) && new Set(pw).size < 7) return 'Ce mot de passe est trop simple.';
  const local = String(email).split('@')[0].toLowerCase();
  if (local.length >= 4 && low.includes(local)) return 'Le mot de passe ne doit pas contenir votre adresse e-mail.';
  return null;
}

// ───────────── Limitation de débit (persistée en base) ─────────────
export function rateCount(bucket, windowMs) {
  return db.value('SELECT COUNT(*) FROM rate_events WHERE bucket = ? AND created_at > ?', bucket, Date.now() - windowMs);
}
export const rateHit = (bucket) => db.run('INSERT INTO rate_events (bucket, created_at) VALUES (?, ?)', bucket, Date.now());
export const rateReset = (bucket) => db.run('DELETE FROM rate_events WHERE bucket = ?', bucket);
export function rateCleanup(olderThanMs = 24 * 3600 * 1000) {
  db.run('DELETE FROM rate_events WHERE created_at < ?', Date.now() - olderThanMs);
}

/** Limite un formulaire public : au plus `max` envois par `windowMs` et par IP. Lève une 429 sinon. */
export function limitForm(ctx, name, max = 8, windowMs = 3600 * 1000) {
  const bucket = `form:${name}:${ctx.ip}`;
  if (rateCount(bucket, windowMs) >= max) {
    throw new HttpError(429, 'Trop de tentatives. Veuillez réessayer plus tard.');
  }
  rateHit(bucket);
}

/** Limiteur global en mémoire (par IP) : freine robots, moissonneurs et inondations de requêtes. */
const GLOBAL = new Map(); let lastSweep = Date.now();
// Plafonds larges : sur les réseaux mobiles, des centaines de clients partagent la même adresse IP (CGNAT).
const READ_MAX = Number(process.env.RATE_READ) || 1200;
const WRITE_MAX = Number(process.env.RATE_WRITE) || 240;
export function globalLimit(ctx) {
  const now = Date.now();
  if (now - lastSweep > 120_000) { for (const [k, v] of GLOBAL) if (v.reset < now) GLOBAL.delete(k); lastSweep = now; }
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(ctx.method);
  if (write && ctx.path.startsWith('/admin')) return; // l'admin a ses propres protections (connexion limitée, CSRF)
  const key = `${write ? 'w' : 'r'}:${ctx.ip}`;
  const max = write ? WRITE_MAX : READ_MAX;
  let e = GLOBAL.get(key);
  if (!e || e.reset < now) { e = { n: 0, reset: now + 60_000 }; GLOBAL.set(key, e); }
  if (++e.n > max) {
    ctx.setHeader('Retry-After', String(Math.ceil((e.reset - now) / 1000)));
    throw new HttpError(429, 'Trop de requêtes. Patientez une minute puis réessayez.');
  }
  if (GLOBAL.size > 50_000) GLOBAL.clear();
}

// ───────────── Accès à une commande (preuve de propriété par cookie signé) ─────────────
const ORDER_COOKIE = config.secureCookies ? '__Host-sm_o' : 'sm_o';
const orderSig = (code) => hmac('order:' + code).slice(0, 22);
export function grantOrderAccess(ctx, code) {
  const prev = String(ctx.cookies[ORDER_COOKIE] || '').split(',').filter((x) => x.includes('.')).slice(0, 7);
  ctx.setCookie(ORDER_COOKIE, [`${code}.${orderSig(code)}`, ...prev.filter((x) => !x.startsWith(code + '.'))].join(','), { maxAge: 7 * 86400 });
}
export function hasOrderAccess(ctx, code) {
  return String(ctx.cookies[ORDER_COOKIE] || '').split(',').some((x) => { const [c, sig] = x.split('.'); return c === code && safeEqual(sig, orderSig(code)); });
}

// ───────────── Journal d'audit ─────────────
export function audit(ctx, action, detail = '', { ok = true, admin = ctx.admin } = {}) {
  try {
    db.run('INSERT INTO audit_log (admin_id, actor, action, detail, ip, ok) VALUES (?,?,?,?,?,?)',
      admin?.id ?? null, String(admin?.email || detail.match(/^[^\s]+@[^\s]+/)?.[0] || '').slice(0, 120), action, String(detail).slice(0, 300), ctx.ip, ok ? 1 : 0);
  } catch (e) { console.error('[audit]', e.message); }
}

// ───────────── Double authentification (TOTP, RFC 6238 — SHA-1, 6 chiffres, 30 s) ─────────────
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const totpCode = (secret, now = Date.now()) => hotp(secret, Math.floor(now / 30000));
export const totpNewSecret = () => { let bits = ''; for (const b of crypto.randomBytes(20)) bits += b.toString(2).padStart(8, '0'); return bits.match(/.{5}/g).map((x) => B32[parseInt(x, 2)]).join(''); };
function b32decode(str) { let bits = ''; for (const c of String(str).toUpperCase().replace(/=+$/, '')) { const i = B32.indexOf(c); if (i < 0) return Buffer.alloc(0); bits += i.toString(2).padStart(5, '0'); } return Buffer.from((bits.match(/.{8}/g) || []).map((x) => parseInt(x, 2))); }
function hotp(secret, counter) {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', b32decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return String(((h[o] & 0x7f) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 1_000_000).padStart(6, '0');
}
/** Retourne le pas TOTP valide (±1 pas) ou 0. `lastStep` empêche la réutilisation d'un même code. */
export function totpVerify(secret, code, lastStep = 0, now = Date.now()) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c) || !secret) return 0;
  const step = Math.floor(now / 30000);
  for (const d of [0, -1, 1]) { const st = step + d; if (st > lastStep && safeEqual(hotp(secret, st), c)) return st; }
  return 0;
}
export const totpUri = (secret, email, issuer) => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
/** Jeton court (5 min) prouvant que le mot de passe est validé, en attente du code 2FA. */
export const pendingTwoFactor = (adminId) => { const exp = Date.now() + 5 * 60_000; return `${adminId}.${exp}.${hmac(`2fa:${adminId}:${exp}`)}`; };
export function readPendingTwoFactor(token) {
  const [id, exp, sig] = String(token || '').split('.');
  if (!id || !exp || !sig || Date.now() > Number(exp) || !safeEqual(sig, hmac(`2fa:${id}:${exp}`))) return 0;
  return Number(id) || 0;
}

// ───────────── Jetons des formulaires publics (anti-robot, sans état) ─────────────
export function publicFormToken() {
  const ts = Date.now().toString(36);
  return `${ts}.${hmac('form:' + ts)}`;
}
/** Valide : signature correcte, âge entre 2 secondes (un robot remplit instantanément) et 12 heures. */
export function checkPublicFormToken(token) {
  const [ts, sig] = String(token || '').split('.');
  if (!ts || !sig || !safeEqual(sig, hmac('form:' + ts))) return false;
  const age = Date.now() - parseInt(ts, 36);
  return age >= 2000 && age <= 12 * 3600 * 1000;
}

// ───────────── Sessions d'administration ─────────────
const SID_COOKIE = config.secureCookies ? '__Host-sm_sid' : 'sm_sid';

export function createSession(ctx, admin) {
  const token = randomToken(32);
  const now = Date.now();
  const expires = new Date(now + config.session.absoluteMs).toISOString();
  db.run(
    `INSERT INTO admin_sessions (id, admin_id, csrf_token, ip, user_agent, expires_at) VALUES (?,?,?,?,?,?)`,
    sha256(token), admin.id, randomToken(24), ctx.ip, String(ctx.headers['user-agent'] || '').slice(0, 250), expires,
  );
  ctx.setCookie(SID_COOKIE, token, { maxAge: config.session.absoluteMs / 1000, sameSite: 'Strict' });
}

/** Charge la session depuis le cookie ; renseigne ctx.admin et ctx.session si elle est valide. */
export function loadSession(ctx) {
  const token = ctx.cookies[SID_COOKIE];
  if (!token || token.length < 20) return;
  const row = db.get(
    `SELECT s.id, s.csrf_token, s.created_at, s.last_seen_at, s.expires_at,
            a.id AS admin_id, a.email, a.name, a.role, a.active
       FROM admin_sessions s JOIN admins a ON a.id = s.admin_id WHERE s.id = ?`,
    sha256(token),
  );
  if (!row) return;
  const now = Date.now();
  const lastSeen = Date.parse(row.last_seen_at.replace(' ', 'T') + 'Z');
  if (!row.active || now > Date.parse(row.expires_at) || now - lastSeen > config.session.idleMs) {
    db.run('DELETE FROM admin_sessions WHERE id = ?', row.id);
    return;
  }
  if (now - lastSeen > 60_000) db.run("UPDATE admin_sessions SET last_seen_at = datetime('now') WHERE id = ?", row.id);
  ctx.session = { id: row.id, csrf: row.csrf_token };
  ctx.admin = { id: row.admin_id, email: row.email, name: row.name, role: row.role };
}

export function destroySession(ctx) {
  if (ctx.session) db.run('DELETE FROM admin_sessions WHERE id = ?', ctx.session.id);
  ctx.clearCookie(SID_COOKIE);
  ctx.session = null;
  ctx.admin = null;
}

export function purgeExpiredSessions() {
  db.run("DELETE FROM admin_sessions WHERE expires_at < ? OR last_seen_at < datetime('now', ?)",
    new Date().toISOString(), `-${config.session.idleMs / 1000} seconds`);
}

export function requireCsrf(ctx) {
  const sent = ctx.body?._csrf || ctx.headers['x-csrf-token'];
  if (!ctx.session || !safeEqual(sent, ctx.session.csrf)) {
    throw new HttpError(403, 'Session expirée ou requête invalide. Rechargez la page et réessayez.');
  }
}

// ───────────── Statistiques anonymes ─────────────
export function visitorHash(ip, userAgent) {
  const day = new Date().toISOString().slice(0, 10);
  return crypto.createHmac('sha256', hmac('salt:' + day)).update(`${ip}|${userAgent || ''}`).digest('hex').slice(0, 20);
}

// ───────────── Messages flash (cookie signé, usage unique) ─────────────
export function setFlash(ctx, type, message) {
  const payload = Buffer.from(JSON.stringify({ t: type, m: message })).toString('base64url');
  ctx.setCookie('sm_flash', `${payload}.${hmac('flash:' + payload)}`, { maxAge: 120 });
}
export function takeFlash(ctx) {
  const v = ctx.cookies.sm_flash;
  if (!v) return null;
  ctx.clearCookie('sm_flash');
  const [payload, sig] = v.split('.');
  if (!payload || !safeEqual(sig, hmac('flash:' + payload))) return null;
  try { return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return null; }
}

// ───────────── Contrôle d'origine & en-têtes ─────────────
/** Refuse les requêtes modifiantes venant d'un autre site (défense CSRF en profondeur). */
export function assertSameOrigin(ctx) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(ctx.method)) return;
  const fetchSite = ctx.headers['sec-fetch-site'];
  if (fetchSite && !['same-origin', 'same-site', 'none'].includes(fetchSite)) {
    throw new HttpError(403, 'Requête inter-sites refusée.');
  }
  const origin = ctx.headers.origin;
  if (origin && origin !== 'null') {
    let host;
    try { host = new URL(origin).host; } catch { throw new HttpError(403, 'Origine invalide.'); }
    if (host !== ctx.headers.host && host !== new URL(config.appUrl).host) throw new HttpError(403, 'Origine non autorisée.');
  } else if (origin === 'null') {
    throw new HttpError(403, 'Origine non autorisée.');
  }
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: https://res.cloudinary.com",
  "frame-src 'none'",
  "connect-src 'self'",
  "media-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function applySecurityHeaders(res) {
  res.setHeader('Content-Security-Policy', config.secureCookies ? CSP + '; upgrade-insecure-requests' : CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Origin-Agent-Cluster', '?1');
  res.removeHeader('X-Powered-By');
  if (config.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}
