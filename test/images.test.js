import test from 'node:test';
import assert from 'node:assert/strict';
import { pic } from '../src/views/ui.js';
import { imgUrl } from '../src/lib/media.js';

test('images : plusieurs largeurs Cloudinary, qualité économique pour les miniatures', () => {
  const u = 'https://res.cloudinary.com/demo/image/upload/v1/sunumarket/products/a.webp';
  const out = String(pic(u, 'Riz', { sizes: '(max-width: 560px) 46vw, 240px' }));
  assert.match(out, /srcset="[^"]*w_200[^"]* 200w, [^"]*w_400[^"]* 400w, [^"]*w_800[^"]* 800w"/);
  assert.match(out, /sizes="\(max-width: 560px\) 46vw, 240px"/);
  assert.match(out, /loading="lazy"/); assert.match(out, /width="400" height="400"/);
  assert.match(imgUrl(u, 240), /f_auto,q_auto:eco,c_limit,w_240/);
  assert.match(imgUrl(u, 800), /f_auto,q_auto,c_limit,w_800/);
  assert.equal(imgUrl('/uploads/products/x.webp', 400), '/uploads/products/x.webp');
});

test('images : mode normal sans image → emoji, image locale inchangée', () => {
  assert.match(String(pic('', 'x', { emoji: '🍚' })), /pic--empty/);
  assert.ok(!String(pic('/uploads/p.webp', 'x')).includes('srcset'));
});
