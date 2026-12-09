-- Normal local/advisor installs load PIM separately. CI needs deterministic
-- catalog rows, not a PIM export, in its own newly initialized database.
BEGIN;
INSERT INTO public.products
  (sku, nazwa_wyswietlana_sklep_b2b, opis_produktu_producent, cena_katalogowa,
   application, unit, vat_basis_points, purchase_price, internal_margin, supplier_internal_notes)
VALUES
  ('KL-001', 'Klej do płytek Ceramic W', 'Klej do płytek ceramicznych na ściany i podłogi we wnętrzach.', 37.50, 'indoor', 'worek', 2300, 20, 17.50, 'syntetyczna notatka wewnętrzna'),
  ('KL-002', 'Klej do płytek Balkon Flex', 'Klej do płytek na balkon i taras. Mrozoodporny, do gresu.', 54.90, 'outdoor', 'worek', 2300, 29, 25.90, 'syntetyczna notatka wewnętrzna'),
  ('KL-003', 'Klej do płytek Taras Pro', 'Klej do płytek na balkon i taras. Mrozoodporny dla dużych formatów.', 74.90, 'outdoor', 'worek', 2300, 40, 34.90, 'syntetyczna notatka wewnętrzna'),
  ('FU-001', 'Fuga balkonowa Szara', 'Elastyczna fuga do płytek na balkon i taras.', 34.00, 'outdoor', 'opak.', 2300, 19, 15, 'syntetyczna notatka wewnętrzna'),
  ('JV-701', 'JevFixture', 'Próbka testowa.', 10.00, 'indoor', 'worek', 2300, 5, 5, 'syntetyczna notatka wewnętrzna');

-- Don't consume tester-a/b's rate-limit buckets in the independent gate test.
INSERT INTO smartoffer_auth.accounts (username, password_hash, local_only)
SELECT 'tester-jev', password_hash, true FROM smartoffer_auth.accounts WHERE username = 'tester-a';
COMMIT;
