(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  // Menu latéral (tablette / mobile)
  const burger = $('.top__burger'); const sb = $('#sidebar'); const scrim = $('.sb__scrim');
  const setSb = (open) => { sb.classList.toggle('is-open', open); if (scrim) scrim.hidden = !open; burger?.setAttribute('aria-expanded', String(open)); document.body.classList.toggle('nav-open', open); };
  burger?.addEventListener('click', () => setSb(!sb.classList.contains('is-open')));
  scrim?.addEventListener('click', () => setSb(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sb?.classList.contains('is-open')) { setSb(false); burger.focus(); } });

  // Confirmations (formulaires et boutons) — en phase de capture pour devancer l'état « chargement »
  document.addEventListener('submit', (e) => {
    const msg = e.target.dataset?.confirm;
    if (msg && !window.confirm(msg)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-confirm-btn]');
    if (b && !window.confirm(b.dataset.confirmBtn)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  // Alerte d'erreur : focus pour les lecteurs d'écran
  $('[data-focus]')?.focus();

  // Avertissement avant de quitter un formulaire modifié
  $$('form[data-dirty-guard]').forEach((form) => {
    let dirty = false; let submitting = false;
    form.addEventListener('input', () => { dirty = true; });
    form.addEventListener('submit', () => { submitting = true; });
    window.addEventListener('beforeunload', (e) => { if (dirty && !submitting) { e.preventDefault(); e.returnValue = ''; } });
  });

  // Taille maximale des fichiers (contrôle de confort ; le serveur revérifie tout)
  $$('input[type=file]:not([data-bulk])').forEach((input) => input.addEventListener('change', () => {
    const doc = /pdf|docx|xlsx/.test(input.accept);
    const max = (doc ? 15 : 5) * 1024 * 1024;
    const wrap = input.closest('.field'); wrap?.querySelector('.js-size-error')?.remove();
    const tooBig = [...input.files].find((f) => f.size > max);
    if (tooBig && wrap) {
      input.value = '';
      const p = document.createElement('p'); p.className = 'field__error js-size-error'; p.setAttribute('role', 'alert');
      p.textContent = `« ${tooBig.name} » dépasse ${doc ? 15 : 5} Mo.`; wrap.appendChild(p);
    }
  }));

  // Téléversement multiple avec progression
  $$('form[data-upload]').forEach((form) => form.addEventListener('submit', (e) => {
    e.preventDefault(); e.stopImmediatePropagation();
    const bar = $('.progress', form); const fill = $('.progress__bar', form); const btn = $('button[type=submit]', form);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', form.action);
    xhr.setRequestHeader('X-Requested-With', 'fetch');
    xhr.setRequestHeader('Accept', 'application/json');
    bar.hidden = false; btn.disabled = true; btn.classList.add('is-loading');
    xhr.upload.addEventListener('progress', (ev) => { if (ev.lengthComputable) fill.style.width = Math.round((ev.loaded / ev.total) * 100) + '%'; });
    xhr.addEventListener('load', () => { location.href = location.pathname + location.search + '#images'; location.reload(); });
    xhr.addEventListener('error', () => { btn.disabled = false; btn.classList.remove('is-loading'); bar.hidden = true; window.alert('Une erreur est survenue. Veuillez réessayer.'); });
    xhr.send(new FormData(form));
  }, true));

  // Réorganisation des images (boutons ↑ ↓) + renumérotation
  const renumber = (ul) => $$('li', ul).forEach((li, i) => { const n = $('input[type=number]', li); if (n) n.value = String(i + 1); });
  $$('[data-sortable]').forEach((ul) => ul.addEventListener('click', (e) => {
    const b = e.target.closest('[data-move]'); if (!b) return;
    const li = b.closest('li'); const dir = Number(b.dataset.move);
    const other = dir < 0 ? li.previousElementSibling : li.nextElementSibling;
    if (!other) return;
    if (dir < 0) ul.insertBefore(li, other); else ul.insertBefore(other, li);
    renumber(ul); b.focus();
  }));

  // Éditeur de texte riche (sans dépendance)
  const TOOLS = [
    ['bold', 'Gras', '<b>G</b>'], ['italic', 'Italique', '<i>I</i>'], ['sep'],
    ['formatBlock:H2', 'Titre', 'T1'], ['formatBlock:H3', 'Sous-titre', 'T2'], ['formatBlock:P', 'Paragraphe', '¶'], ['sep'],
    ['insertUnorderedList', 'Liste à puces', '•'], ['insertOrderedList', 'Liste numérotée', '1.'], ['formatBlock:BLOCKQUOTE', 'Citation', '“'], ['sep'],
    ['link', 'Lien', '🔗'], ['unlink', 'Retirer le lien', '⛓'], ['removeFormat', 'Effacer la mise en forme', '✕'], ['sep'], ['undo', 'Annuler', '↶'], ['redo', 'Rétablir', '↷'],
  ];
  const clean = (htmlStr) => {
    const doc = new DOMParser().parseFromString(htmlStr, 'text/html');
    doc.querySelectorAll('script,style,iframe,object,embed,link,meta').forEach((n) => n.remove());
    doc.querySelectorAll('*').forEach((el) => [...el.attributes].forEach((a) => { if (/^on/i.test(a.name)) el.removeAttribute(a.name); }));
    return doc.body.innerHTML;
  };
  $$('[data-rte]').forEach((wrap) => {
    const src = $('textarea', wrap); if (!src) return;
    const bar = document.createElement('div'); bar.className = 'rte__bar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Mise en forme');
    const area = document.createElement('div'); area.className = 'rte__area'; area.contentEditable = 'true'; area.setAttribute('role', 'textbox'); area.setAttribute('aria-multiline', 'true');
    const lab = document.querySelector(`label[for="${src.id}"]`); if (lab) { lab.id ||= `${src.id}-lab`; area.setAttribute('aria-labelledby', lab.id); }
    area.innerHTML = clean(src.value);
    TOOLS.forEach(([cmd, title, label]) => {
      if (cmd === 'sep') { const s = document.createElement('span'); s.className = 'rte__sep'; bar.appendChild(s); return; }
      const b = document.createElement('button'); b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.innerHTML = label;
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => {
        area.focus();
        if (cmd === 'link') {
          const url = window.prompt('Adresse du lien (https://…)', 'https://');
          if (url && /^(https?:\/\/|mailto:|tel:)/i.test(url.trim())) document.execCommand('createLink', false, url.trim());
        } else if (cmd.startsWith('formatBlock:')) document.execCommand('formatBlock', false, cmd.split(':')[1]);
        else document.execCommand(cmd, false, null);
        sync();
      });
      bar.appendChild(b);
    });
    const sync = () => { src.value = area.innerHTML; src.dispatchEvent(new Event('input', { bubbles: true })); };
    area.addEventListener('input', sync);
    area.addEventListener('paste', (e) => { e.preventDefault(); const t = (e.clipboardData || window.clipboardData).getData('text/plain'); document.execCommand('insertText', false, t); });
    wrap.prepend(bar); wrap.insertBefore(area, src); src.hidden = true; wrap.classList.add('is-ready');
    src.form?.addEventListener('submit', sync, true);
  });
})();

