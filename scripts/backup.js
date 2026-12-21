/** Sauvegarde manuelle : npm run backup (la même que la sauvegarde automatique). */
import { runBackup } from '../src/lib/maintenance.js';
import { closeDb } from '../src/db.js';
console.log(`Sauvegarde créée : ${await runBackup()}`);
closeDb();
