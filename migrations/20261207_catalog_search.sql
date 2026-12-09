BEGIN;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS application text CHECK (application IN ('indoor', 'outdoor', 'both')),
  ADD COLUMN IF NOT EXISTS unit text CHECK (unit IS NULL OR char_length(unit) BETWEEN 1 AND 32),
  ADD COLUMN IF NOT EXISTS vat_basis_points integer CHECK (vat_basis_points BETWEEN 0 AND 10000);

GRANT SELECT (application, unit, vat_basis_points)
  ON public.products TO smartoffer_search_executor;

CREATE OR REPLACE FUNCTION smartoffer_api.search_catalog(
  terms text[] DEFAULT ARRAY[]::text[],
  exact_sku text DEFAULT NULL,
  required_application text DEFAULT NULL,
  max_price_cents integer DEFAULT NULL,
  match_limit integer DEFAULT 5
)
RETURNS TABLE (
  sku varchar, nazwa text, opis text, cena numeric,
  application text, unit text, vat_basis_points integer
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
SET statement_timeout = '2s'
AS $function$
BEGIN
  IF terms IS NULL OR cardinality(terms) > 10 OR coalesce(array_ndims(terms), 1) <> 1
     OR EXISTS (SELECT 1 FROM unnest(terms) AS term WHERE term IS NULL OR term !~ '^[a-z0-9]{2,40}$')
     OR (exact_sku IS NOT NULL AND exact_sku !~ '^[A-Z0-9][A-Z0-9-]{1,39}$')
     OR (required_application IS NOT NULL AND required_application NOT IN ('indoor', 'outdoor'))
     OR (max_price_cents IS NOT NULL AND max_price_cents NOT BETWEEN 1 AND 100000000)
     OR match_limit IS NULL OR match_limit < 1
     OR (exact_sku IS NULL AND cardinality(terms) = 0) THEN
    RAISE EXCEPTION 'Invalid catalog criteria' USING ERRCODE = '22023';
  END IF;

  PERFORM smartoffer_private.consume_search_jwt();

  RETURN QUERY
  SELECT p.sku, p.nazwa_wyswietlana_sklep_b2b, p.opis_produktu_producent, p.cena_katalogowa,
         p.application, p.unit, p.vat_basis_points
  FROM public.products AS p
  CROSS JOIN LATERAL (
    SELECT to_tsvector('pg_catalog.simple', translate(lower(coalesce(p.nazwa_wyswietlana_sklep_b2b, '')),
      'ąćęłńóśźż', 'acelnoszz')) AS name_tokens,
      to_tsvector('pg_catalog.simple', translate(lower(coalesce(p.opis_produktu_producent, '')),
      'ąćęłńóśźż', 'acelnoszz')) AS description_tokens
  ) AS document
  WHERE p.nazwa_wyswietlana_sklep_b2b IS NOT NULL
    AND (required_application IS NULL OR p.application IN (required_application, 'both'))
    AND (max_price_cents IS NULL OR p.cena_katalogowa * 100 <= max_price_cents)
    AND ((exact_sku IS NOT NULL AND p.sku = exact_sku) OR
         (exact_sku IS NULL AND NOT EXISTS (
           SELECT 1 FROM unnest(terms) AS term
           WHERE NOT ((document.name_tokens || document.description_tokens) @@ plainto_tsquery('pg_catalog.simple', term))
         )))
  ORDER BY (SELECT count(*) FROM unnest(terms) AS term
            WHERE document.name_tokens @@ plainto_tsquery('pg_catalog.simple', term)) DESC,
           p.sku COLLATE "C"
  LIMIT least(match_limit, 10);
END
$function$;

GRANT CREATE ON SCHEMA smartoffer_api TO smartoffer_search_executor;
ALTER FUNCTION smartoffer_api.search_catalog(text[], text, text, integer, integer)
  OWNER TO smartoffer_search_executor;
REVOKE CREATE ON SCHEMA smartoffer_api FROM smartoffer_search_executor;
REVOKE ALL ON FUNCTION smartoffer_api.search_catalog(text[], text, text, integer, integer)
  FROM PUBLIC, smartoffer_anon, smartoffer_authenticator, smartoffer_quote;
GRANT EXECUTE ON FUNCTION smartoffer_api.search_catalog(text[], text, text, integer, integer)
  TO smartoffer_search;

COMMIT;
