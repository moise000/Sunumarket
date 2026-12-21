-- SunuMarket — schéma initial. Montants en FCFA (entiers). Dates UTC (datetime('now')).


-- ───────────── Administration & sécurité ─────────────
CREATE TABLE admins (
  id            INTEGER PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin','editor')),
  active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  last_login_at TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- L'identifiant de session stocké est le SHA-256 du jeton du cookie (jamais le jeton lui-même).
CREATE TABLE admin_sessions (
  id           TEXT PRIMARY KEY,
  admin_id     INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  csrf_token   TEXT NOT NULL,
  ip           TEXT,
  user_agent   TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at   TEXT NOT NULL
);
CREATE INDEX idx_admin_sessions_admin ON admin_sessions(admin_id);
CREATE INDEX idx_admin_sessions_expires ON admin_sessions(expires_at);

-- Limitation de débit (connexion admin, formulaires publics).
CREATE TABLE rate_events (
  id         INTEGER PRIMARY KEY,
  bucket     TEXT NOT NULL,
  created_at INTEGER NOT NULL  -- epoch ms
);
CREATE INDEX idx_rate_events_bucket ON rate_events(bucket, created_at);

CREATE TABLE site_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Notifications internes (cloche de l'administration) + journal des e-mails sortants.
CREATE TABLE notifications (
  id         INTEGER PRIMARY KEY,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  link       TEXT NOT NULL DEFAULT '',
  is_read    INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_notifications_read ON notifications(is_read, created_at);

-- Statistiques : aucun identifiant personnel. « visitor » = hachage quotidien salé (IP + navigateur).
CREATE TABLE page_views (
  id          INTEGER PRIMARY KEY,
  path        TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT '',
  entity_id   INTEGER,
  visitor     TEXT NOT NULL,
  day         TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_page_views_day ON page_views(day);
CREATE INDEX idx_page_views_entity ON page_views(entity_type, entity_id);

-- Événements métier comptabilisés (téléchargements, contributions, inscriptions…).
CREATE TABLE stat_events (
  id          INTEGER PRIMARY KEY,
  type        TEXT NOT NULL,
  entity_id   INTEGER,
  day         TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_stat_events_type_day ON stat_events(type, day);

-- ───────────── Catalogue ─────────────
CREATE TABLE categories (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  slug       TEXT NOT NULL UNIQUE,
  emoji      TEXT NOT NULL DEFAULT '🛒',
  image      TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 100,
  published  INTEGER NOT NULL DEFAULT 1 CHECK (published IN (0,1)),
  is_demo    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- kind = 'product' (article) ou 'pack' (lot composé d'articles, voir pack_items).
CREATE TABLE products (
  id          INTEGER PRIMARY KEY,
  kind        TEXT NOT NULL DEFAULT 'product' CHECK (kind IN ('product','pack')),
  name        TEXT NOT NULL,
  slug        TEXT NOT NULL UNIQUE,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  brand       TEXT NOT NULL DEFAULT '',
  unit_label  TEXT NOT NULL DEFAULT '',       -- « 1 kg », « bouteille 1,5 L »…
  description TEXT NOT NULL DEFAULT '',
  price       INTEGER NOT NULL CHECK (price >= 0),
  promo_price INTEGER CHECK (promo_price IS NULL OR promo_price >= 0),
  promo_ends  TEXT,                            -- date ISO (incluse), vide = sans fin
  stock       INTEGER NOT NULL DEFAULT 0,      -- ignoré pour un pack (calculé)
  low_stock   INTEGER NOT NULL DEFAULT 5,
  sku         TEXT NOT NULL DEFAULT '',
  image       TEXT NOT NULL DEFAULT '',
  featured    INTEGER NOT NULL DEFAULT 0 CHECK (featured IN (0,1)),
  published   INTEGER NOT NULL DEFAULT 1 CHECK (published IN (0,1)),
  is_demo     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_products_cat ON products(category_id, published);
CREATE INDEX idx_products_kind ON products(kind, published);

CREATE TABLE product_images (
  id         INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  path       TEXT NOT NULL,
  caption    TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 100
);
CREATE INDEX idx_product_images_p ON product_images(product_id, sort_order);

CREATE TABLE pack_items (
  pack_id    INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  qty        INTEGER NOT NULL DEFAULT 1 CHECK (qty >= 1),
  PRIMARY KEY (pack_id, product_id)
);

-- ───────────── Livraison & promotions ─────────────
CREATE TABLE delivery_zones (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  fee        INTEGER NOT NULL DEFAULT 0 CHECK (fee >= 0),
  free_from  INTEGER CHECK (free_from IS NULL OR free_from >= 0),  -- livraison gratuite dès ce montant
  eta_text   TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 100,
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  is_demo    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE delivery_people (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  phone      TEXT NOT NULL DEFAULT '',
  vehicle    TEXT NOT NULL DEFAULT '',
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE coupons (
  id         INTEGER PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind       TEXT NOT NULL DEFAULT 'percent' CHECK (kind IN ('percent','fixed')),
  value      INTEGER NOT NULL CHECK (value > 0),
  min_order  INTEGER NOT NULL DEFAULT 0,
  ends_on    TEXT,
  max_uses   INTEGER,
  used       INTEGER NOT NULL DEFAULT 0,
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  is_demo    INTEGER NOT NULL DEFAULT 0
);

-- ───────────── Commandes ─────────────
CREATE TABLE orders (
  id               INTEGER PRIMARY KEY,
  code             TEXT NOT NULL UNIQUE,
  status           TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','confirmed','preparing','out_for_delivery','delivered','cancelled')),
  customer_name    TEXT NOT NULL,
  phone            TEXT NOT NULL,
  email            TEXT NOT NULL DEFAULT '',
  address          TEXT NOT NULL,
  landmark         TEXT NOT NULL DEFAULT '',
  zone_id          INTEGER REFERENCES delivery_zones(id) ON DELETE SET NULL,
  zone_name        TEXT NOT NULL DEFAULT '',
  delivery_fee     INTEGER NOT NULL DEFAULT 0,
  subtotal         INTEGER NOT NULL,
  discount         INTEGER NOT NULL DEFAULT 0,
  coupon_code      TEXT NOT NULL DEFAULT '',
  total            INTEGER NOT NULL,
  payment_method   TEXT NOT NULL DEFAULT 'cod' CHECK (payment_method IN ('cod','wave','orange_money')),
  payment_status   TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending','paid','refunded')),
  payment_ref      TEXT NOT NULL DEFAULT '',
  note             TEXT NOT NULL DEFAULT '',
  delivery_person_id INTEGER REFERENCES delivery_people(id) ON DELETE SET NULL,
  is_demo          INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_orders_status ON orders(status, created_at);
CREATE INDEX idx_orders_phone ON orders(phone);

CREATE TABLE order_items (
  id         INTEGER PRIMARY KEY,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  name       TEXT NOT NULL,
  unit_label TEXT NOT NULL DEFAULT '',
  unit_price INTEGER NOT NULL,
  qty        INTEGER NOT NULL CHECK (qty >= 1),
  line_total INTEGER NOT NULL
);
CREATE INDEX idx_order_items_o ON order_items(order_id);

CREATE TABLE order_events (
  id         INTEGER PRIMARY KEY,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status     TEXT NOT NULL,
  note       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_order_events_o ON order_events(order_id);

CREATE TABLE stock_movements (
  id         INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  delta      INTEGER NOT NULL,
  reason     TEXT NOT NULL,
  order_id   INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_stock_mov_p ON stock_movements(product_id, created_at);

CREATE TABLE contact_messages (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  phone      TEXT NOT NULL DEFAULT '',
  email      TEXT NOT NULL DEFAULT '',
  message    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','done')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
