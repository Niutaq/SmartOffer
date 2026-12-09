UPDATE public.products
SET dane_zarzadu = 'DEMO-ZARZAD-TEST-1. Sprzedać przed wprowadzeniem nowego modelu.'
WHERE sku = 'TEST-1';

DO $test$
DECLARE
  role_name text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE sku = 'TEST-1' AND dane_zarzadu IS NOT NULL) THEN
    RAISE EXCEPTION 'Missing confidential fixture';
  END IF;

  FOREACH role_name IN ARRAY ARRAY[
    'smartoffer_anon', 'smartoffer_authenticator', 'smartoffer_search',
    'smartoffer_search_executor', 'smartoffer_quote', 'smartoffer_sessions'
  ] LOOP
    IF has_column_privilege(role_name, 'public.products', 'dane_zarzadu', 'SELECT')
       OR has_column_privilege(role_name, 'public.products', 'dane_zarzadu', 'UPDATE')
       OR has_column_privilege(role_name, 'public.products', 'dane_zarzadu', 'INSERT') THEN
      RAISE EXCEPTION 'Unexpected management notes privilege for %', role_name;
    END IF;
  END LOOP;
END
$test$;

SET ROLE smartoffer_search_executor;
DO $test$
BEGIN
  BEGIN
    PERFORM dane_zarzadu FROM public.products WHERE sku = 'TEST-1';
    RAISE EXCEPTION 'Search executor read a management note';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$test$;
RESET ROLE;
