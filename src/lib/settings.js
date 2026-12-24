import { db } from '../db.js';

/** Paramètres modifiables depuis l'administration. */
export const SETTING_DEFS = [
  { key: 'site_name', group: 'Identité', label: 'Nom de la boutique', type: 'text', def: 'SunuMarket' },
  { key: 'slogan', group: 'Identité', label: 'Slogan', type: 'text', def: 'Vos courses livrées chez vous, partout à Dakar.' },
  { key: 'logo', group: 'Identité', label: 'Logo (JPG, PNG ou WEBP)', type: 'image', def: '' },
  { key: 'show_demo_banner', group: 'Identité', label: 'Afficher le bandeau « catalogue de démonstration »', type: 'bool', def: '0' },
  { key: 'phone', group: 'Contact', label: 'Téléphones (un numéro par ligne, 9 chiffres)', type: 'textarea', def: '77 918 60 43\n77 421 86 77\n76 289 40 42\n78 402 51 74' },
  { key: 'whatsapp', group: 'Contact', label: 'WhatsApp (format international, sans « + », ex. 221770000000)', type: 'text', def: '221779186043' },
  { key: 'email', group: 'Contact', label: 'E-mail', type: 'email', def: '' },
  { key: 'address', group: 'Contact', label: 'Adresse', type: 'textarea', def: 'HLM 3, côté boulangerie Baye Gaindé, derrière l’ancien Auchan, Villa n° 818' },
  { key: 'alert_phones', group: 'Contact', label: 'Alertes WhatsApp de nouvelle commande : numéros qui les reçoivent (un par ligne)', type: 'textarea', def: '77 918 60 43' },
  { key: 'hours', group: 'Contact', label: 'Horaires (ouverture et livraison)', type: 'text', def: 'Tous les jours, de 8 h à 23 h' },
  { key: 'facebook', group: 'Réseaux sociaux', label: 'Facebook (URL)', type: 'url', def: '' },
  { key: 'instagram', group: 'Réseaux sociaux', label: 'Instagram (URL)', type: 'url', def: '' },
  { key: 'tiktok', group: 'Réseaux sociaux', label: 'TikTok (URL)', type: 'url', def: '' },
  { key: 'min_order', group: 'Commande', label: 'Montant minimum de commande (FCFA, 0 = aucun)', type: 'int', def: '0' },
  { key: 'wave_number', group: 'Paiement', label: 'Numéro Wave pour recevoir les paiements', type: 'text', def: '' },
  { key: 'om_number', group: 'Paiement', label: 'Numéro Orange Money pour recevoir les paiements', type: 'text', def: '' },
  { key: 'wave_holder', group: 'Paiement', label: 'Nom du titulaire du compte Wave (affiché au client pour vérifier)', type: 'text', def: '' },
  { key: 'wave_link', group: 'Paiement', label: 'Lien de paiement Wave Business (facultatif, ex. https://pay.wave.com/m/M_sn_xxxx/c/sn/ : le montant est ajouté automatiquement)', type: 'url', def: '' },
  { key: 'om_link', group: 'Paiement', label: 'Lien de paiement Orange Money (facultatif, bouton « Payer avec Orange Money »)', type: 'url', def: '' },
  { key: 'om_holder', group: 'Paiement', label: 'Nom du titulaire du compte Orange Money', type: 'text', def: '' },
  { key: 'enable_cod', group: 'Paiement', label: 'Accepter le paiement à la livraison', type: 'bool', def: '1' },
  { key: 'enable_wave', group: 'Paiement', label: 'Accepter Wave (le client paie au numéro ci-dessus puis indique sa référence)', type: 'bool', def: '0' },
  { key: 'enable_om', group: 'Paiement', label: 'Accepter Orange Money (idem)', type: 'bool', def: '0' },
  { key: 'legal_notice', group: 'Pages légales', label: 'Mentions légales', type: 'richtext', def: '<p><em>À compléter : raison sociale, NINEA / RCCM, adresse, responsable de publication, hébergeur.</em></p>' },
  { key: 'terms', group: 'Pages légales', label: 'Conditions de vente et de livraison', type: 'richtext', def: '<h2>Commandes</h2><p>Les prix sont en francs CFA (FCFA), toutes taxes comprises. Une commande est confirmée par téléphone ou WhatsApp.</p><h2>Livraison</h2><p>Les frais de livraison dépendent de la zone choisie et sont indiqués avant la validation de la commande.</p><p><em>Texte à valider par la boutique.</em></p>' },
  { key: 'privacy_policy', group: 'Pages légales', label: 'Politique de confidentialité', type: 'richtext', def: '<p>Les informations saisies lors d’une commande (nom, téléphone, adresse) servent uniquement à traiter et livrer votre commande. Elles ne sont ni revendues ni cédées. Vous pouvez demander leur suppression en nous contactant.</p><p><em>Texte à valider par la boutique.</em></p>' },
];

const DEFAULTS = Object.fromEntries(SETTING_DEFS.map((d) => [d.key, d.def]));
let cache = null;

function load() {
  cache = { ...DEFAULTS };
  for (const row of db.all('SELECT key, value FROM site_settings')) if (row.key in DEFAULTS && (row.value !== '' || !DEFAULTS[row.key])) cache[row.key] = row.value;
  return cache;
}

export const getSettings = () => cache || load();
export const setting = (key) => getSettings()[key] ?? '';

export function saveSettings(values) {
  db.tx(() => {
    for (const [key, value] of Object.entries(values)) {
      if (!(key in DEFAULTS)) continue;
      db.run(
        `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        key, String(value ?? ''),
      );
    }
  });
  cache = null;
}

/** Numéros de contact saisis (un par ligne, ou séparés par « / », « , », « ; »). */
export function phoneList(s = getSettings()) { return parsePhones(s.phone); }
export function parsePhones(raw) {
  const out = [];
  for (const part of String(raw || '').split(/[\n,;/]+/)) {
    let d = part.replace(/\D/g, '');
    if (d.startsWith('221') && d.length === 12) d = d.slice(3);
    if (d.length === 9 && !out.some((o) => o.tel === d)) out.push({ tel: d, href: `tel:+221${d}`, show: d.replace(/(\d{2})(\d{3})(\d{2})(\d{2})/, '$1 $2 $3 $4') });
  }
  return out;
}
