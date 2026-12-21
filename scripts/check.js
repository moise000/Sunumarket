/** Contrôle d’intégrité : npm run check (base, clés étrangères, cohérence des commandes et des stocks). */
import { systemInfo } from '../src/lib/maintenance.js';
import { db, closeDb } from '../src/db.js';
const i = systemInfo(); let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log(`${ok ? '✔' : '✘'} ${msg}`); };
say(i.quick === 'ok', `Intégrité de la base : ${i.quick}`);
say(i.fk === 0, `Clés étrangères : ${i.fk === 0 ? 'aucune anomalie' : i.fk + ' anomalie(s)'}`);
const neg = db.value("SELECT COUNT(*) FROM products WHERE kind = 'product' AND stock < 0");
say(neg === 0, `Stocks négatifs : ${neg}`);
const drift = db.value("SELECT COUNT(*) FROM orders o WHERE o.total <> o.subtotal - o.discount + o.delivery_fee");
say(drift === 0, `Commandes dont le total est incohérent : ${drift}`);
const sums = db.value("SELECT COUNT(*) FROM orders o WHERE o.subtotal <> (SELECT COALESCE(SUM(line_total),0) FROM order_items WHERE order_id = o.id)");
say(sums === 0, `Commandes dont le sous-total ne correspond pas aux lignes : ${sums}`);
console.log(`\n${bad ? bad + ' point(s) à vérifier.' : 'Tout est en ordre.'}`);
closeDb(); process.exit(bad ? 1 : 0);
