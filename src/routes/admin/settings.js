import { html, raw, sanitizeHtml } from '../../lib/html.js';
import { db } from '../../db.js';
import { HttpError } from '../../lib/http.js';
import { SETTING_DEFS, getSettings, saveSettings } from '../../lib/settings.js';
import { isEmail, isHttpUrl, str } from '../../lib/validate.js';
import { UploadError } from '../../lib/uploads.js';
import { saveImage, deleteImage, storageLabel } from '../../lib/media.js';
import { setFlash } from '../../lib/security.js';
import { adminLayout, csrf, ico } from '../../views/admin.js';

function form(ctx, values = getSettings(), errors = {}) {
  const groups = [...new Set(SETTING_DEFS.map((d) => d.group))];
  const demoCount = db.value('SELECT (SELECT COUNT(*) FROM products WHERE is_demo=1) + (SELECT COUNT(*) FROM categories WHERE is_demo=1) + (SELECT COUNT(*) FROM delivery_zones WHERE is_demo=1) + (SELECT COUNT(*) FROM coupons WHERE is_demo=1) + (SELECT COUNT(*) FROM orders WHERE is_demo=1)');
  const body = html`
  <form class="adm-form" method="post" action="/admin/parametres" enctype="multipart/form-data" novalidate data-loading data-dirty-guard>${csrf(ctx)}
    ${Object.keys(errors).length ? html`<div class="alert alert--error" role="alert"><span>Veuillez corriger les champs signalés.</span></div>` : ''}
    ${groups.map((g) => html`<fieldset class="panel"><legend class="panel__legend">${g}</legend><div class="form-grid">${SETTING_DEFS.filter((d) => d.group === g).map((d) => {
      const v = values[d.key] ?? ''; const err = errors[d.key]; const id = `s-${d.key}`;
      const tail = err ? html`<p class="field__error" role="alert">${err}</p>` : '';
      if (d.type === 'bool') return html`<div class="field field--check field--wide"><label class="check"><input type="checkbox" id="${id}" name="${d.key}" value="1" ${v === '1' ? raw('checked') : ''}><span>${d.label}</span></label></div>`;
      if (d.type === 'image') return html`<div class="field field--wide"><label class="field__label" for="${id}">${d.label}</label>${v ? html`<div class="current-img"><img src="${v}" alt="${d.alt || 'Image actuelle'}"><label class="check"><input type="checkbox" name="remove_${d.key}" value="1"><span>Supprimer l’image</span></label></div>` : ''}<input class="input" type="file" id="${id}" name="${d.key}" accept=".jpg,.jpeg,.png,.webp"><p class="field__help">${d.help || 'Le logo remplace automatiquement le logo par défaut sur tout le site.'}</p>${tail}</div>`;
      if (d.type === 'textarea') return html`<div class="field field--wide ${err ? 'has-error' : ''}"><label class="field__label" for="${id}">${d.label}</label><textarea class="input" id="${id}" name="${d.key}" rows="4" maxlength="5000">${v}</textarea>${tail}</div>`;
      if (d.type === 'richtext') return html`<div class="field field--wide"><label class="field__label" for="${id}">${d.label}</label><div class="rte" data-rte><textarea class="input rte__source" id="${id}" name="${d.key}" rows="10">${v}</textarea></div>${tail}</div>`;
      return html`<div class="field ${err ? 'has-error' : ''}"><label class="field__label" for="${id}">${d.label}</label><input class="input" id="${id}" name="${d.key}" type="${d.type === 'email' ? 'email' : d.type === 'url' ? 'url' : 'text'}" value="${v}" maxlength="300">${tail}</div>`;
    })}</div></fieldset>`)}
    <div class="form-actions"><button class="btn btn--primary" type="submit"><span class="btn__label">${ico('fa-floppy-disk')} Enregistrer les paramètres</span><span class="btn__spinner" aria-hidden="true"></span></button></div>
  </form>
  <section class="panel"><h2>Stockage des images</h2><p>${storageLabel()}</p><p class="muted">${process.env.CLOUDINARY_URL || process.env.CLOUDINARY_CLOUD_NAME ? 'Les nouvelles images sont envoyées vers Cloudinary.' : 'Pour utiliser Cloudinary, renseignez CLOUDINARY_URL dans les variables d’environnement (voir README), puis redémarrez.'}</p></section>
  <section class="panel"><h2>Données de démonstration</h2>
    <p>${demoCount ? `${demoCount} élément(s) fictifs (produits, catégories, zones, codes promo, commandes) sont encore présents. Les éléments que vous modifiez sont automatiquement conservés.` : 'Aucun contenu de démonstration restant.'}</p>
    ${demoCount ? html`<form method="post" action="/admin/parametres/purger-demo" data-confirm="Supprimer tous les contenus de démonstration restants ? Cette action est définitive.">${csrf(ctx)}<button class="btn btn--ghost btn--danger" type="submit">${ico('fa-broom')} Supprimer les contenus de démonstration</button></form>` : ''}</section>`;
  ctx.html(adminLayout(ctx, { title: 'Paramètres du site', active: 'settings', body }), Object.keys(errors).length ? 422 : 200);
}

