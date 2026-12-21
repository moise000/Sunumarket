/** Usage : npm run create-admin -- email@exemple.com "Nom" "MotDePasse1234"  (ou variables ADMIN_EMAIL / ADMIN_PASSWORD) */
import { config } from '../src/config.js';
import { migrate, db, closeDb } from '../src/db.js';
import { hashPassword, passwordProblem } from '../src/lib/security.js';
import { isEmail } from '../src/lib/validate.js';

migrate();
const email = (process.argv[2] || config.adminEmail || '').trim().toLowerCase();
const name = process.argv[3] || 'Administrateur';
const password = process.argv[4] || config.adminPassword;
if (!isEmail(email)) { console.error('E-mail invalide ou manquant.'); process.exit(1); }
const problem = passwordProblem(password || '');
if (problem) { console.error(`Mot de passe refusé : ${problem}`); process.exit(1); }
const hash = await hashPassword(password);
const existing = db.get('SELECT id FROM admins WHERE email = ?', email);
if (existing) { db.run("UPDATE admins SET password_hash = ?, active = 1, updated_at = datetime('now') WHERE id = ?", hash, existing.id); db.run('DELETE FROM admin_sessions WHERE admin_id = ?', existing.id); console.log(`Mot de passe mis à jour pour ${email}.`); }
else { db.run('INSERT INTO admins (email, name, password_hash, role) VALUES (?,?,?,?)', email, name, hash, 'admin'); console.log(`Administrateur créé : ${email}`); }
closeDb();
