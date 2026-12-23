import { html } from '../../lib/html.js';
import { db } from '../../db.js';
import { config } from '../../config.js';
import { HttpError } from '../../lib/http.js';
import { audit } from '../../lib/security.js';
import { adminLayout, csrf, ico } from '../../views/admin.js';
import { saveImage, deleteImage } from '../../lib/media.js';
import { UploadError } from '../../lib/uploads.js';

/** Clé de comparaison : sans accents, minuscules, tout ce qui n'est pas lettre/chiffre devient « _ ». */
const key = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const cell = (v) => { const s = String(v ?? ''); return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const sansPhoto = () => db.all("SELECT p.id, p.name, p.sku, p.slug, p.image, c.name AS cat FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.kind = 'product' AND p.image = '' ORDER BY c.sort_order, c.name, p.name");

/** Trouve le produit d'après le nom du fichier : référence, nom ou adresse exacts ; sinon début de nom unique. */
export function matchProduct(filename) {
  const base = key(String(filename).replace(/\.[a-z0-9]+$/i, '').replace(/\s*\(\d+\)\s*$/, ''));
  if (!base) return { status: 'none' };
  const all = db.all("SELECT id, name, sku, slug, image FROM products WHERE kind = 'product'");
  const exact = all.filter((p) => key(p.sku) === base || key(p.name) === base || key(p.slug) === base);
  if (exact.length === 1) return { status: 'ok', product: exact[0] };
  if (exact.length > 1) return { status: 'ambiguous', n: exact.length };
  if (base.length >= 5) {
    const pre = all.filter((p) => key(p.name).startsWith(base));
    if (pre.length === 1) return { status: 'ok', product: pre[0], approx: true };
    if (pre.length > 1) return { status: 'ambiguous', n: pre.length };
  }
  return { status: 'none' };
}

export function photosPage(ctx) {
  const total = db.value("SELECT COUNT(*) FROM products WHERE kind = 'product'");
  const missing = sansPhoto();
  const body = html`
  <section class="stats" aria-label="Photos des produits">
    <article class="stat"><p class="stat__label">Produits</p><p class="stat__value">${total}</p><p class="stat__sub">au catalogue</p></article>
    <article class="stat ${missing.length ? 'stat--alert' : ''}"><p class="stat__label">Sans photo</p><p class="stat__value">${missing.length}</p><p class="stat__sub">${missing.length ? 'affichés avec l’emoji du rayon' : 'tout est illustré'}</p></article>
  </section>
  <div class="panel adm-form"><h2>Envoyer des photos en lot</h2>
    <ol class="steps-help">
      <li>Photographiez chaque produit de face (fond clair, sans flash). Nommez chaque fichier avec la <strong>référence</strong> ou le <strong>nom exact</strong> du produit, par exemple <code>RIZ-001.jpg</code> ou <code>Riz brisé parfumé.jpg</code>. Les accents, majuscules et espaces ne comptent pas.</li>
      <li>Besoin des noms à utiliser ? <a href="/admin/photos-lot/liste.csv">Téléchargez la liste des produits sans photo</a> (une colonne « nom du fichier » est déjà remplie).</li>
      <li>Choisissez jusqu’à 200 photos d’un coup. Elles sont réduites sur votre appareil avant l’envoi (1 à 4 Mo deviennent environ 150 Ko), puis rattachées automatiquement.</li></ol>
    <form id="lot-form" data-csrf="${ctx.session?.csrf || ''}" data-max="200">
      <div class="field"><label class="field__label" for="lot-files">Photos (JPG, PNG ou WEBP)</label><input class="input" id="lot-files" data-bulk type="file" accept=".jpg,.jpeg,.png,.webp,image/*" multiple></div>
      <label class="check"><input type="checkbox" id="lot-replace"><span>Remplacer la photo d’un produit qui en a déjà une</span></label>
      <p><button class="btn btn--primary" type="submit" id="lot-go">${ico('fa-upload')} Envoyer les photos</button></p>
    </form>
    <div id="lot-out" aria-live="polite" hidden>
      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="progress__bar" id="lot-bar"></span></div>
      <p id="lot-sum" class="muted"></p><ul class="list" id="lot-list"></ul></div>
  </div>
  <script src="/js/photos-lot.js?v=${config.assetVersion}" defer></script>`;
  ctx.html(adminLayout(ctx, { title: 'Photos en lot', active: 'photos', body }));
}

export function photosList(ctx) {
  const rows = sansPhoto();
  const out = [['Nom du fichier à utiliser', 'Produit', 'Référence', 'Rayon'], ...rows.map((p) => [`${p.sku || p.slug}.jpg`, p.name, p.sku, p.cat || ''])];
  audit(ctx, 'Export CSV', 'produits-sans-photo.csv');
  ctx.send(200, '\ufeff' + out.map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n', 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="produits-sans-photo.csv"', 'Cache-Control': 'no-store' });
}

/** Reçoit UNE photo (le navigateur envoie les fichiers un par un) et la rattache au produit qui correspond. */
export async function photosUpload(ctx) {
  const file = ctx.files?.find((f) => f.field === 'file' && f.data?.length);
  if (!file) throw new HttpError(400, 'Aucun fichier reçu.');
  const name = String(ctx.body.name || file.filename || '').slice(0, 200);
  const m = matchProduct(name);
  if (m.status === 'none') return ctx.json({ status: 'none', msg: 'Aucun produit ne porte ce nom ou cette référence.' });
  if (m.status === 'ambiguous') return ctx.json({ status: 'ambiguous', msg: `${m.n} produits correspondent : utilisez la référence exacte.` });
  const p = m.product;
  if (p.image && !ctx.body.replace) return ctx.json({ status: 'skipped', product: p.name, msg: 'Ce produit a déjà une photo.' });
  try {
    const saved = await saveImage(file, { sub: 'products' });
    db.run("UPDATE products SET image = ?, updated_at = datetime('now') WHERE id = ?", saved.url, p.id);
    if (p.image) deleteImage(p.image);
    audit(ctx, 'Photo en lot', p.name);
    ctx.json({ status: 'ok', product: p.name, approx: !!m.approx });
  } catch (e) {
    if (e instanceof UploadError) return ctx.json({ status: 'error', product: p.name, msg: e.message });
    throw e;
  }
}
