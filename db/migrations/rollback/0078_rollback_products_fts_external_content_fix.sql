-- Rollback 0078 — restore the pre-fix products_fts shape (0012 definition).
-- NOTE: this intentionally recreates the ORIGINAL external-content mapping
-- (declared category/tags columns that do not exist on products). It exists
-- only to satisfy the migration-rollback discipline; restoring it re-creates
-- the "no such column: T.category" failure on every products_fts query.

DROP TRIGGER IF EXISTS products_fts_ai;
DROP TRIGGER IF EXISTS products_fts_ad;
DROP TRIGGER IF EXISTS products_fts_au;
DROP TABLE IF EXISTS products_fts;

CREATE VIRTUAL TABLE products_fts USING fts5(
  name,
  description,
  category,
  tags,
  content='products',
  content_rowid='rowid',
  tokenize="porter unicode61"
);

CREATE TRIGGER products_fts_ai AFTER INSERT ON products BEGIN
  INSERT INTO products_fts(rowid, name, description, category, tags)
  VALUES (new.rowid, new.name, COALESCE(new.description, ''), new.category_id, '');
END;

CREATE TRIGGER products_fts_ad AFTER DELETE ON products BEGIN
  INSERT INTO products_fts(products_fts, rowid, name, description, category, tags)
  VALUES ('delete', old.rowid, old.name, COALESCE(old.description, ''), old.category_id, '');
END;

CREATE TRIGGER products_fts_au AFTER UPDATE ON products BEGIN
  INSERT INTO products_fts(products_fts, rowid, name, description, category, tags)
  VALUES ('delete', old.rowid, old.name, COALESCE(old.description, ''), old.category_id, '');
  INSERT INTO products_fts(rowid, name, description, category, tags)
  VALUES (new.rowid, new.name, COALESCE(new.description, ''), new.category_id, '');
END;

INSERT INTO products_fts(rowid, name, description, category, tags)
SELECT rowid, name, COALESCE(description, ''), category_id, ''
FROM products;

DELETE FROM schema_migrations WHERE version = '0078_products_fts_external_content_fix';
