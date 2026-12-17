-- Applied automatically by ensureSchema() in src/index.js (idempotent ALTERs).
ALTER TABLE products ADD COLUMN ship_far INTEGER DEFAULT 0;
ALTER TABLE products ADD COLUMN weight_gram INTEGER DEFAULT 500;
ALTER TABLE orders ADD COLUMN courier TEXT DEFAULT '';
ALTER TABLE orders ADD COLUMN shipping_address TEXT DEFAULT '';
ALTER TABLE orders ADD COLUMN tracking_no TEXT DEFAULT '';
ALTER TABLE orders ADD COLUMN ship_status TEXT DEFAULT '';
