import { html, raw, slugify, sanitizeHtml, formatDate, formatDateTime, plainText, truncate } from '../../lib/html.js';
import { searchClause } from '../../lib/adminsearch.js';
import { db } from '../../db.js';
import { HttpError } from '../../lib/http.js';
import { validate } from '../../lib/validate.js';
import { UploadError } from '../../lib/uploads.js';
import { saveImage, deleteImage } from '../../lib/media.js';
import { setFlash } from '../../lib/security.js';
import { adminLayout, csrf, ico, pill, pagination } from '../../views/admin.js';

const PER_PAGE = 15;
const SPECIAL = ['image', 'file', 'multi', 'qtymulti'];

// ───────────── Rendu des champs ─────────────
function fieldHtml(R, f, values, errors, row) {
  const v = values[f.name] ?? f.default ?? '';
  const err = errors[f.name];
  const id = `f-${f.name}`;
  const req = f.required ? raw(' required') : '';
  const aria = raw(`${err ? ' aria-invalid="true"' : ''}${err || f.help ? ` aria-describedby="${err ? id + '-err ' : ''}${f.help ? id + '-help' : ''}"` : ''}`);
  const label = html`<label class="field__label" for="${id}">${f.label}${f.required ? html` <span class="req" aria-hidden="true">*</span><span class="sr-only"> (obligatoire)</span>` : ''}</label>`;
  const tail = html`${f.help ? html`<p class="field__help" id="${id}-help">${f.help}</p>` : ''}${err ? html`<p class="field__error" id="${id}-err" role="alert">${err}</p>` : ''}`;
  let control;
  switch (f.type) {
    case 'textarea': control = html`<textarea class="input" id="${id}" name="${f.name}" rows="${f.rows || 4}"${req}${f.max ? raw(` maxlength="${f.max}"`) : ''}${aria}>${v}</textarea>`; break;
    case 'richtext': control = html`<div class="rte" data-rte><textarea class="input rte__source" id="${id}" name="${f.name}" rows="10"${aria}>${v}</textarea></div>`; break;
    case 'select': {
      const opts = f.options();
      control = html`<select class="input" id="${id}" name="${f.name}"${req}${aria}><option value="">${f.required ? 'Choisir…' : '— Aucun —'}</option>${opts.map(([val, lab]) => html`<option value="${val}" ${String(val) === String(v) ? raw('selected') : ''}>${lab}</option>`)}</select>`;
      break;
    }
    case 'bool': return html`<div class="field field--check ${f.wide === false ? '' : 'field--wide'}"><label class="check"><input type="checkbox" id="${id}" name="${f.name}" value="1" ${Number(v) ? raw('checked') : ''}><span>${f.label}</span></label>${tail}</div>`;
    case 'image': case 'file': {
      const cur = row?.[f.store?.path || f.name];
      control = html`${cur && f.type === 'image' ? html`<div class="current-img"><img src="${cur}" alt="Image actuelle" loading="lazy"><label class="check"><input type="checkbox" name="remove_${f.name}" value="1"><span>Supprimer l’image</span></label></div>` : ''}${cur && f.type === 'file' ? html`<p class="muted">Fichier actuel : ${row.original_name || cur}</p>` : ''}<input class="input" type="file" id="${id}" name="${f.name}" accept="${f.type === 'image' ? '.jpg,.jpeg,.png,.webp' : '.pdf,.docx,.xlsx'}"${f.type === 'file' && !cur && f.required ? raw(' required') : ''}${aria}>`;
      break;
    }
    case 'multi': {
      const chosen = new Set((values[f.name] || []).map(String));
      const opts = f.options();
      control = html`${opts.length ? html`<div class="checks">${opts.map(([val, lab]) => html`<label class="check"><input type="checkbox" name="${f.name}" value="${val}" ${chosen.has(String(val)) ? raw('checked') : ''}><span>${lab}</span></label>`)}</div>` : html`<p class="muted">Aucun élément disponible.</p>`}`;
      return html`<fieldset class="field field--wide"><legend class="field__label">${f.label}</legend>${control}${tail}</fieldset>`;
    }
    case 'qtymulti': {
      const cur = values[f.name] || {};
      const opts = f.options();
      control = html`<div class="qtylist">${opts.map(([val, lab]) => html`<label class="qtylist__row"><span>${lab}</span><input class="input input--qty" type="number" min="0" max="99" inputmode="numeric" name="${f.name}_${val}" value="${cur[val] || ''}" placeholder="0" aria-label="Quantité : ${lab}"></label>`)}</div>`;
      return html`<fieldset class="field field--wide"><legend class="field__label">${f.label}</legend>${control}${tail}</fieldset>`;
    }
    default: {
      const type = { email: 'email', url: 'url', phone: 'tel', date: 'date', time: 'time', int: 'number' }[f.type] || 'text';
      control = html`<input class="input" id="${id}" name="${f.name}" type="${type}" value="${v}"${req}${f.max ? raw(` maxlength="${f.max}"`) : ''}${f.type === 'int' ? raw(` inputmode="numeric" step="1"${f.minValue != null ? ` min="${f.minValue}"` : ''}${f.maxValue != null ? ` max="${f.maxValue}"` : ''}`) : ''}${aria}>`;
    }
  }
  return html`<div class="field ${f.wide ? 'field--wide' : ''} ${err ? 'has-error' : ''}">${label}${control}${tail}</div>`;
}

