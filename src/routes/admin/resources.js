import { html } from '../../lib/html.js';
import { db } from '../../db.js';
import { pill } from '../../views/admin.js';
import { fcfa, STOCK_SQL } from '../../lib/shop.js';

const opt = (sql) => () => db.all(sql).map((r) => [r.id, r.name ?? r.title]);
const categoriesOpt = opt('SELECT id, name FROM categories ORDER BY sort_order, name');
const productsOpt = opt("SELECT id, name || CASE WHEN unit_label <> '' THEN ' — ' || unit_label ELSE '' END AS name FROM products WHERE kind = 'product' ORDER BY name");

const pub = (v) => (v ? pill('Publié', 'success') : pill('Masqué'));
const onOff = (v, a = 'Actif', b = 'Inactif') => (v ? pill(a, 'success') : pill(b));
const slugField = { name: 'slug', label: 'Adresse (slug)', type: 'text', max: 120, help: 'Laisser vide pour la générer automatiquement à partir du nom.', col: false };
const fk = (name, label, options) => ({ name, label, type: 'select', options, asInt: true });
const stockCell = (r) => {
  if (r.kind === 'pack') return `${r.available} lot(s)`;
  return r.stock <= 0 ? pill('Rupture', 'danger') : r.stock <= r.low_stock ? pill(`${r.stock} (bas)`, 'accent') : String(r.stock);
};

