CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders(phone, created_at);
CREATE INDEX IF NOT EXISTS idx_order_events_o ON order_events(order_id, id);
CREATE INDEX IF NOT EXISTS idx_products_sku ON products(sku) WHERE sku <> '';
CREATE INDEX IF NOT EXISTS idx_orders_pay ON orders(payment_status, status);
CREATE INDEX IF NOT EXISTS idx_products_pub ON products(published, kind, name);
