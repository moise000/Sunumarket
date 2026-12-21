import { isIsoDate, isTime } from './html.js';

const EMAIL_RE = /^[^\s@<>"'`,;:]+@[^\s@<>"'`,;:]+\.[a-z]{2,}$/i;
const PHONE_RE = /^\+?[\d\s().-]{8,20}$/;

export const isEmail = (s) => s.length <= 254 && EMAIL_RE.test(s);
export const isPhone = (s) => PHONE_RE.test(s) && s.replace(/\D/g, '').length >= 8;
export const isHttpUrl = (s) => {
  try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:'; } catch { return false; }
};

/** Normalise une saisie texte : chaîne, caractères de contrôle retirés, espaces de bord supprimés. */
export function str(v, { multiline = false } = {}) {
  let s = Array.isArray(v) ? v[0] : v;
  if (s == null) return '';
  s = String(s).normalize('NFC').replace(multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, ' ');
  if (multiline) s = s.replace(/\r\n?/g, '\n');
  return s.trim();
}

/**
 * Valide un corps de formulaire selon des règles déclaratives.
 * rules: { champ: { label, required, max, min, type: 'text'|'email'|'phone'|'url'|'date'|'time'|'int'|'enum'|'bool'|'textarea', values, multiline } }
 * Retourne { values, errors } — `errors` associe chaque champ invalide à un message en français.
 */
export function validate(body, rules) {
  const values = {};
  const errors = {};
  for (const [name, r] of Object.entries(rules)) {
    const label = r.label || name;
    const type = r.type || 'text';
    if (type === 'bool') { values[name] = ['1', 'on', 'true', 1, true].includes(Array.isArray(body[name]) ? body[name].at(-1) : body[name]) ? 1 : 0; continue; }
    const v = str(body[name], { multiline: type === 'textarea' || r.multiline });
    values[name] = v;
    if (v === '') {
      if (r.required) errors[name] = `${label} : champ obligatoire.`;
      else if (type === 'int') values[name] = null;
      else if (type === 'date' || type === 'time') values[name] = r.emptyAs === undefined ? null : r.emptyAs;
      continue;
    }
    if (r.max && v.length > r.max) errors[name] = `${label} : ${r.max} caractères maximum.`;
    else if (r.min && v.length < r.min) errors[name] = `${label} : ${r.min} caractères minimum.`;
    else if (type === 'email' && !isEmail(v)) errors[name] = `${label} : adresse e-mail invalide.`;
    else if (type === 'phone' && !isPhone(v)) errors[name] = `${label} : numéro de téléphone invalide.`;
    else if (type === 'url' && !isHttpUrl(v)) errors[name] = `${label} : adresse web invalide (http:// ou https://).`;
    else if (type === 'date' && !isIsoDate(v)) errors[name] = `${label} : date invalide.`;
    else if (type === 'time' && !isTime(v)) errors[name] = `${label} : heure invalide.`;
    else if (type === 'int') {
      const n = Number(v);
      if (!Number.isInteger(n) || (r.minValue != null && n < r.minValue) || (r.maxValue != null && n > r.maxValue)) errors[name] = `${label} : nombre invalide.`;
      else values[name] = n;
    } else if (type === 'enum' && !r.values.includes(v)) errors[name] = `${label} : valeur non autorisée.`;
  }
  return { values, errors, ok: Object.keys(errors).length === 0 };
}
