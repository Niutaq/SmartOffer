BEGIN;

-- Broader catalog search: optional exclude_terms so room/wall paint
-- does not surface floor/concrete hits. Keeps one RPC, no product hardcoding.

DROP FUNCTION IF EXISTS smartoffer_api.search_catalog(text[], text, text, integer, integer);

CREATE OR REPLACE FUNCTION smartoffer_api.search_catalog(
  terms text[] DEFAULT ARRAY[]::text[],
  exact_sku text DEFAULT NULL,
  required_application text DEFAULT NULL,
  max_price_cents integer DEFAULT NULL,
  match_limit integer DEFAULT 5,
  exclude_terms text[] DEFAULT ARRAY[]::text[]
)
RETURNS TABLE (
  sku varchar, nazwa text, opis text, cena numeric,
  application text, unit text, vat_basis_points integer
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
SET statement_timeout = '3s'
AS $function$
DECLARE
  query tsquery;
  excluded tsquery;
BEGIN
  IF terms IS NULL OR cardinality(terms) > 10 OR coalesce(array_ndims(terms), 1) <> 1
     OR EXISTS (SELECT 1 FROM unnest(terms) AS term WHERE term IS NULL OR term !~ '^[a-z0-9]{2,40}$')
     OR exclude_terms IS NULL
     OR cardinality(exclude_terms) > 10
     OR coalesce(array_ndims(exclude_terms), 1) <> 1
     OR EXISTS (SELECT 1 FROM unnest(exclude_terms) AS term WHERE term IS NULL OR term !~ '^[a-z0-9]{2,40}$')
     OR (exact_sku IS NOT NULL AND exact_sku !~ '^[A-Z0-9][A-Z0-9-]{1,39}$')
     OR (required_application IS NOT NULL AND required_application NOT IN ('indoor', 'outdoor'))
     OR (max_price_cents IS NOT NULL AND max_price_cents NOT BETWEEN 1 AND 100000000)
     OR match_limit IS NULL OR match_limit < 1
     OR (exact_sku IS NULL AND cardinality(terms) = 0) THEN
    RAISE EXCEPTION 'Invalid catalog criteria' USING ERRCODE = '22023';
  END IF;

  PERFORM smartoffer_private.consume_search_jwt();

  IF exact_sku IS NULL THEN
    SELECT CASE
      WHEN cardinality(terms) = 1 THEN plainto_tsquery('pg_catalog.simple', terms[1])
      ELSE to_tsquery(
        'pg_catalog.simple',
        (SELECT string_agg(plainto_tsquery('pg_catalog.simple', term)::text, ' & ')
         FROM unnest(terms) AS term)
      )
    END INTO query;

    IF cardinality(exclude_terms) > 0 THEN
      SELECT to_tsquery(
        'pg_catalog.simple',
        (SELECT string_agg(plainto_tsquery('pg_catalog.simple', term)::text, ' | ')
         FROM unnest(exclude_terms) AS term)
      ) INTO excluded;
    END IF;
  END IF;

  RETURN QUERY
  SELECT p.sku, p.nazwa_wyswietlana_sklep_b2b, p.opis_produktu_producent, p.cena_katalogowa,
         p.application, p.unit, p.vat_basis_points
  FROM public.products AS p
  WHERE p.nazwa_wyswietlana_sklep_b2b IS NOT NULL
    AND (required_application IS NULL OR p.application IN (required_application, 'both'))
    AND (max_price_cents IS NULL OR p.cena_katalogowa * 100 <= max_price_cents)
    AND (
      (exact_sku IS NOT NULL AND p.sku = exact_sku) OR
      (exact_sku IS NULL AND p.search_tsv @@ query
        AND (excluded IS NULL OR NOT (p.search_tsv @@ excluded)))
    )
  ORDER BY
    CASE WHEN exact_sku IS NULL THEN ts_rank_cd(p.search_tsv, query) ELSE 0 END DESC,
    p.sku COLLATE "C"
  LIMIT least(match_limit, 10);
END
$function$;

GRANT CREATE ON SCHEMA smartoffer_api TO smartoffer_search_executor;
ALTER FUNCTION smartoffer_api.search_catalog(text[], text, text, integer, integer, text[])
  OWNER TO smartoffer_search_executor;
REVOKE CREATE ON SCHEMA smartoffer_api FROM smartoffer_search_executor;
REVOKE ALL ON FUNCTION smartoffer_api.search_catalog(text[], text, text, integer, integer, text[])
  FROM PUBLIC, smartoffer_anon, smartoffer_authenticator, smartoffer_quote;
GRANT EXECUTE ON FUNCTION smartoffer_api.search_catalog(text[], text, text, integer, integer, text[])
  TO smartoffer_search;

NOTIFY pgrst, 'reload schema';

COMMIT;
