(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  // Polices : chargées sans bloquer l'affichage (le texte apparaît tout de suite avec la police du téléphone)
  $$('link[data-async-css]').forEach((l) => { l.media = 'all'; });


  // Boutons en chargement (empêche le double envoi)
  $$('form[data-loading]').forEach((form) => form.addEventListener('submit', (e) => {
    if (form.dataset.submitting) { e.preventDefault(); return; }
    if (!form.checkValidity()) { return; }
    form.dataset.submitting = '1';
    $$('button[type=submit]', form).forEach((b) => { b.classList.add('is-loading'); b.setAttribute('aria-busy', 'true'); });
  }));
  window.addEventListener('pageshow', (e) => { if (e.persisted) $$('form[data-submitting]').forEach((f) => { delete f.dataset.submitting; $$('button.is-loading', f).forEach((b) => b.classList.remove('is-loading')); }); });

  // Validation côté client : message de champ accessible
  $$('form[novalidate]').forEach((form) => form.addEventListener('submit', (e) => {
    const bad = $$('[required]', form).filter((f) => !String(f.value).trim());
    if (!bad.length) return;
    e.preventDefault(); delete form.dataset.submitting; $$('button.is-loading', form).forEach((b) => b.classList.remove('is-loading'));
    bad.forEach((f) => {
      const wrap = f.closest('.field'); if (!wrap) return;
      wrap.classList.add('has-error'); f.setAttribute('aria-invalid', 'true');
      if (!$('.field__error', wrap)) { const p = document.createElement('p'); p.className = 'field__error'; p.setAttribute('role', 'alert'); p.textContent = 'Veuillez remplir les champs obligatoires.'; wrap.appendChild(p); }
    });
    bad[0].focus();
  }, true));
})();
