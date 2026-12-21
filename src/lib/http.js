import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { config } from '../config.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message || String(status));
    this.status = status;
  }
}

// ───────────── Cookies ─────────────
export function parseCookies(header) {
  const out = Object.create(null);
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const name = part.slice(0, i).trim();
    let value = part.slice(i + 1).trim();
    try { value = decodeURIComponent(value); } catch { /* valeur brute */ }
    out[name] = value;
  }
  return out;
}

export function serializeCookie(name, value, o = {}) {
  let s = `${name}=${encodeURIComponent(value)}; Path=${o.path ?? '/'}`;
  if (o.maxAge != null) s += `; Max-Age=${Math.floor(o.maxAge)}`;
  if (o.httpOnly !== false) s += '; HttpOnly';
  if (o.secure ?? config.secureCookies) s += '; Secure';
  s += `; SameSite=${o.sameSite ?? 'Lax'}`;
  return s;
}

// ───────────── Corps de requête ─────────────
async function readBody(req, limit) {
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > limit) throw new HttpError(413, 'Requête trop volumineuse');
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) throw new HttpError(413, 'Requête trop volumineuse');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function addField(fields, name, value) {
  if (name in fields) {
    if (!Array.isArray(fields[name])) fields[name] = [fields[name]];
    fields[name].push(value);
  } else {
    fields[name] = value;
  }
}

function parseMultipart(buf, boundary) {
  const delim = Buffer.from('--' + boundary);
  const fields = Object.create(null);
  const files = [];
  let pos = buf.indexOf(delim);
  if (pos < 0) throw new HttpError(400, 'Formulaire invalide');
  let parts = 0;
  for (;;) {
    pos += delim.length;
    if (buf[pos] === 0x2d && buf[pos + 1] === 0x2d) break; // fin
    if (buf[pos] !== 0x0d || buf[pos + 1] !== 0x0a) throw new HttpError(400, 'Formulaire invalide');
    pos += 2;
    const headerEnd = buf.indexOf('\r\n\r\n', pos);
    if (headerEnd < 0 || headerEnd - pos > 8192) throw new HttpError(400, 'Formulaire invalide');
    const headers = buf.toString('utf8', pos, headerEnd);
    const next = buf.indexOf('\r\n--' + boundary, headerEnd + 4);
    if (next < 0) throw new HttpError(400, 'Formulaire invalide');
    if (++parts > 300) throw new HttpError(413, 'Trop de champs');
    const data = buf.subarray(headerEnd + 4, next);
    const disp = headers.match(/^content-disposition:[^\r\n]*/im)?.[0] || '';
    const name = disp.match(/\bname="([^"]*)"/i)?.[1];
    if (name !== undefined) {
      const filenameMatch = disp.match(/\bfilename="([^"]*)"/i);
      if (filenameMatch) {
        if (filenameMatch[1] !== '' || data.length > 0) {
          files.push({
            field: name,
            filename: filenameMatch[1],
            mime: headers.match(/^content-type:\s*([^\r\n;]+)/im)?.[1]?.trim().toLowerCase() || '',
            data,
          });
        }
      } else {
        addField(fields, name, data.toString('utf8'));
      }
    }
    pos = next + 2;
  }
  return { fields, files };
}

/** Analyse le corps (urlencoded, JSON ou multipart). Renseigne ctx.body et ctx.files. */
export async function parseBody(ctx, limit = config.maxBodyBytes) {
  if (ctx.body) return;
  ctx.body = Object.create(null);
  ctx.files = [];
  if (ctx.method === 'GET' || ctx.method === 'HEAD') return;
  const type = String(ctx.req.headers['content-type'] || '');
  const buf = await readBody(ctx.req, limit);
  if (!buf.length) return;
  if (/^application\/x-www-form-urlencoded/i.test(type)) {
    for (const [k, v] of new URLSearchParams(buf.toString('utf8'))) addField(ctx.body, k, v);
  } else if (/^application\/json/i.test(type)) {
    try {
      const parsed = JSON.parse(buf.toString('utf8'));
      if (parsed && typeof parsed === 'object') Object.assign(ctx.body, parsed);
    } catch { throw new HttpError(400, 'JSON invalide'); }
  } else if (/^multipart\/form-data/i.test(type)) {
    const boundary = type.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
    if (!boundary) throw new HttpError(400, 'Formulaire invalide');
    const { fields, files } = parseMultipart(buf, boundary[1] || boundary[2]);
    ctx.body = fields;
    ctx.files = files;
  } else {
    throw new HttpError(415, 'Type de contenu non pris en charge');
  }
}

// ───────────── Types MIME & fichiers statiques ─────────────
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv; charset=utf-8', '.ics': 'text/calendar; charset=utf-8',
};
export const mimeFor = (file) => MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
const COMPRESSIBLE = /^(text\/|application\/(json|xml|manifest\+json)|image\/svg\+xml)/;

/** Résout un chemin relatif dans root sans jamais sortir du dossier (anti path-traversal). */
export function safeResolve(root, relative) {
  let rel;
  try { rel = decodeURIComponent(relative); } catch { return null; }
  if (rel.includes('\0') || rel.includes('\\')) return null;
  const segments = rel.split('/').filter(Boolean);
  if (segments.some((s) => s === '..' || s.startsWith('.'))) return null;
  const resolved = path.resolve(root, ...segments);
  return resolved.startsWith(path.resolve(root) + path.sep) ? resolved : null;
}

const gzipCache = new Map();

