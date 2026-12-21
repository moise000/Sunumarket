/** Démarre l'application complète sur un port libre avec une base SQLite temporaire. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

export async function boot({ seed = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marche-test-'));
  Object.assign(process.env, {
    DATABASE_URL: path.join(dir, 'test.db'), UPLOAD_DIR: path.join(dir, 'uploads'), PRIVATE_DIR: path.join(dir, 'private'),
    SESSION_SECRET: 'test-secret-test-secret-test-secret-123456', APP_URL: 'http://localhost', NODE_ENV: 'test', SEED_DEMO: 'false',
  });
  const { migrate, db, closeDb } = await import('../src/db.js');
  migrate({ quiet: true });
  const sec = await import('../src/lib/security.js');
  if (seed) (await import('../scripts/seed.js')).seed();
  const admin = { email: 'admin@test.org', password: 'Motdepasse123' };
  db.run('INSERT INTO admins (email,name,password_hash,role) VALUES (?,?,?,?)', admin.email, 'Admin Test', await sec.hashPassword(admin.password), 'admin');
  db.run('INSERT INTO admins (email,name,password_hash,role) VALUES (?,?,?,?)', 'editor@test.org', 'Éditeur', await sec.hashPassword('Editeur12345'), 'editor');
  const { handler } = await import('../src/app.js');
  const server = http.createServer((req, res) => { handler(req, res); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, db, sec, admin, dir, close: async () => { await new Promise((r) => server.close(r)); closeDb(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

/** Client HTTP minimal avec cookies. */
export function client(base) {
  const jar = new Map();
  const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  async function req(method, url, { body, headers = {}, form } = {}) {
    const init = { method, redirect: 'manual', headers: { ...headers, cookie: cookieHeader() } };
    if (form) { init.body = form; } else if (body) { init.body = new URLSearchParams(body); init.headers['content-type'] = 'application/x-www-form-urlencoded'; }
    const res = await fetch(base + url, init);
    for (const c of res.headers.getSetCookie?.() || []) { const [kv] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i); const v = kv.slice(i + 1); if (/Max-Age=0|expires=Thu, 01 Jan 1970/i.test(c)) jar.delete(k); else jar.set(k, v); }
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, location: res.headers.get('location') };
  }
  return { get: (u, o) => req('GET', u, o), post: (u, o) => req('POST', u, o), req, jar };
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const grab = (html, re) => html.match(re)?.[1];
export const formToken = (html) => grab(html, /name="_t" value="([^"]+)"/);
export const csrfOf = (html) => grab(html, /name="_csrf" value="([^"]+)"/);
export async function login(c, admin) {
  const page = await c.get('/admin/connexion');
  await sleep(2100);
  return c.post('/admin/connexion', { body: { _t: formToken(page.text), email: admin.email, password: admin.password } });
}
