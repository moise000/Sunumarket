import { migrate, closeDb } from '../src/db.js';
const n = migrate({ quiet: true });
console.log(n ? `${n} migration(s) appliquée(s).` : 'Base de données à jour.');
closeDb();