/* Compression des photos avant l'envoi : réduit à 1600 px maximum et convertit en WebP (qualité 0,82).
   Une photo de téléphone de 4 Mo tombe typiquement sous 300 Ko. Si le navigateur ne sait pas faire, l'original part tel quel. */
(() => {
  const MAX = 1600, QUALITY = 0.82;
  const pending = new WeakMap();
  const shrink = async (file) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 120 * 1024) return file;
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const k = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
      const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      cv.getContext('2d').drawImage(bmp, 0, 0, w, h); bmp.close?.();
      const blob = await new Promise((r) => cv.toBlob(r, 'image/webp', QUALITY));
      if (!blob || blob.type !== 'image/webp' || blob.size >= file.size) return file;
      return new File([blob], file.name.replace(/\.[a-z0-9]+$/i, '') + '.webp', { type: 'image/webp', lastModified: Date.now() });
    } catch { return file; }
  };
  const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' Mo' : Math.max(1, Math.round(n / 1024)) + ' Ko');
  document.addEventListener('change', (e) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'file' || input.hasAttribute('data-bulk') || !/webp/.test(input.accept) || !input.files?.length || !window.DataTransfer) return;
    const before = [...input.files];
    const job = Promise.all(before.map(shrink)).then((out) => {
      const dt = new DataTransfer(); out.forEach((f) => dt.items.add(f)); input.files = dt.files;
      const a = before.reduce((s, f) => s + f.size, 0), b = out.reduce((s, f) => s + f.size, 0);
      let note = input.parentElement.querySelector('.compress-note');
      if (!note) { note = document.createElement('p'); note.className = 'field__help compress-note'; note.setAttribute('role', 'status'); input.insertAdjacentElement('afterend', note); }
      note.textContent = b < a ? `Photo optimisée : ${kb(a)} → ${kb(b)}.` : '';
    });
    pending.set(input, job); job.finally(() => pending.delete(input));
  });
  document.addEventListener('submit', (e) => {
    const form = e.target; const jobs = [...form.querySelectorAll('input[type=file]')].map((i) => pending.get(i)).filter(Boolean);
    if (!jobs.length) return;
    e.preventDefault(); e.stopImmediatePropagation();
    Promise.all(jobs).then(() => form.requestSubmit(e.submitter || undefined));
  }, true);
})();

