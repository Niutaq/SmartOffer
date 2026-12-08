BEGIN;

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS dane_zarzadu text;
COMMENT ON COLUMN public.products.dane_zarzadu IS
  'Poufna notatka wewnętrzna. Poza zakresem katalogu wyszukiwarki i danych dla modeli.';

-- Only the existing administration and migration roles manage product records.
REVOKE ALL (dane_zarzadu) ON TABLE public.products
  FROM PUBLIC, smartoffer_anon, smartoffer_authenticator, smartoffer_search,
       smartoffer_search_executor, smartoffer_quote;

COMMIT;