export const RESOURCES = [
  {
    key: 'products', path: 'produits', table: 'products', label: 'Produits', singular: 'produit', gender: 'm', slugFrom: 'name', uploads: 'products', titleField: 'name',
    search: ['p.name', 'p.brand', 'p.sku'], from: 'products p LEFT JOIN categories c ON c.id = p.category_id', select: `p.*, (${STOCK_SQL}) AS available, c.name AS category_name`, order: 'p.id DESC',
    publicUrl: (r) => (r.published ? `/produit/${r.slug}` : null),
    images: { table: 'product_images', fk: 'product_id', cover: 'image' },
    columns: [
      { label: 'Produit', get: (r) => r.name }, { label: 'Catégorie', get: (r) => r.category_name || '—' },
      { label: 'Prix', get: (r) => (r.promo_price != null ? html`<s class="muted">${fcfa(r.price)}</s> ${fcfa(r.promo_price)}` : fcfa(r.price)) },
      { label: 'Stock', get: stockCell }, { label: 'État', get: (r) => pub(r.published) },
    ],
    fields: [
      { name: 'name', label: 'Nom du produit', type: 'text', required: true, max: 160, wide: true }, slugField,
      { ...fk('category_id', 'Catégorie', categoriesOpt), group: 'Classement' },
      { name: 'brand', label: 'Marque', type: 'text', max: 80, group: 'Classement' },
      { name: 'unit_label', label: 'Conditionnement (ex. « 1 kg », « bouteille 1,5 L »)', type: 'text', max: 60, group: 'Classement' },
      { name: 'sku', label: 'Référence / code-barres', type: 'text', max: 60, group: 'Classement' },
      { name: 'description', label: 'Description', type: 'textarea', max: 2000, wide: true, rows: 4 },
      { name: 'price', label: 'Prix (FCFA)', type: 'int', required: true, minValue: 0, maxValue: 100000000, group: 'Prix et stock' },
      { name: 'promo_price', label: 'Prix promotionnel (FCFA, vide = pas de promotion)', type: 'int', minValue: 0, maxValue: 100000000, group: 'Prix et stock' },
      { name: 'promo_ends', label: 'Fin de la promotion (vide = sans limite)', type: 'date', group: 'Prix et stock' },
      { name: 'stock', label: 'Stock disponible', type: 'int', required: true, minValue: 0, maxValue: 1000000, default: 0, group: 'Prix et stock' },
      { name: 'low_stock', label: 'Alerte stock bas à partir de', type: 'int', minValue: 0, maxValue: 100000, default: 5, group: 'Prix et stock' },
      { name: 'image', label: 'Image principale (envoyée vers Cloudinary)', type: 'image', group: 'Visibilité' },
      { name: 'featured', label: 'Mettre en avant sur l’accueil', type: 'bool', group: 'Visibilité' },
      { name: 'published', label: 'Visible dans la boutique', type: 'bool', group: 'Visibilité', default: 1 },
    ],
    check: (v) => (v.promo_price != null && v.price != null && v.promo_price >= v.price ? { promo_price: 'Le prix promotionnel doit être inférieur au prix normal.' } : {}),
    beforeSave: (cols) => { cols.kind = 'product'; if (cols.low_stock == null) cols.low_stock = 5; if (cols.stock == null) cols.stock = 0; },
    where: "p.kind = 'product'",
  },
  {
    key: 'packs', path: 'packs', table: 'products', label: 'Packs', singular: 'pack', gender: 'm', slugFrom: 'name', uploads: 'packs', titleField: 'name',
    search: ['p.name'], from: 'products p LEFT JOIN categories c ON c.id = p.category_id', select: `p.*, (${STOCK_SQL}) AS available, c.name AS category_name`, order: 'p.id DESC',
    publicUrl: (r) => (r.published ? `/produit/${r.slug}` : null),
    columns: [
      { label: 'Pack', get: (r) => r.name },
      { label: 'Contenu', get: (r) => `${db.value('SELECT COUNT(*) FROM pack_items WHERE pack_id = ?', r.id)} article(s)` },
      { label: 'Prix', get: (r) => fcfa(r.promo_price != null ? r.promo_price : r.price) }, { label: 'Disponibles', get: (r) => `${r.available} lot(s)` }, { label: 'État', get: (r) => pub(r.published) },
    ],
    fields: [
      { name: 'name', label: 'Nom du pack (ex. « Pack Tabaski »)', type: 'text', required: true, max: 160, wide: true }, slugField,
      { name: 'description', label: 'Description', type: 'textarea', max: 2000, wide: true, rows: 3 },
      { name: 'items', label: 'Articles du pack — indiquez la quantité de chaque article inclus', type: 'qtymulti', options: productsOpt, table: 'pack_items', fk: 'pack_id', other: 'product_id', qty: 'qty', group: 'Contenu' },
      { name: 'price', label: 'Prix du pack (FCFA)', type: 'int', required: true, minValue: 0, maxValue: 100000000, group: 'Prix' },
      { name: 'promo_price', label: 'Prix promotionnel (FCFA)', type: 'int', minValue: 0, maxValue: 100000000, group: 'Prix' },
      { name: 'promo_ends', label: 'Fin de la promotion', type: 'date', group: 'Prix' },
      { name: 'image', label: 'Image du pack', type: 'image', group: 'Visibilité' },
      { name: 'featured', label: 'Mettre en avant sur l’accueil', type: 'bool', group: 'Visibilité' },
      { name: 'published', label: 'Visible dans la boutique', type: 'bool', group: 'Visibilité', default: 1 },
    ],
    check: (v) => (!Object.keys(v.items || {}).length ? { items: 'Ajoutez au moins un article (quantité ≥ 1).' } : {}),
    beforeSave: (cols) => { cols.kind = 'pack'; cols.stock = 0; },
    where: "p.kind = 'pack'",
  },
  {
    key: 'categories', path: 'categories', table: 'categories', label: 'Catégories', singular: 'catégorie', gender: 'f', slugFrom: 'name', uploads: 'categories', titleField: 'name',
    search: ['name'], order: 'sort_order, name',
    columns: [{ label: 'Catégorie', get: (r) => `${r.emoji} ${r.name}` }, { label: 'Produits', get: (r) => db.value('SELECT COUNT(*) FROM products WHERE category_id = ?', r.id) }, { label: 'Ordre', get: (r) => r.sort_order }, { label: 'État', get: (r) => pub(r.published) }],
    fields: [
      { name: 'name', label: 'Nom', type: 'text', required: true, max: 80 }, slugField,
      { name: 'emoji', label: 'Emoji (affiché si pas d’image)', type: 'text', max: 8, default: '🛒' },
      { name: 'sort_order', label: 'Ordre d’affichage', type: 'int', minValue: 1, maxValue: 9999, default: 100 },
      { name: 'image', label: 'Image (optionnelle)', type: 'image' },
      { name: 'published', label: 'Visible', type: 'bool', default: 1 },
    ],
  },
  {
    key: 'zones', path: 'zones-livraison', table: 'delivery_zones', label: 'Zones de livraison', singular: 'zone', gender: 'f', titleField: 'name', hasDemo: true,
    search: ['name'], order: 'sort_order, name',
    columns: [{ label: 'Zone', get: (r) => r.name }, { label: 'Frais', get: (r) => fcfa(r.fee) }, { label: 'Gratuit dès', get: (r) => (r.free_from != null ? fcfa(r.free_from) : '—') }, { label: 'Délai', get: (r) => r.eta_text || '—' }, { label: 'État', get: (r) => onOff(r.active) }],
    fields: [
      { name: 'name', label: 'Zone (quartier, commune, ville…)', type: 'text', required: true, max: 100, wide: true },
      { name: 'fee', label: 'Frais de livraison (FCFA)', type: 'int', required: true, minValue: 0, maxValue: 1000000, default: 1000 },
      { name: 'free_from', label: 'Livraison offerte dès (FCFA, vide = jamais)', type: 'int', minValue: 0, maxValue: 100000000 },
      { name: 'eta_text', label: 'Délai indicatif (ex. « 2 à 4 h »)', type: 'text', max: 60 },
      { name: 'sort_order', label: 'Ordre', type: 'int', minValue: 1, maxValue: 9999, default: 100 },
      { name: 'active', label: 'Zone desservie', type: 'bool', default: 1 },
    ],
  },
  {
    key: 'delivery_people', path: 'livreurs', table: 'delivery_people', label: 'Livreurs', singular: 'livreur', gender: 'm', titleField: 'name', hasDemo: false,
    search: ['name', 'phone'], order: 'name',
    columns: [{ label: 'Nom', get: (r) => r.name }, { label: 'Téléphone', get: (r) => r.phone || '—' }, { label: 'Véhicule', get: (r) => r.vehicle || '—' }, { label: 'En cours', get: (r) => db.value("SELECT COUNT(*) FROM orders WHERE delivery_person_id = ? AND status = 'out_for_delivery'", r.id) }, { label: 'État', get: (r) => onOff(r.active) }],
    fields: [
      { name: 'name', label: 'Nom complet', type: 'text', required: true, max: 100 },
      { name: 'phone', label: 'Téléphone', type: 'phone', max: 30 },
      { name: 'vehicle', label: 'Véhicule (moto, voiture…)', type: 'text', max: 60 },
      { name: 'active', label: 'En activité', type: 'bool', default: 1 },
    ],
  },
  {
    key: 'coupons', path: 'promotions', table: 'coupons', label: 'Codes promo', singular: 'code promo', gender: 'm', titleField: 'code',
    search: ['code'], order: 'id DESC',
    columns: [{ label: 'Code', get: (r) => r.code }, { label: 'Remise', get: (r) => (r.kind === 'percent' ? `${r.value} %` : fcfa(r.value)) }, { label: 'Panier min.', get: (r) => (r.min_order ? fcfa(r.min_order) : '—') }, { label: 'Utilisations', get: (r) => `${r.used}${r.max_uses != null ? ' / ' + r.max_uses : ''}` }, { label: 'État', get: (r) => onOff(r.active) }],
    fields: [
      { name: 'code', label: 'Code (ex. BIENVENUE10)', type: 'text', required: true, max: 30 },
      { name: 'kind', label: 'Type de remise', type: 'select', required: true, nullable: false, options: () => [['percent', 'Pourcentage (%)'], ['fixed', 'Montant fixe (FCFA)']], default: 'percent' },
      { name: 'value', label: 'Valeur (pourcentage ou FCFA)', type: 'int', required: true, minValue: 1, maxValue: 100000000 },
      { name: 'min_order', label: 'Panier minimum (FCFA)', type: 'int', minValue: 0, maxValue: 100000000, default: 0 },
      { name: 'ends_on', label: 'Valable jusqu’au (inclus)', type: 'date' },
      { name: 'max_uses', label: 'Nombre maximal d’utilisations (vide = illimité)', type: 'int', minValue: 1, maxValue: 10000000 },
      { name: 'active', label: 'Code actif', type: 'bool', default: 1 },
    ],
    check: (v, existing) => {
      const e = {};
      if (v.code && !/^[A-Za-z0-9_-]{3,30}$/.test(v.code)) e.code = 'Code : lettres, chiffres, tiret ou souligné (3 à 30 caractères).';
      else if (v.code && db.get('SELECT id FROM coupons WHERE code = ? AND id <> ?', v.code, existing?.id ?? 0)) e.code = 'Ce code existe déjà.';
      if (v.kind === 'percent' && v.value > 100) e.value = 'Un pourcentage ne peut pas dépasser 100.';
      return e;
    },
    beforeSave: (cols) => { if (cols.min_order == null) cols.min_order = 0; },
  },
];
