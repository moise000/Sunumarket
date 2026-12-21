/**
 * Catalogue de démonstration, clairement FICTIF (is_demo = 1) : catégories, produits, packs, zones, code promo.
 * Les prix sont indicatifs. Tout est modifiable ou supprimable depuis Paramètres > « Supprimer les contenus de démonstration ».
 * Aucune image n'est fournie : l'emoji du rayon sert de visuel jusqu'à l'envoi des vraies photos (Cloudinary).
 */
import { db, migrate, closeDb } from '../src/db.js';
import { slugify } from '../src/lib/html.js';

const CATS = [
  ['Riz, céréales et pâtes', '🍚'], ['Huiles, sucre et épicerie', '🫒'], ['Fruits et légumes', '🥬'], ['Viandes, poissons et œufs', '🍗'],
  ['Produits laitiers', '🥛'], ['Boissons', '🥤'], ['Boulangerie et petit-déjeuner', '🥖'], ['Hygiène et entretien', '🧼'],
];
// [catégorie, nom, marque, conditionnement, prix, prix promo, stock, mis en avant]
const PRODUCTS = [
  [0, 'Riz brisé parfumé', '', 'Sac 5 kg', 3250, 2990, 120, 1], [0, 'Riz brisé ordinaire', '', 'Sac 25 kg', 13500, null, 60, 0], [0, 'Riz entier', '', 'Sac 5 kg', 3900, null, 80, 0],
  [0, 'Spaghetti', 'Panzani', 'Paquet 500 g', 650, null, 150, 0], [0, 'Macaroni', 'Panzani', 'Paquet 500 g', 650, 575, 140, 0], [0, 'Couscous de mil', '', 'Sachet 1 kg', 1200, null, 70, 0],
  [0, 'Farine de blé', '', 'Sachet 1 kg', 750, null, 90, 0], [0, 'Semoule fine', '', 'Sachet 1 kg', 900, null, 50, 0],
  [1, 'Huile végétale', '', 'Bouteille 5 L', 7500, 6900, 90, 1], [1, 'Huile végétale', '', 'Bouteille 1 L', 1650, null, 200, 0], [1, 'Sucre en poudre', '', 'Sachet 1 kg', 750, null, 220, 1],
  [1, 'Sucre en morceaux', '', 'Boîte 1 kg', 1050, null, 60, 0], [1, 'Concentré de tomate', '', 'Boîte 400 g', 700, null, 130, 0], [1, 'Cube de bouillon', 'Maggi', 'Boîte de 100', 1500, null, 100, 1],
  [1, 'Sel fin', '', 'Sachet 1 kg', 300, null, 180, 0], [1, 'Moutarde', '', 'Pot 200 g', 850, null, 40, 0], [1, 'Sardines à l’huile', '', 'Boîte 125 g', 500, 450, 300, 0], [1, 'Lentilles', '', 'Sachet 1 kg', 1100, null, 3, 0],
  [2, 'Oignons', '', '1 kg', 600, null, 80, 1], [2, 'Pommes de terre', '', '1 kg', 700, null, 70, 0], [2, 'Tomates', '', '1 kg', 800, null, 40, 0], [2, 'Carottes', '', '1 kg', 650, null, 45, 0],
  [2, 'Citrons', '', 'Sachet 500 g', 500, null, 60, 0], [2, 'Bananes', '', '1 kg', 900, null, 35, 0], [2, 'Mangues (en saison)', '', '1 kg', 1000, 850, 30, 0],
  [3, 'Poulet entier', '', 'Pièce ~1,2 kg', 3500, null, 25, 1], [3, 'Œufs', '', 'Plateau de 30', 2400, 2200, 50, 1], [3, 'Poisson thiof frais', '', '1 kg', 5500, null, 12, 0], [3, 'Viande de bœuf à bouillir', '', '1 kg', 4500, null, 18, 0],
  [4, 'Lait en poudre', 'Gloria', 'Boîte 400 g', 2300, null, 90, 1], [4, 'Lait UHT demi-écrémé', '', 'Brique 1 L', 850, null, 160, 0], [4, 'Yaourt nature', '', 'Pot 500 g', 700, null, 40, 0], [4, 'Beurre', '', 'Plaquette 250 g', 1600, null, 35, 0],
  [5, 'Eau minérale', '', 'Pack 6 × 1,5 L', 1500, null, 100, 0], [5, 'Jus de bissap', '', 'Bouteille 1 L', 1000, null, 60, 1], [5, 'Jus de bouye', '', 'Bouteille 1 L', 1200, null, 45, 0], [5, 'Boisson gazeuse', '', 'Pack 6 × 33 cl', 1800, 1600, 80, 0], [5, 'Thé vert', '', 'Boîte 100 g', 1100, null, 70, 1],
  [6, 'Pain de mie', '', 'Paquet', 900, null, 30, 0], [6, 'Café soluble', '', 'Pot 200 g', 3200, null, 40, 0], [6, 'Chocolat en poudre', '', 'Boîte 400 g', 2800, 2500, 45, 0], [6, 'Confiture de fraise', '', 'Pot 370 g', 1300, null, 35, 0], [6, 'Biscuits secs', '', 'Paquet', 600, null, 120, 0],
  [7, 'Savon de ménage', '', 'Barre 400 g', 450, null, 150, 0], [7, 'Lessive en poudre', '', 'Sachet 2 kg', 2900, 2600, 60, 1], [7, 'Eau de Javel', '', 'Bouteille 1 L', 600, null, 90, 0], [7, 'Papier toilette', '', 'Lot de 12', 2200, null, 70, 0], [7, 'Dentifrice', '', 'Tube 100 ml', 900, null, 100, 0],
];
const PACKS = [
  ['Pack Famille — le mois', 'Les essentiels pour nourrir toute la famille pendant un mois.', 39500, 36900, [['Riz brisé parfumé', 2], ['Huile végétale', 1, 'Bouteille 5 L'], ['Sucre en poudre', 4], ['Concentré de tomate', 3], ['Lait en poudre', 2], ['Oignons', 3]]],
  ['Pack Petit-déjeuner', 'Tout pour bien démarrer la journée.', 9800, null, [['Lait en poudre', 1], ['Café soluble', 1], ['Chocolat en poudre', 1], ['Confiture de fraise', 1], ['Biscuits secs', 2]]],
  ['Pack Entretien maison', 'Une maison propre sans se ruiner.', 7400, 6900, [['Lessive en poudre', 1], ['Savon de ménage', 3], ['Eau de Javel', 2], ['Papier toilette', 1]]],
];
const ZONES = [
  ['Dakar-Plateau, Médina, Gueule Tapée', 1000, 25000, '2 à 3 h', 1], ['Fann, Point E, Mermoz, Sacré-Cœur', 1500, 30000, '2 à 3 h', 2], ['Ouakam, Ngor, Yoff, Almadies', 2000, 35000, '2 à 4 h', 3],
  ['Parcelles Assainies, Grand-Yoff, HLM', 1500, 30000, '2 à 4 h', 4], ['Pikine, Guédiawaye', 2000, 35000, '3 à 5 h', 5], ['Rufisque, Bargny', 3000, 45000, '4 à 6 h', 6],
];

