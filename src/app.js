import crypto from 'node:crypto';
import { config } from './config.js';
import { createContext, parseBody, safeResolve, HttpError } from './lib/http.js';
import { runChain } from './lib/router.js';
import { db } from './db.js';
import { applySecurityHeaders, assertSameOrigin, loadSession, globalLimit } from './lib/security.js';
import { recordView } from './lib/stats.js';
import { publicFilePath } from './lib/uploads.js';
import { MSG } from './lib/constants.js';
import { errorPage } from './views/layout.js';
import { router } from './routes/index.js';

const STATIC_PREFIXES = ['/css/', '/js/', '/img/', '/fonts/'];
/** Pages contenant des données personnelles : jamais mises en cache, jamais de Referer sortant. */
const SENSITIVE = ['/commande', '/suivi', '/panier', '/admin'];
const STATIC_FILES = new Set(['/favicon.ico', '/manifest.webmanifest', '/robots.txt-static']);

async function serveStatic(ctx) {
  if (ctx.method !== 'GET' && ctx.method !== 'HEAD') return false;
  const p = ctx.path;
  if (p.startsWith('/uploads/')) {
    const abs = publicFilePath(p.slice('/uploads/'.length));
    if (!abs) throw new HttpError(404);
    // Fichiers téléversés : noms aléatoires, donc cache long ; jamais interprétés (nosniff + CSP).
    await ctx.file(abs, { cache: 'public, max-age=604800, immutable', headers: { 'Content-Security-Policy': "default-src 'none'; sandbox" } });
    return true;
  }
  if (STATIC_FILES.has(p) || STATIC_PREFIXES.some((x) => p.startsWith(x))) {
    const abs = safeResolve(config.publicDir, p);
    if (!abs) throw new HttpError(404);
    const versioned = ctx.query.v !== undefined;
    await ctx.file(abs, { cache: !config.isProd ? 'no-cache' : versioned ? 'public, max-age=604800' : p.startsWith('/img/') ? 'public, max-age=86400, stale-while-revalidate=604800' : 'public, max-age=3600' });
    return true;
  }
  return false;
}

function wantsJson(ctx) {
  return ctx.headers['x-requested-with'] === 'fetch' || String(ctx.headers.accept || '').startsWith('application/json');
}

function handleError(ctx, err) {
  if (ctx.sent || ctx.res.headersSent) { ctx.res.destroy?.(); return; }
  const status = err instanceof HttpError ? err.status : 500;
  const ref = crypto.randomBytes(3).toString('hex').toUpperCase();
  if (!(err instanceof HttpError)) console.error(`[erreur ${ref}] ${ctx.method} ${ctx.path}`, err);
  const message = err instanceof HttpError ? err.message : `${MSG.error} (référence ${ref})`;
  if (wantsJson(ctx)) return ctx.json({ ok: false, error: message }, status);
  ctx.setHeader('Cache-Control', 'no-store');
  const titles = { 400: 'Requête invalide', 403: 'Accès refusé', 404: 'Page introuvable', 405: 'Méthode non autorisée', 413: 'Fichier trop volumineux', 415: 'Type non pris en charge', 429: 'Trop de requêtes' };
  const body = errorPage(ctx, { status, title: titles[status] || 'Erreur', message: status === 404 ? undefined : message });
  ctx.html(body, status);
}

export async function handler(req, res) {
  applySecurityHeaders(res);
  let ctx;
  try {
    ctx = createContext(req, res);
    if (await serveStatic(ctx)) return;
    if (SENSITIVE.some((x) => ctx.path === x || ctx.path.startsWith(x + '/'))) {
      ctx.setHeader('Cache-Control', 'no-store').setHeader('Referrer-Policy', 'same-origin').setHeader('X-Robots-Tag', 'noindex, nofollow');
    }
    if (ctx.path === '/sante') {
      try { db.value('SELECT 1'); return ctx.json({ ok: true, uptime: Math.round(process.uptime()) }); } catch { return ctx.json({ ok: false }, 503); }
    }
    globalLimit(ctx);
    loadSession(ctx);
    assertSameOrigin(ctx);
    const { handlers, params, allowed } = router.match(ctx.method, ctx.path);
    if (!handlers) {
      if (allowed?.length) { ctx.setHeader('Allow', allowed.join(', ')); throw new HttpError(405, 'Méthode non autorisée'); }
      throw new HttpError(404);
    }
    ctx.params = params;
    if (ctx.method !== 'GET' && ctx.method !== 'HEAD') {
      // Le corps est lu avec une limite adaptée : 20 Mo pour les envois de fichiers, 256 Ko sinon.
      const isUpload = /^multipart\//i.test(String(req.headers['content-type'] || ''));
      await parseBody(ctx, isUpload ? config.maxBodyBytes : 256 * 1024);
    }
    await runChain(handlers, ctx);
    if (!ctx.sent) throw new HttpError(404);
    if (ctx.method === 'GET' && res.statusCode === 200 && !ctx.path.startsWith('/admin')) recordView(ctx);
  } catch (err) {
    if (!ctx) { res.writeHead(400); res.end(); return; }
    handleError(ctx, err);
  }
}
