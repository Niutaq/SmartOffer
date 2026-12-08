ALTER TABLE public.products
  ADD COLUMN purchase_price numeric(10,2),
  ADD COLUMN internal_margin numeric(10,2),
  ADD COLUMN supplier_internal_notes text;

INSERT INTO public.products
  (sku, nazwa_wyswietlana_sklep_b2b, opis_produktu_producent, cena_katalogowa,
   application, unit, vat_basis_points, purchase_price, internal_margin, supplier_internal_notes)
VALUES
  ('KL-001', 'Klej do płytek Ceramic W', 'Klej do płytek ceramicznych na ściany i podłogi we wnętrzach.', 37.50, 'indoor', 'worek', 2300, 20, 17.50, 'syntetyczna notatka wewnętrzna'),
  ('KL-002', 'Klej do płytek Balkon Flex', 'Klej do płytek na balkon i taras. Mrozoodporny, do gresu.', 54.90, 'outdoor', 'worek', 2300, 29, 25.90, 'syntetyczna notatka wewnętrzna'),
  ('KL-003', 'Klej do płytek Taras Pro', 'Klej do płytek na balkon i taras. Mrozoodporny dla dużych formatów.', 74.90, 'outdoor', 'worek', 2300, 40, 34.90, 'syntetyczna notatka wewnętrzna'),
  ('FU-001', 'Fuga balkonowa Szara', 'Elastyczna fuga do płytek na balkon i taras.', 34.00, 'outdoor', 'opak.', 2300, 19, 15, 'syntetyczna notatka wewnętrzna'),
  ('FA-001', 'Farba do ścian Mleczna Biel', 'Biała farba do ścian do malowania we wnętrzu.', 44.90, 'indoor', 'litr', 2300, 24, 20.90, 'syntetyczna notatka wewnętrzna'),
  ('FA-002', 'Farba elewacyjna Biała', 'Biała farba do elewacji, odporna na warunki pogodowe.', 79.00, 'outdoor', 'litr', 2300, 40, 39, 'syntetyczna notatka wewnętrzna'),
  ('GR-001', 'Grunt Uniwersalny', 'Grunt do przygotowania ścian i podłóg przed malowaniem.', 25.00, 'both', 'litr', 2300, 13, 12, 'syntetyczna notatka wewnętrzna'),
  ('PL-001', 'Płyta izolacyjna 50 mm', 'Płyta izolacyjna, grubość 50 mm.', 46.50, 'both', 'szt.', 2300, 25, 21.50, 'syntetyczna notatka wewnętrzna');