export const settingsPage = (ctx) => form(ctx);

export async function settingsSave(ctx) {
  const current = getSettings(); const values = {}; const errors = {}; const toDelete = [];
  for (const d of SETTING_DEFS) {
    if (d.type === 'image') {
      const up = ctx.files.find((f) => f.field === d.key && f.data?.length);
      values[d.key] = current[d.key];
      if (up) { try { const s = await saveImage(up, { sub: 'branding' }); values[d.key] = s.url; if (current[d.key]) toDelete.push(current[d.key]); } catch (e) { if (e instanceof UploadError) errors[d.key] = e.message; else throw e; } }
      else if (ctx.body[`remove_${d.key}`] && current[d.key]) { toDelete.push(current[d.key]); values[d.key] = ''; }
      continue;
    }
    if (d.type === 'bool') { values[d.key] = ctx.body[d.key] ? '1' : '0'; continue; }
    let v = str(ctx.body[d.key], { multiline: d.type === 'textarea' || d.type === 'richtext' });
    if (d.type === 'richtext') v = sanitizeHtml(v);
    if (d.type === 'email' && v && !isEmail(v)) errors[d.key] = 'Adresse e-mail invalide.';
    if (d.type === 'url' && v && !isHttpUrl(v)) errors[d.key] = 'Adresse web invalide (http:// ou https://).';
    if (d.key === 'whatsapp' && v && !/^\d{8,15}$/.test(v.replace(/[\s+.-]/g, ''))) errors[d.key] = 'Numéro invalide (chiffres, format international).';
    if (d.key === 'phone' && v && v.split(/[\n,;/]+/).some((x) => x.trim() && !/^(\+?221)?\d{9}$/.test(x.replace(/[\s.-]/g, '')))) errors[d.key] = 'Chaque numéro doit avoir 9 chiffres (ex. 77 123 45 67), un par ligne.';
    if (d.key === 'whatsapp') v = v.replace(/[\s+.-]/g, '');
    if (d.key === 'site_name' && !v) errors[d.key] = 'Champ obligatoire.';
    if (d.type === 'int' && v && !/^\d{1,9}$/.test(v)) errors[d.key] = 'Nombre entier attendu.';
    if (['wave_number', 'om_number'].includes(d.key) && v && !/^[\d\s+.-]{8,20}$/.test(v)) errors[d.key] = 'Numéro invalide.';
    values[d.key] = v;
  }
  if (Object.keys(errors).length) {
    for (const d of SETTING_DEFS.filter((x) => x.type === 'image')) if (values[d.key] && values[d.key] !== current[d.key]) deleteImage(values[d.key]);
    return form(ctx, { ...current, ...values }, errors);
  }
  saveSettings(values);
  toDelete.forEach((r) => deleteImage(r));
  setFlash(ctx, 'success', 'Paramètres enregistrés.');
  ctx.redirect('/admin/parametres');
}

export function purgeDemo(ctx) {
  db.tx(() => {
    db.run('DELETE FROM orders WHERE is_demo = 1');
    db.run("DELETE FROM pack_items WHERE pack_id IN (SELECT id FROM products WHERE is_demo = 1 AND kind = 'pack')");
    db.run("DELETE FROM products WHERE is_demo = 1 AND kind = 'pack'");
    db.run("DELETE FROM pack_items WHERE product_id IN (SELECT id FROM products WHERE is_demo = 1)");
    db.run('DELETE FROM products WHERE is_demo = 1');
    for (const t of ['categories', 'delivery_zones', 'coupons']) db.run(`DELETE FROM ${t} WHERE is_demo = 1`);
  });
  saveSettings({ show_demo_banner: '0' });
  setFlash(ctx, 'success', 'Contenus de démonstration supprimés.');
  ctx.redirect('/admin/parametres');
}