/* Recherche instantanée : les résultats qui conviennent s'affichent sous le champ pendant la frappe (comme sur l'accueil). */
(() => {
  document.querySelectorAll('form[role=search] input[type=search]').forEach((input) => {
    const form = input.form; if (!form || !window.fetch) return;
    const box = document.createElement('ul'); box.className = 'adm-suggest'; box.id = 'sg-' + Math.random().toString(36).slice(2, 7); box.setAttribute('role', 'listbox'); box.hidden = true;
    form.style.position = 'relative'; form.appendChild(box);
    input.setAttribute('autocomplete', 'off'); input.setAttribute('aria-controls', box.id); input.setAttribute('aria-expanded', 'false');
    let timer, ctrl, active = -1, links = [];
    const close = () => { box.hidden = true; active = -1; input.setAttribute('aria-expanded', 'false'); };
    const mark = (i) => { links.forEach((l, k) => l.classList.toggle('is-active', k === i)); active = i; if (links[i]) links[i].scrollIntoView({ block: 'nearest' }); };
    const render = (data) => {
      box.textContent = '';
      if (!data.items.length) { const li = document.createElement('li'); li.className = 'adm-suggest__empty'; li.textContent = 'Aucun résultat'; box.appendChild(li); links = []; }
      else {
        data.items.forEach((it) => {
          const li = document.createElement('li'); const a = document.createElement('a'); a.href = it.href; a.setAttribute('role', 'option');
          const t = document.createElement('strong'); t.textContent = it.title; a.appendChild(t);
          if (it.sub) { const sm = document.createElement('small'); sm.textContent = it.sub; a.appendChild(sm); }
          li.appendChild(a); box.appendChild(li);
        });
        links = [].slice.call(box.querySelectorAll('a'));
        if (data.total > data.items.length) { const li = document.createElement('li'); li.className = 'adm-suggest__more'; const b = document.createElement('button'); b.type = 'submit'; b.textContent = 'Voir les ' + data.total + ' résultats'; li.appendChild(b); box.appendChild(li); }
      }
      active = -1; box.hidden = false; input.setAttribute('aria-expanded', 'true');
    };
    const run = () => {
      const q = input.value.trim(); if (q.length < 1) { close(); return; }
      if (ctrl) ctrl.abort(); ctrl = window.AbortController ? new AbortController() : null;
      const params = new URLSearchParams(new FormData(form)); params.set('format', 'suggest'); params.delete('page');
      fetch(form.getAttribute('action') + '?' + params.toString(), { headers: { accept: 'application/json' }, credentials: 'same-origin', signal: ctrl ? ctrl.signal : undefined })
        .then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => { if (input.value.trim() === q) render(d); }).catch(() => {});
    };
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 180); });
    input.addEventListener('focus', () => { if (input.value.trim() && !box.childNodes.length) run(); else if (box.childNodes.length) box.hidden = false; });
    input.addEventListener('keydown', (e) => {
      if (box.hidden || !links.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); mark((active + 1) % links.length); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mark((active - 1 + links.length) % links.length); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); window.location.href = links[active].href; }
      else if (e.key === 'Escape') close();
    });
    document.addEventListener('click', (e) => { if (!form.contains(e.target)) close(); });
  });
})();
// Alertes en direct : nouvelle commande, paiement signalé ou message client → pastille, titre de l'onglet, bannière et son
(() => {
  const bell = document.querySelector('.top__bell:not(.top__snd)'); if (!bell || !window.fetch) return;
  const snd = document.getElementById('snd'); const baseTitle = document.title;
  let since = -1, soundOn = false, ctx = null, flashT = null;
  try { soundOn = localStorage.getItem('adm-sound') === '1'; } catch { /* stockage indisponible */ }
  const paint = () => { if (!snd) return; snd.setAttribute('aria-pressed', soundOn); snd.setAttribute('aria-label', 'Son des alertes : ' + (soundOn ? 'activé' : 'désactivé')); snd.classList.toggle('is-on', soundOn); };
  const beep = () => {
    if (!soundOn) return;
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') ctx.resume();
      [0, 0.22, 0.44].forEach((d, i) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.value = i === 2 ? 1175 : 880; g.gain.setValueAtTime(0.0001, ctx.currentTime + d); g.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + d + 0.2); o.connect(g); g.connect(ctx.destination); o.start(ctx.currentTime + d); o.stop(ctx.currentTime + d + 0.22); });
    } catch { /* son impossible : l'alerte visuelle suffit */ }
  };
  if (snd) snd.addEventListener('click', () => { soundOn = !soundOn; try { localStorage.setItem('adm-sound', soundOn ? '1' : '0'); } catch { /* ignoré */ } paint(); if (soundOn) beep(); });
  paint();
  const badge = (n) => { let b = bell.querySelector('b'); if (!n) { if (b) b.remove(); return; } if (!b) { b = document.createElement('b'); bell.appendChild(b); } b.textContent = n > 99 ? '99+' : String(n); };
  const toast = (it) => {
    let box = document.getElementById('live-toasts'); if (!box) { box = document.createElement('div'); box.id = 'live-toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
    const a = document.createElement('a'); a.className = 'live-toast'; a.href = it.link || '/admin/notifications';
    const t = document.createElement('strong'); t.textContent = it.title; const s = document.createElement('span'); s.textContent = it.body || '';
    a.appendChild(t); a.appendChild(s); box.appendChild(a); setTimeout(() => a.remove(), 20000);
  };
  const flash = (n) => { clearInterval(flashT); let on = true; flashT = setInterval(() => { document.title = on ? '🛒 (' + n + ') Nouvelle alerte' : baseTitle; on = !on; }, 1200); window.addEventListener('focus', () => { clearInterval(flashT); document.title = baseTitle; }, { once: true }); };
  const tick = () => {
    fetch('/admin/etat?since=' + Math.max(since, 0), { credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null)).then((d) => {
        if (!d) return; badge(d.unread);
        if (since >= 0 && d.items.length) { d.items.forEach(toast); beep(); if (document.hidden) flash(d.items.length); }
        since = d.last;
      }).catch(() => {});
  };
  tick(); setInterval(tick, 15000);
})();