// ───────────── Moteur ─────────────
export function crud(R) {
  const base = `/admin/${R.path}`;
  const hasFiles = R.fields.some((f) => ['image', 'file'].includes(f.type));
  const hasUpdated = db.all(`PRAGMA table_info(${R.table})`).some((c) => c.name === 'updated_at');
  const hasDemo = R.hasDemo !== false && db.all(`PRAGMA table_info(${R.table})`).some((c) => c.name === 'is_demo');
  const titleOf = (row) => row[R.titleField || 'title'] || row.name || `#${row.id}`;

  const loadRow = (ctx) => {
    const row = db.get(`SELECT * FROM ${R.table} WHERE id = ?`, Number(ctx.params.id) || 0);
    if (!row) throw new HttpError(404, 'Élément introuvable.');
    return row;
  };
  const relationValues = (id) => Object.fromEntries(R.fields.filter((f) => f.type === 'multi' || f.type === 'qtymulti').map((f) => (f.type === 'multi'
    ? [f.name, db.all(`SELECT ${f.other} AS v FROM ${f.table} WHERE ${f.fk} = ?`, id).map((r) => r.v)]
    : [f.name, Object.fromEntries(db.all(`SELECT ${f.other} AS v, ${f.qty} AS q FROM ${f.table} WHERE ${f.fk} = ?`, id).map((r) => [r.v, r.q]))])));

  // ── Liste ──
  function list(ctx) {
    const q = String(ctx.query.q || '').trim().slice(0, 80);
    const page = Math.max(1, parseInt(ctx.query.page, 10) || 1);
    const where = R.where ? [R.where] : []; const args = [];
    if (q && R.search?.length) {
      const idExpr = R.from ? `${R.from.split(/\s+/)[1]}.id` : `${R.table}.id`;
      const c = searchClause({ from: R.from || R.table, idExpr, cols: R.search, q, baseWhere: R.where || '' });
      where.push(c.sql); args.push(...c.args);
    }
    for (const flt of R.filters || []) { const val = String(ctx.query[flt.name] || ''); if (val && flt.options.some(([k]) => k === val)) { where.push(flt.where); args.push(...(flt.args ? flt.args(val) : [val])); } }
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const from = R.from || R.table;
    const total = db.value(`SELECT COUNT(*) FROM ${from} ${w}`, ...args);
    const rows = db.all(`SELECT ${R.select || `${R.table}.*`} FROM ${from} ${w} ORDER BY ${R.order || `${R.table}.id DESC`} LIMIT ? OFFSET ?`, ...args, PER_PAGE, (page - 1) * PER_PAGE);
    if (ctx.query.format === 'suggest') return ctx.json({ total, items: rows.slice(0, 8).map((r) => { const sub = R.columns.slice(1, 3).map((c) => c.get(r)).filter((v) => typeof v === 'string' || typeof v === 'number').join(' · '); return { title: String(titleOf(r)), sub, href: `${base}/${r.id}` }; }) });
    const pages = Math.max(1, Math.ceil(total / PER_PAGE));
    const filtersQs = Object.fromEntries((R.filters || []).map((f) => [f.name, ctx.query[f.name] || '']));
    const body = html`
    <div class="panel">
      <form class="toolbar" method="get" action="${base}" role="search">
        ${R.search?.length ? html`<label class="sr-only" for="adm-q">Rechercher</label><input class="input" id="adm-q" type="search" name="q" value="${q}" placeholder="Rechercher…" maxlength="80">` : ''}
        ${(R.filters || []).map((f) => html`<label class="sr-only" for="flt-${f.name}">${f.label}</label><select class="input" id="flt-${f.name}" name="${f.name}"><option value="">${f.label} : tous</option>${f.options.map(([k, l]) => html`<option value="${k}" ${String(ctx.query[f.name]) === k ? raw('selected') : ''}>${l}</option>`)}</select>`)}
        <button class="btn btn--ghost btn--sm" type="submit">${ico('fa-filter')} Filtrer</button>
        ${q || Object.values(filtersQs).some(Boolean) ? html`<a class="btn btn--ghost btn--sm" href="${base}">Réinitialiser</a>` : ''}
        <span class="toolbar__count muted">${total} élément${total > 1 ? 's' : ''}</span>
      </form>
      ${rows.length ? html`<div class="table-wrap"><table class="table table--cards">
        <thead><tr>${R.columns.map((c) => html`<th scope="col">${c.label}</th>`)}<th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>${rows.map((r) => html`<tr>
          ${R.columns.map((c, i) => html`<td data-label="${c.label}" ${i === 0 ? raw('class="table__main"') : ''}>${i === 0 ? html`<a href="${base}/${r.id}">${c.get(r)}</a>` : c.get(r)}</td>`)}
          <td class="table__actions">
            ${R.publicUrl?.(r) ? html`<a class="icon-btn" href="${R.publicUrl(r)}" target="_blank" rel="noopener" title="Voir sur le site" aria-label="Voir ${titleOf(r)} sur le site">${ico('fa-eye')}</a>` : ''}
            <a class="icon-btn" href="${base}/${r.id}" title="Modifier" aria-label="Modifier ${titleOf(r)}">${ico('fa-pen')}</a>
            <form method="post" action="${base}/${r.id}/supprimer" data-confirm="Supprimer définitivement « ${titleOf(r)} » ?">${csrf(ctx)}<button class="icon-btn icon-btn--danger" type="submit" title="Supprimer" aria-label="Supprimer ${titleOf(r)}">${ico('fa-trash')}</button></form>
          </td></tr>`)}</tbody></table></div>` : html`<div class="empty"><p>Aucun élément.</p></div>`}
      ${pagination({ page, pages, path: base, query: { q, ...filtersQs } })}
    </div>`;
    ctx.html(adminLayout(ctx, { title: R.label, active: R.key, body, actions: html`<a class="btn btn--primary" href="${base}/nouveau">${ico('fa-plus')} Ajouter${R.gender === 'f' ? ' une ' : ' un '}${R.singular}</a>` }));
  }

  // ── Formulaire ──
  function renderForm(ctx, { row = null, values = {}, errors = {} } = {}, status = 200) {
    const isNew = !row;
    const v = isNew ? { ...Object.fromEntries(R.fields.map((f) => [f.name, f.default ?? ''])), ...values } : { ...row, ...relationValues(row.id), ...values };
    const groups = [];
    for (const f of R.fields) { const g = f.group || 'Informations'; let grp = groups.find((x) => x.name === g); if (!grp) groups.push(grp = { name: g, fields: [] }); grp.fields.push(f); }
    const errList = Object.values(errors);
    const body = html`
    <form class="adm-form" method="post" action="${isNew ? base : `${base}/${row.id}`}" ${hasFiles ? raw('enctype="multipart/form-data"') : ''} novalidate data-loading data-dirty-guard>
      ${csrf(ctx)}
      ${errList.length ? html`<div class="alert alert--error" role="alert" tabindex="-1" data-focus><span>Veuillez corriger les champs signalés (${errList.length}).</span></div>` : ''}
      ${groups.map((g) => html`<fieldset class="panel"><legend class="panel__legend">${g.name}</legend><div class="form-grid">${g.fields.map((f) => fieldHtml(R, f, v, errors, row))}</div></fieldset>`)}
      <div class="form-actions">
        <button class="btn btn--primary" type="submit"><span class="btn__label">${ico('fa-floppy-disk')} Enregistrer</span><span class="btn__spinner" aria-hidden="true"></span></button>
        <a class="btn btn--ghost" href="${base}">Annuler</a>
        ${R.publicUrl && row && R.publicUrl(row) ? html`<a class="btn btn--ghost" href="${R.publicUrl(row)}" target="_blank" rel="noopener">${ico('fa-eye')} Voir sur le site</a>` : ''}
      </div>
    </form>
    ${row && R.images ? imagesPanel(ctx, row) : ''}`;
    ctx.html(adminLayout(ctx, { title: isNew ? `Nouveau : ${R.singular}` : `Modifier : ${truncate(titleOf(row), 60)}`, active: R.key, body }), status);
  }

  function imagesPanel(ctx, row) {
    const I = R.images;
    const items = db.all(`SELECT * FROM ${I.table} WHERE ${I.fk} = ? ORDER BY sort_order, id`, row.id);
    return html`
    <section class="panel" id="images">
      <h2 class="panel__legend">${I.video ? 'Photos et vidéos' : 'Photos'} (${items.length})</h2>
      <form class="uploader" method="post" action="${base}/${row.id}/images" enctype="multipart/form-data" data-upload>
        ${csrf(ctx)}
        <div class="field"><label class="field__label" for="up-files">Ajouter des images (plusieurs possibles)</label>
          <input class="input" id="up-files" type="file" name="images" accept=".jpg,.jpeg,.png,.webp" multiple required><p class="field__help">JPG, PNG ou WEBP — 5 Mo maximum par image ; elles sont réduites et compressées automatiquement.</p></div>
        <div class="progress" hidden><div class="progress__bar"></div></div>
        <button class="btn btn--primary btn--sm" type="submit">${ico('fa-upload')} Téléverser</button>
      </form>
      ${I.video ? html`<form class="uploader" method="post" action="${base}/${row.id}/images">${csrf(ctx)}
        <div class="form-grid"><div class="field"><label class="field__label" for="up-video">Ajouter une vidéo (lien YouTube ou Vimeo)</label><input class="input" id="up-video" type="url" name="video_url" placeholder="https://www.youtube.com/watch?v=…" maxlength="300"></div>
        <div class="field"><label class="field__label" for="up-vcap">Légende</label><input class="input" id="up-vcap" name="caption" maxlength="200"></div></div>
        <button class="btn btn--ghost btn--sm" type="submit">${ico('fa-video')} Ajouter la vidéo</button></form>` : ''}
      ${items.length ? html`
      <form method="post" action="${base}/${row.id}/images/enregistrer" class="img-grid-form">${csrf(ctx)}
        <ul class="img-grid" data-sortable>
          ${items.map((it, i) => html`<li class="img-card" data-id="${it.id}">
            ${it.kind === 'video' ? html`<div class="img-card__thumb img-card__thumb--video">${ico('fa-video')}<span>${it.video_url}</span></div>` : html`<img class="img-card__thumb" src="${it.path}" alt="${it.caption || 'Image ' + (i + 1)}" loading="lazy">`}
            <label class="sr-only" for="cap-${it.id}">Légende</label><input class="input" id="cap-${it.id}" name="cap_${it.id}" value="${it.caption}" placeholder="Légende" maxlength="200">
            <div class="img-card__row"><label class="sr-only" for="ord-${it.id}">Ordre</label><input class="input input--sm" id="ord-${it.id}" type="number" name="ord_${it.id}" value="${i + 1}" min="1" max="9999">
              <span class="img-card__move"><button class="icon-btn" type="button" data-move="-1" aria-label="Monter">${ico('fa-arrow-up')}</button><button class="icon-btn" type="button" data-move="1" aria-label="Descendre">${ico('fa-arrow-down')}</button></span>
              ${I.cover ? html`<label class="check check--sm"><input type="radio" name="cover" value="${it.id}" ${it.path && row[I.cover] === it.path ? raw('checked') : ''} ${it.kind === 'video' ? raw('disabled') : ''}><span>Couverture</span></label>` : ''}
              <button class="icon-btn icon-btn--danger" type="submit" formaction="${base}/${row.id}/images/${it.id}/supprimer" formnovalidate data-confirm-btn="Supprimer cet élément ?" aria-label="Supprimer">${ico('fa-trash')}</button></div>
          </li>`)}
        </ul>
        <button class="btn btn--primary btn--sm" type="submit">${ico('fa-floppy-disk')} Enregistrer légendes et ordre</button>
      </form>` : html`<p class="muted">Aucun élément pour l’instant.</p>`}
    </section>`;
  }

  // ── Enregistrement ──
  async function save(ctx, existing = null) {
    const rules = {};
    for (const f of R.fields) {
      if (SPECIAL.includes(f.type)) continue;
      const type = f.type === 'richtext' ? 'textarea' : f.type === 'select' ? 'text' : f.type;
      rules[f.name] = { label: f.label, type, required: f.required, max: f.max || (f.type === 'richtext' ? 100000 : f.type === 'textarea' ? 5000 : 250), min: f.min, minValue: f.minValue, maxValue: f.maxValue, values: f.values, multiline: f.type === 'richtext' };
    }
    const { values, errors } = validate(ctx.body, rules);
    for (const f of R.fields) {
      if (f.type === 'richtext') values[f.name] = sanitizeHtml(values[f.name] || '');
      if (f.type === 'select') {
        const allowed = f.options().map(([k]) => String(k));
        if (values[f.name] && !allowed.includes(values[f.name])) errors[f.name] = `${f.label} : valeur non autorisée.`;
        else if (!values[f.name]) values[f.name] = f.nullable === false ? '' : null;
        else if (f.asInt) values[f.name] = Number(values[f.name]);
      }
      if (f.type === 'qtymulti') {
        values[f.name] = {};
        for (const [k] of f.options()) { const q = parseInt(ctx.body[`${f.name}_${k}`], 10); if (q > 0) values[f.name][k] = Math.min(99, q); }
      }
      if (f.type === 'multi') {
        const allowed = new Set(f.options().map(([k]) => String(k)));
        const raw0 = ctx.body[f.name]; values[f.name] = [].concat(raw0 ?? []).map(String).filter((x) => allowed.has(x));
      }
    }
    if (R.check) Object.assign(errors, R.check(values, existing) || {});

    // Slug unique
    let slug;
    if (R.slugFrom) {
      const wanted = slugify(String(ctx.body.slug || '').trim() || values[R.slugFrom] || '') || 'element';
      slug = wanted; let n = 2;
      while (db.get(`SELECT id FROM ${R.table} WHERE slug = ? AND id <> ?`, slug, existing?.id ?? 0)) slug = `${wanted}-${n++}`;
    }

    // Fichiers
    const fileCols = {}; const toDelete = [];
    for (const f of R.fields.filter((x) => ['image', 'file'].includes(x.type))) {
      const col = f.store?.path || f.name;
      const upload = ctx.files.find((x) => x.field === f.name && x.data?.length);
      if (upload && !errors[f.name]) {
        try {
          const saved = await saveImage(upload, { sub: R.uploads || R.key });
          fileCols[col] = saved.url;
                    if (existing?.[col]) toDelete.push([existing[col], Boolean(f.private)]);
        } catch (e) { if (e instanceof UploadError) errors[f.name] = e.message; else throw e; }
      } else if (f.type === 'image' && ctx.body[`remove_${f.name}`] && existing?.[col]) { fileCols[col] = ''; toDelete.push([existing[col], false]); }
      else if (f.required && f.type === 'file' && !existing?.[col]) errors[f.name] = `${f.label} : fichier obligatoire.`;
    }
    if (Object.keys(errors).length) {
      for (const [p] of Object.entries(fileCols)) void p;
      // fichiers déjà enregistrés mais formulaire invalide : on les retire pour ne pas laisser d'orphelins
      for (const f of R.fields.filter((x) => ['image', 'file'].includes(x.type))) { const col = f.store?.path || f.name; if (fileCols[col] && fileCols[col] !== (existing?.[col] ?? '')) deleteImage(fileCols[col], { isPrivate: Boolean(f.private) }); }
      return renderForm(ctx, { row: existing, values: { ...values, slug: ctx.body.slug }, errors }, 422);
    }

    const cols = {};
    for (const f of R.fields) if (!SPECIAL.includes(f.type)) cols[f.name] = values[f.name];
    if (slug) cols.slug = slug;
    Object.assign(cols, fileCols);
    if (R.beforeSave) R.beforeSave(cols, existing, ctx);

    const id = db.tx(() => {
      let rid;
      const names = Object.keys(cols);
      if (existing) {
        db.run(`UPDATE ${R.table} SET ${names.map((n) => `${n} = ?`).join(', ')}${hasDemo ? ', is_demo = 0' : ''}${hasUpdated ? ", updated_at = datetime('now')" : ''} WHERE id = ?`, ...names.map((n) => cols[n]), existing.id);
        rid = existing.id;
      } else {
        rid = db.run(`INSERT INTO ${R.table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...names.map((n) => cols[n])).id;
      }
      for (const f of R.fields.filter((x) => x.type === 'qtymulti')) {
        db.run(`DELETE FROM ${f.table} WHERE ${f.fk} = ?`, rid);
        for (const [o, q] of Object.entries(values[f.name])) db.run(`INSERT INTO ${f.table} (${f.fk}, ${f.other}, ${f.qty}) VALUES (?, ?, ?)`, rid, Number(o), q);
      }
      for (const f of R.fields.filter((x) => x.type === 'multi')) {
        db.run(`DELETE FROM ${f.table} WHERE ${f.fk} = ?`, rid);
        for (const o of values[f.name]) db.run(`INSERT INTO ${f.table} (${f.fk}, ${f.other}) VALUES (?, ?)`, rid, Number(o));
      }
      return rid;
    });
    for (const [ref, priv] of toDelete) deleteImage(ref, { isPrivate: priv });
    setFlash(ctx, 'success', `${R.singular[0].toUpperCase()}${R.singular.slice(1)} enregistré${R.gender === 'f' ? 'e' : ''}.`);
    ctx.redirect(`${base}/${id}`);
  }

  function remove(ctx) {
    const row = loadRow(ctx);
    const files = R.fields.filter((f) => ['image', 'file'].includes(f.type)).map((f) => [row[f.store?.path || f.name], Boolean(f.private)]);
    if (R.images) for (const it of db.all(`SELECT path FROM ${R.images.table} WHERE ${R.images.fk} = ?`, row.id)) files.push([it.path, false]);
    try { db.run(`DELETE FROM ${R.table} WHERE id = ?`, row.id); }
    catch { throw new HttpError(409, 'Suppression impossible : cet élément est encore utilisé ailleurs.'); }
    for (const [ref, priv] of files) if (ref) deleteImage(ref, { isPrivate: priv });
    setFlash(ctx, 'success', 'Élément supprimé.');
    ctx.redirect(base);
  }

  // ── Images multiples ──
  async function imagesUpload(ctx) {
    const row = loadRow(ctx); const I = R.images;
    const isXhr = ctx.headers['x-requested-with'] === 'fetch';
    const files = ctx.files.filter((f) => f.field === 'images' && f.data?.length).slice(0, 30);
    let ok = 0; const problems = [];
    const next = () => (db.value(`SELECT COALESCE(MAX(sort_order),0) FROM ${I.table} WHERE ${I.fk} = ?`, row.id) || 0) + 1;
    for (const file of files) {
      try {
        const saved = await saveImage(file, { sub: R.uploads || R.key });
        db.run(I.video ? `INSERT INTO ${I.table} (${I.fk}, kind, path, sort_order) VALUES (?, 'image', ?, ?)` : `INSERT INTO ${I.table} (${I.fk}, path, sort_order) VALUES (?, ?, ?)`, row.id, saved.url, next());
        ok++;
      } catch (e) { if (e instanceof UploadError) problems.push(`${file.filename} : ${e.message}`); else throw e; }
    }
    const video = String(ctx.body.video_url || '').trim();
    if (I.video && video) {
      if (!/^https:\/\/(www\.)?(youtube\.com|youtu\.be|vimeo\.com)\//i.test(video)) problems.push('Lien vidéo invalide (YouTube ou Vimeo uniquement).');
      else { db.run(`INSERT INTO ${I.table} (${I.fk}, kind, video_url, caption, sort_order) VALUES (?, 'video', ?, ?, ?)`, row.id, video, String(ctx.body.caption || '').slice(0, 200), next()); ok++; }
    }
    if (!files.length && !video) problems.push('Aucun fichier sélectionné.');
    const msg = `${ok} élément(s) ajouté(s).${problems.length ? ' ' + problems.join(' ') : ''}`;
    setFlash(ctx, ok ? 'success' : 'error', msg);
    if (isXhr) return ctx.json({ ok: ok > 0, message: msg });
    ctx.redirect(`${base}/${row.id}#images`);
  }

  function imagesSave(ctx) {
    const row = loadRow(ctx); const I = R.images;
    const items = db.all(`SELECT id FROM ${I.table} WHERE ${I.fk} = ?`, row.id);
    db.tx(() => {
      for (const it of items) {
        const cap = String(ctx.body[`cap_${it.id}`] ?? '').slice(0, 200);
        const ord = Math.max(1, Math.min(9999, parseInt(ctx.body[`ord_${it.id}`], 10) || 9999));
        db.run(`UPDATE ${I.table} SET caption = ?, sort_order = ? WHERE id = ?`, cap, ord, it.id);
      }
      if (I.cover && ctx.body.cover) {
        const c = db.get(`SELECT path FROM ${I.table} WHERE id = ? AND ${I.fk} = ? AND path <> ''`, Number(ctx.body.cover), row.id);
        if (c) db.run(`UPDATE ${R.table} SET ${I.cover} = ? WHERE id = ?`, c.path, row.id);
      }
    });
    setFlash(ctx, 'success', 'Légendes et ordre enregistrés.');
    ctx.redirect(`${base}/${row.id}#images`);
  }

  function imageDelete(ctx) {
    const row = loadRow(ctx); const I = R.images;
    const it = db.get(`SELECT * FROM ${I.table} WHERE id = ? AND ${I.fk} = ?`, Number(ctx.params.imgId) || 0, row.id);
    if (!it) throw new HttpError(404);
    db.run(`DELETE FROM ${I.table} WHERE id = ?`, it.id);
    if (it.path) { deleteImage(it.path); if (I.cover && row[I.cover] === it.path) db.run(`UPDATE ${R.table} SET ${I.cover} = '' WHERE id = ?`, row.id); }
    setFlash(ctx, 'success', 'Élément supprimé.');
    ctx.redirect(`${base}/${row.id}#images`);
  }

  return {
    register(router, guard) {
      router.get(base, guard, list);
      router.get(`${base}/nouveau`, guard, (ctx) => renderForm(ctx));
      router.post(base, guard, (ctx) => save(ctx));
      router.get(`${base}/:id`, guard, (ctx) => renderForm(ctx, { row: loadRow(ctx) }));
      router.post(`${base}/:id`, guard, (ctx) => save(ctx, loadRow(ctx)));
      router.post(`${base}/:id/supprimer`, guard, remove);
      if (R.images) {
        router.post(`${base}/:id/images`, guard, imagesUpload);
        router.post(`${base}/:id/images/enregistrer`, guard, imagesSave);
        router.post(`${base}/:id/images/:imgId/supprimer`, guard, imageDelete);
      }
    },
  };
}