export function seed() {
  migrate({ quiet: true });
  if (db.value("SELECT COUNT(*) FROM site_settings WHERE key = 'demo_seeded'")) return;
  db.tx(() => {
    const catId = CATS.map(([name, emoji], i) => db.run('INSERT INTO categories (name, slug, emoji, sort_order, is_demo) VALUES (?,?,?,?,1)', name, slugify(name), emoji, i + 1).id);
    const slugs = new Set(); const byName = new Map();
    for (const [c, name, brand, unit, price, promo, stock, feat] of PRODUCTS) {
      let slug = slugify(`${name} ${unit}`); let n = 2; while (slugs.has(slug)) slug = `${slugify(`${name} ${unit}`)}-${n++}`; slugs.add(slug);
      const id = db.run('INSERT INTO products (name, slug, category_id, brand, unit_label, price, promo_price, stock, featured, is_demo) VALUES (?,?,?,?,?,?,?,?,?,1)', name, slug, catId[c], brand, unit, price, promo, stock, feat).id;
      byName.set(`${name}|${unit}`, id); if (!byName.has(name)) byName.set(name, id);
    }
    for (const [name, description, price, promo, items] of PACKS) {
      const id = db.run("INSERT INTO products (kind, name, slug, description, price, promo_price, featured, is_demo) VALUES ('pack',?,?,?,?,?,1,1)", name, slugify(name), description, price, promo).id;
      for (const [n, qty, unit] of items) { const pid = unit ? byName.get(`${n}|${unit}`) : byName.get(n); if (pid) db.run('INSERT OR REPLACE INTO pack_items (pack_id, product_id, qty) VALUES (?,?,?)', id, pid, qty); }
    }
    for (const [name, fee, free, eta, order] of ZONES) db.run('INSERT INTO delivery_zones (name, fee, free_from, eta_text, sort_order, is_demo) VALUES (?,?,?,?,?,1)', name, fee, free, eta, order);
    db.run("INSERT INTO coupons (code, kind, value, min_order, is_demo) VALUES ('BIENVENUE10', 'percent', 10, 10000, 1)");
    db.run("INSERT OR REPLACE INTO site_settings (key,value) VALUES ('demo_seeded','1')");
    db.run("INSERT OR REPLACE INTO site_settings (key,value) VALUES ('show_demo_banner','1')");
  });
}

if (import.meta.url === `file://${process.argv[1]}`) { seed(); console.log('Catalogue de démonstration chargé.'); closeDb(); }