// ───────────── Contexte de requête / réponse ─────────────
export function clientIp(req) {
  if (config.trustProxy) {
    const parts = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length) return parts[Math.max(0, parts.length - config.trustProxyHops)];
  }
  return req.socket.remoteAddress || '0.0.0.0';
}

const ZCACHE = new Map(); let zbytes = 0;
export function createContext(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const ctx = {
    req, res, url,
    method: req.method,
    path: url.pathname,
    query: Object.fromEntries(url.searchParams),
    params: {},
    headers: req.headers,
    ip: clientIp(req),
    cookies: parseCookies(req.headers.cookie),
    state: {},
    body: null,
    files: [],
    sent: false,
    _cookies: [],
    _headers: {},
    admin: null,
    session: null,

    setHeader(name, value) { this._headers[name] = value; return this; },
    setCookie(name, value, opts) { this._cookies.push(serializeCookie(name, value, opts)); },
    clearCookie(name) { this._cookies.push(serializeCookie(name, '', { maxAge: 0 })); },

    send(status, body, type = 'text/html; charset=utf-8', extra = {}) {
      if (this.sent) return;
      this.sent = true;
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''), 'utf8');
      const headers = { 'Content-Type': type, ...this._headers, ...extra };
      if (!headers['Cache-Control'] && /^text\/html/.test(type)) headers['Cache-Control'] = 'private, no-cache'; // jamais mis en cache par un proxy/CDN
      if (this._cookies.length) headers['Set-Cookie'] = this._cookies;
      let out = buf;
      if (COMPRESSIBLE.test(type) && buf.length > 1024 && this.method !== 'HEAD') {
        const accept = String(this.headers['accept-encoding'] || '');
        headers.Vary = 'Accept-Encoding';
        const enc = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : '';
        if (enc) {
          // Les pages publiques sont identiques d'un visiteur à l'autre : on garde le résultat compressé (cache LRU).
          const key = enc + crypto.createHash('md5').update(buf).digest('base64');
          out = ZCACHE.get(key);
          if (out) { ZCACHE.delete(key); ZCACHE.set(key, out); } else {
            out = enc === 'br' ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }) : zlib.gzipSync(buf, { level: 6 });
            ZCACHE.set(key, out); zbytes += out.length;
            while (ZCACHE.size > 300 || zbytes > 32 * 1024 * 1024) { const [k, v] = ZCACHE.entries().next().value; ZCACHE.delete(k); zbytes -= v.length; }
          }
          headers['Content-Encoding'] = enc;
        }
      }
      headers['Content-Length'] = out.length;
      this.res.writeHead(status, headers);
      this.res.end(this.method === 'HEAD' ? undefined : out);
    },
    html(body, status = 200) { this.send(status, String(body)); },
    json(data, status = 200) { this.send(status, JSON.stringify(data), 'application/json; charset=utf-8', { 'Cache-Control': 'no-store' }); },
    text(body, status = 200, type = 'text/plain; charset=utf-8') { this.send(status, body, type); },
    redirect(location, status = 303) {
      if (this.sent) return;
      this.sent = true;
      const headers = { Location: location, ...this._headers };
      if (this._cookies.length) headers['Set-Cookie'] = this._cookies;
      this.res.writeHead(status, headers);
      this.res.end();
    },

    /** Sert un fichier du disque (ETag, cache, compression des assets texte). */
    async file(absPath, opts = {}) {
      let stat;
      try { stat = await fs.promises.stat(absPath); } catch { throw new HttpError(404, 'Introuvable'); }
      if (!stat.isFile()) throw new HttpError(404, 'Introuvable');
      const type = opts.type || mimeFor(absPath);
      const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
      const headers = { 'Content-Type': type, ETag: etag, 'Last-Modified': stat.mtime.toUTCString(), ...this._headers };
      headers['Cache-Control'] = opts.cache || 'public, max-age=3600';
      if (opts.download) {
        const safeName = String(opts.download).replace(/[^\w.\- ()àâäéèêëîïôöùûüçÀÉÈ]/g, '_');
        headers['Content-Disposition'] = `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(opts.download)}`;
      }
      Object.assign(headers, opts.headers);
      if (this._cookies.length) headers['Set-Cookie'] = this._cookies;
      if (this.headers['if-none-match'] === etag) {
        this.sent = true;
        this.res.writeHead(304, headers);
        return this.res.end();
      }
      this.sent = true;
      const accept = String(this.headers['accept-encoding'] || '');
      const enc = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : '';
      if (COMPRESSIBLE.test(type) && stat.size > 1024 && enc && stat.size < 2 * 1024 * 1024) {
        const key = `${enc}:${absPath}:${etag}`;
        let packed = gzipCache.get(key);
        if (!packed) {
          const src = await fs.promises.readFile(absPath);
          packed = enc === 'br' ? zlib.brotliCompressSync(src, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }) : zlib.gzipSync(src, { level: 9 });
          if (gzipCache.size > 200) gzipCache.clear();
          gzipCache.set(key, packed);
        }
        Object.assign(headers, { 'Content-Encoding': enc, Vary: 'Accept-Encoding', 'Content-Length': packed.length });
        this.res.writeHead(200, headers);
        return this.res.end(this.method === 'HEAD' ? undefined : packed);
      }
      headers['Content-Length'] = stat.size;
      this.res.writeHead(200, headers);
      if (this.method === 'HEAD') return this.res.end();
      fs.createReadStream(absPath).on('error', () => this.res.destroy()).pipe(this.res);
    },
  };
  return ctx;
}
