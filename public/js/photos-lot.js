/* Envoi de photos en lot : chaque photo est réduite sur l'appareil (1600 px, WebP) puis envoyée seule ; le serveur la rattache au produit d'après le nom du fichier. */
(function () {
  var form = document.getElementById('lot-form'); if (!form || !window.fetch) return;
  var input = document.getElementById('lot-files'), go = document.getElementById('lot-go'), out = document.getElementById('lot-out');
  var bar = document.getElementById('lot-bar'), sum = document.getElementById('lot-sum'), list = document.getElementById('lot-list');
  var MAX = 1600, Q = 0.82, PAR = 2, LIMIT = parseInt(form.getAttribute('data-max'), 10) || 200;

  function shrink(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 120 * 1024 || !window.createImageBitmap) return Promise.resolve(file);
    return createImageBitmap(file, { imageOrientation: 'from-image' }).then(function (bmp) {
      var k = Math.min(1, MAX / Math.max(bmp.width, bmp.height)), w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
      var cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(bmp, 0, 0, w, h); if (bmp.close) bmp.close();
      return new Promise(function (r) { cv.toBlob(r, 'image/webp', Q); });
    }).then(function (blob) { return blob && blob.type === 'image/webp' && blob.size < file.size ? blob : file; }, function () { return file; });
  }
  function row(text, cls) { var li = document.createElement('li'); li.className = cls || ''; var s = document.createElement('span'); s.textContent = text; li.appendChild(s); list.appendChild(li); return li; }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var files = Array.prototype.slice.call(input.files || []);
    if (!files.length) { input.focus(); return; }
    if (files.length > LIMIT) { alert('Choisissez ' + LIMIT + ' photos au maximum à la fois.'); return; }
    var replace = document.getElementById('lot-replace').checked;
    go.disabled = true; out.hidden = false; list.textContent = ''; bar.style.width = '0'; sum.textContent = '';
    var done = 0, stats = { ok: 0, skipped: 0, none: 0, ambiguous: 0, error: 0 }, next = 0, problems = [];
    function finish() {
      go.disabled = false; input.value = '';
      sum.textContent = stats.ok + ' photo(s) ajoutée(s)' + (stats.skipped ? ', ' + stats.skipped + ' déjà illustrée(s)' : '') + (stats.none + stats.ambiguous ? ', ' + (stats.none + stats.ambiguous) + ' sans produit correspondant' : '') + (stats.error ? ', ' + stats.error + ' en erreur' : '') + '.';
    }
    function one(file) {
      return shrink(file).then(function (blob) {
        var fd = new FormData(); fd.append('name', file.name); if (replace) fd.append('replace', '1');
        fd.append('file', blob, blob.name || file.name.replace(/\.[a-z0-9]+$/i, '') + '.webp');
        return fetch('/admin/photos-lot/envoyer', { method: 'POST', body: fd, credentials: 'same-origin', headers: { 'X-CSRF-Token': form.getAttribute('data-csrf') } });
      }).then(function (r) { return r.json().catch(function () { return { status: 'error', msg: 'Réponse inattendue (' + r.status + ').' }; }); })
        .catch(function () { return { status: 'error', msg: 'Connexion perdue.' }; })
        .then(function (res) {
          stats[res.status] = (stats[res.status] || 0) + 1;
          if (res.status === 'ok') row('✔ ' + file.name + ' → ' + res.product + (res.approx ? ' (correspondance approchée : vérifiez)' : ''), res.approx ? 'warn' : '');
          else { var t = (res.status === 'skipped' ? '• ' : '⚠ ') + file.name + ' : ' + (res.msg || 'erreur'); problems.push(t); row(t, res.status === 'skipped' ? '' : 'warn'); }
          done++; bar.style.width = Math.round(done * 100 / files.length) + '%'; sum.textContent = done + ' / ' + files.length;
        });
    }
    function worker() { if (next >= files.length) return Promise.resolve(); var f = files[next++]; return one(f).then(worker); }
    var ws = []; for (var i = 0; i < PAR; i++) ws.push(worker());
    Promise.all(ws).then(finish);
  });
})();
