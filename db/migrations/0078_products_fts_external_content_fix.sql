-- 0078 — products_fts external-content consistency fix (2026-12-28 incident)
--
-- products_fts was created (0012) as an external-content FTS5 table
-- (content='products') declaring the columns name/description/category/tags.
-- The products table has no `category` or `tags` columns (it carries
-- category_id; tags were never shipped). Any query against products_fts —
-- including SELECT * used by the D1 backup dump and every MATCH search —
-- therefore failed with "no such column: T.category" once the runtime's
-- SQLite began validating the content lookup. Production impact on
-- 2026-12-28: /api/search returned 500 and the hourly D1 backup failed on
-- every tick since 06:00 UTC (fail-on-skip correctly refused partial dumps).
--
-- Rebuild the virtual table with declared columns that exactly match the
-- products content table, and rebuild the token index from live rows.

DROP TRIGGER IF EXISTS products_fts_ai;
DROP TRIGGER IF EXISTS products_fts_ad;
DROP TRIGGER IF EXISTS products_fts_au;
DROP TABLE IF EXISTS products_fts;

CREATE VIRTUAL TABLE products_fts USING fts5(
  name,
  description,
  category_id,
  tokenize="porter unicode61",
  content='products',
  content_rowid='rowid'
);

-- Triggers keep the index in sync; every referenced column exists on products.
CREATE TRIGGER products_fts_ai AFTER INSERT ON products BEGIN
  INSERT INTO products_fts(rowid, name, description, category_id)
  VALUES (new.rowid, new.name, COALESCE(new.description, ''), new.category_id);
END;

CREATE TRIGGER products_fts_ad AFTER DELETE ON products BEGIN
  INSERT INTO products_fts(products_fts, rowid, name, description, category_id)
  VALUES ('delete', old.rowid, old.name, COALESCE(old.description, ''), old.category_id);
END;

CREATE TRIGGER products_fts_au AFTER UPDATE ON products BEGIN
  INSERT INTO products_fts(products_fts, rowid, name, description, category_id)
  VALUES ('delete', old.rowid, old.name, COALESCE(old.description, ''), old.category_id);
  INSERT INTO products_fts(rowid, name, description, category_id)
  VALUES (new.rowid, new.name, COALESCE(new.description, ''), new.category_id);
END;

-- Rebuild the token index from live products.
INSERT INTO products_fts(rowid, name, description, category_id)
SELECT rowid, name, COALESCE(description, ''), category_id
FROM products;

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
VALUES ('0078_products_fts_external_content_fix', '2026-12-28 09:10:00');
