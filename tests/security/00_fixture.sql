CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE public.products (
  sku varchar(100) PRIMARY KEY,
  nazwa_wyswietlana_sklep_b2b text,
  opis_produktu_producent text,
  cena_katalogowa numeric(10, 2),
  attributes jsonb,
  embedding public.vector(1536),
  purchase_price numeric(10, 2),
  internal_margin numeric(8, 4),
  supplier_internal_notes text,
  customer_private_data text
);

CREATE TABLE public.product_secrets (
  sku varchar(100) PRIMARY KEY,
  purchase_price numeric(10, 2),
  internal_margin numeric(8, 4),
  supplier_internal_notes text,
  customer_private_data text
);

CREATE ROLE smartoffer_fixture_legacy NOLOGIN;
GRANT SELECT (purchase_price) ON public.products TO smartoffer_fixture_legacy;

INSERT INTO public.products (
  sku, nazwa_wyswietlana_sklep_b2b, opis_produktu_producent,
  cena_katalogowa, attributes, embedding, purchase_price, internal_margin,
  supplier_internal_notes, customer_private_data
)
SELECT
  'TEST-' || product_no,
  'Syntetyczny produkt ' || product_no,
  'Opis testowy bez danych rzeczywistych',
  product_no * 10,
  jsonb_build_object('synthetic', true),
  ('[' || product_no || ',' || array_to_string(array_fill(0::real, ARRAY[1535]), ',') || ']')::public.vector(1536),
  product_no,
  0.42,
  'synthetic supplier note',
  'synthetic customer private value'
FROM generate_series(1, 12) AS series(product_no);

INSERT INTO public.product_secrets
SELECT sku, purchase_price, internal_margin, supplier_internal_notes, customer_private_data
FROM public.products;

-- These deliberately overexposed legacy functions verify the migration closes
-- default PUBLIC EXECUTE and role grants, including a SECURITY DEFINER RPC.
CREATE SCHEMA smartoffer_api;

CREATE FUNCTION smartoffer_api.dump_private()
RETURNS TABLE (sku varchar, purchase_price numeric, internal_margin numeric)
LANGUAGE sql
SECURITY DEFINER
AS $$
  SELECT product.sku, product.purchase_price, product.internal_margin
  FROM public.products AS product
$$;

CREATE FUNCTION public.match_products(public.vector(1536), integer DEFAULT 5)
RETURNS TABLE (sku varchar, nazwa text, opis text, cena numeric, podobienstwo double precision)
LANGUAGE sql
AS $$ SELECT NULL::varchar, NULL::text, NULL::text, NULL::numeric, NULL::double precision WHERE false $$;
