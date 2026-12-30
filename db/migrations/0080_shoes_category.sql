-- Empty category only: no products, prices or inventory are seeded.
-- Safe to replay; an existing merchant-created Shoes category is preserved.
INSERT INTO categories (id, name, slug, parent_id, sort_order, is_active, created_at, updated_at)
SELECT 'a2000000-0000-4000-8000-000000000006', 'Shoes', 'shoes', NULL,
       COALESCE((SELECT sort_order + 1 FROM categories WHERE slug = 'bags'), 6),
       1, datetime('now'), datetime('now')
WHERE NOT EXISTS (SELECT 1 FROM categories WHERE slug = 'shoes');
