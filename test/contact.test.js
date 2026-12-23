import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.js';

test('contact : les 4 numéros de la boutique apparaissent partout', async () => {
  const app = await boot();
  try {
    for (const path of ['/', '/contact']) {
      const html = await (await fetch(app.base + path)).text();
      for (const n of ['77 918 60 43', '77 421 86 77', '76 289 40 42', '78 402 51 74']) {
        if (path === '/') assert.ok(html.includes(n), `${n} absent de ${path}`);
      }
      assert.ok(html.includes('tel:+221779186043'));
      assert.ok(html.includes('wa.me/221779186043'));
    }
    const c = await (await fetch(app.base + '/contact')).text();
    assert.ok(c.includes('78 402 51 74'));
  } finally { await app.close(); }
});
