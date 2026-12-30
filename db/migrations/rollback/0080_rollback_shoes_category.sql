-- Remove only the category created by this migration, and only while unused.
-- Once products or child categories reference it, retain it for data integrity.
DELETE FROM categories
WHERE id = 'a2000000-0000-4000-8000-000000000006' AND slug = 'shoes'
  AND NOT EXISTS (SELECT 1 FROM products WHERE category_id = categories.id)
  AND NOT EXISTS (SELECT 1 FROM categories child WHERE child.parent_id = categories.id);
