-- Contact details supplied from the store's Facebook page.
INSERT INTO site_settings (key, value, type, label, description, group_name, sort_order, created_at, updated_at)
VALUES
  ('store.address', 'Shop 10 (Ground Floor), A.K Famous Tower, 41 Rankin Street, Wari, Dhaka-1203, Bangladesh [Aarong Building]', 'textarea', 'Store Address', 'Physical store location', 'Store', 3, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('store.phone', '+8801968551989', 'phone', 'Store Phone', 'Customer service phone number', 'Store', 4, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('store.email', 'zabirboutiques@gmail.com', 'email', 'Store Email', 'Customer service email address', 'Store', 5, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('store.social_whatsapp', 'https://wa.me/8801985516000', 'url', 'WhatsApp URL', 'WhatsApp contact link', 'Store', 9, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;
