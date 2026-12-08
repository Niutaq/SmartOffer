-- P1 least-privilege roles for the schema currently declared by setup.sql.
-- Run once as a trusted bootstrap administrator, after backup and schema review.
-- This migration deliberately aborts if the deployed PIM differs from the
-- reviewed column allowlist. It contains no passwords or production secrets.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.products') IS NULL THEN
    RAISE EXCEPTION 'P1 migration requires public.products from the reviewed PIM schema';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'sku'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'nazwa_wyswietlana_sklep_b2b'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'opis_produktu_producent'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'cena_katalogowa'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'embedding'
  ) THEN
    RAISE EXCEPTION 'P1 migration refused: public.products does not match the reviewed setup.sql allowlist';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_attribute AS attribute
    WHERE attribute.attrelid = 'public.products'::regclass
      AND attribute.attname = 'embedding'
      AND NOT attribute.attisdropped
      AND format_type(attribute.atttypid, attribute.atttypmod) = 'vector(1536)'
  ) THEN
    RAISE EXCEPTION 'P1 migration refused: products.embedding is not the reviewed vector(1536) type';
  END IF;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smartoffer_admin') THEN
    EXECUTE 'CREATE ROLE smartoffer_admin';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smartoffer_migrator') THEN
    EXECUTE 'CREATE ROLE smartoffer_migrator';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smartoffer_authenticator') THEN
    EXECUTE 'CREATE ROLE smartoffer_authenticator';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smartoffer_anon') THEN
    EXECUTE 'CREATE ROLE smartoffer_anon';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smartoffer_search') THEN
    EXECUTE 'CREATE ROLE smartoffer_search';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smartoffer_search_executor') THEN
    EXECUTE 'CREATE ROLE smartoffer_search_executor';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smartoffer_quote') THEN
    EXECUTE 'CREATE ROLE smartoffer_quote';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smartoffer_migrator_login') THEN
    EXECUTE 'CREATE ROLE smartoffer_migrator_login';
  END IF;
END
$$;

ALTER ROLE smartoffer_admin
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
ALTER ROLE smartoffer_migrator
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
ALTER ROLE smartoffer_authenticator
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT
  CONNECTION LIMIT 20;
ALTER ROLE smartoffer_anon
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
ALTER ROLE smartoffer_search
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
ALTER ROLE smartoffer_search_executor
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
ALTER ROLE smartoffer_quote
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
ALTER ROLE smartoffer_migrator_login
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT
  CONNECTION LIMIT 5;

-- Remove every pre-existing membership touching these roles. PostgreSQL 15
-- permits SET ROLE to a granted role even when the member is NOINHERIT.
-- Authenticator receives only anon/search; the two migration principals can
-- SET ROLE to the NOLOGIN migrator. Search executor has no role memberships.
DO $$
DECLARE
  edge record;
BEGIN
  FOR edge IN
    SELECT parent.rolname AS parent_role, member.rolname AS member_role
    FROM pg_auth_members AS m
    JOIN pg_roles AS parent ON parent.oid = m.roleid
    JOIN pg_roles AS member ON member.oid = m.member
    WHERE parent.rolname IN (
      'smartoffer_admin', 'smartoffer_migrator', 'smartoffer_authenticator',
      'smartoffer_anon', 'smartoffer_search', 'smartoffer_search_executor',
      'smartoffer_quote', 'smartoffer_migrator_login'
    ) OR member.rolname IN (
      'smartoffer_admin', 'smartoffer_migrator', 'smartoffer_authenticator',
      'smartoffer_anon', 'smartoffer_search', 'smartoffer_search_executor',
      'smartoffer_quote', 'smartoffer_migrator_login'
    )
  LOOP
    EXECUTE format('REVOKE %I FROM %I', edge.parent_role, edge.member_role);
  END LOOP;
END
$$;

GRANT smartoffer_search TO smartoffer_authenticator;
GRANT smartoffer_anon TO smartoffer_authenticator;
GRANT smartoffer_migrator TO smartoffer_admin;
GRANT smartoffer_migrator TO smartoffer_migrator_login;

CREATE SCHEMA IF NOT EXISTS smartoffer_api AUTHORIZATION smartoffer_migrator;
CREATE SCHEMA IF NOT EXISTS smartoffer_private AUTHORIZATION smartoffer_migrator;
ALTER SCHEMA smartoffer_api OWNER TO smartoffer_migrator;
ALTER SCHEMA smartoffer_private OWNER TO smartoffer_migrator;
REVOKE ALL ON SCHEMA smartoffer_api
  FROM PUBLIC, smartoffer_anon, smartoffer_authenticator, smartoffer_search,
       smartoffer_search_executor, smartoffer_quote;
REVOKE ALL ON SCHEMA smartoffer_private
  FROM PUBLIC, smartoffer_anon, smartoffer_authenticator, smartoffer_search,
       smartoffer_search_executor, smartoffer_quote;
GRANT USAGE ON SCHEMA smartoffer_api TO smartoffer_search;
GRANT USAGE ON SCHEMA smartoffer_private TO smartoffer_search;
GRANT USAGE ON SCHEMA smartoffer_private TO smartoffer_search_executor;
GRANT CREATE ON SCHEMA smartoffer_api TO smartoffer_search_executor;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public
  FROM smartoffer_anon, smartoffer_authenticator, smartoffer_search,
       smartoffer_search_executor, smartoffer_quote;
GRANT USAGE ON SCHEMA public
  TO smartoffer_search, smartoffer_search_executor, smartoffer_migrator;

ALTER TABLE public.products OWNER TO smartoffer_migrator;

-- Strip all previous grants on the raw PIM relation, including grants to
-- legacy application roles. Only the non-login executor below receives a
-- column allowlist; the JWT role itself receives no table privileges.
DO $$
DECLARE
  acl_row record;
BEGIN
  FOR acl_row IN
    SELECT DISTINCT acl.grantee, grantee_role.rolname
    FROM pg_class AS relation
    CROSS JOIN LATERAL aclexplode(
      coalesce(relation.relacl, acldefault('r', relation.relowner))
    ) AS acl
    LEFT JOIN pg_roles AS grantee_role ON grantee_role.oid = acl.grantee
    WHERE relation.oid = 'public.products'::regclass
      AND acl.grantee <> relation.relowner
    UNION
    SELECT acl.grantee, grantee_role.rolname
    FROM pg_attribute AS column_info
    JOIN pg_class AS relation ON relation.oid = column_info.attrelid
    CROSS JOIN LATERAL aclexplode(column_info.attacl) AS acl
    LEFT JOIN pg_roles AS grantee_role ON grantee_role.oid = acl.grantee
    WHERE relation.oid = 'public.products'::regclass
      AND acl.grantee <> relation.relowner
  LOOP
    IF acl_row.grantee = 0 THEN
      EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE public.products FROM PUBLIC';
    ELSIF acl_row.rolname IS NOT NULL THEN
      EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.products FROM %I', acl_row.rolname);
    END IF;
  END LOOP;
END
$$;

REVOKE ALL PRIVILEGES ON TABLE public.products
  FROM PUBLIC, smartoffer_anon, smartoffer_authenticator, smartoffer_search,
       smartoffer_search_executor, smartoffer_quote;
GRANT SELECT (
  sku,
  nazwa_wyswietlana_sklep_b2b,
  opis_produktu_producent,
  cena_katalogowa,
  embedding
) ON TABLE public.products TO smartoffer_search_executor;

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'products'
      AND policyname NOT IN (
        'smartoffer_search_executor_read_products',
        'smartoffer_migrator_manage_products'
      )
  ) THEN
    RAISE EXCEPTION 'P1 migration refused: review existing public.products RLS policies before replacement';
  END IF;
END
$$;

DROP POLICY IF EXISTS smartoffer_search_executor_read_products ON public.products;
DROP POLICY IF EXISTS smartoffer_migrator_manage_products ON public.products;
CREATE POLICY smartoffer_search_executor_read_products
  ON public.products FOR SELECT TO smartoffer_search_executor USING (true);
CREATE POLICY smartoffer_migrator_manage_products
  ON public.products FOR ALL TO smartoffer_migrator USING (true) WITH CHECK (true);

-- A signed search JWT is single-use at the database boundary. This prevents a
-- stolen short-lived JWT from replaying the same bounded search many times.
CREATE TABLE IF NOT EXISTS smartoffer_private.search_jwt_uses (
  jti uuid PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
ALTER TABLE smartoffer_private.search_jwt_uses OWNER TO smartoffer_migrator;
REVOKE ALL PRIVILEGES ON TABLE smartoffer_private.search_jwt_uses
  FROM PUBLIC, smartoffer_anon, smartoffer_authenticator, smartoffer_search,
       smartoffer_search_executor, smartoffer_quote;
GRANT SELECT (jti, expires_at), INSERT, DELETE
  ON TABLE smartoffer_private.search_jwt_uses TO smartoffer_search_executor;
ALTER TABLE smartoffer_private.search_jwt_uses ENABLE ROW LEVEL SECURITY;
ALTER TABLE smartoffer_private.search_jwt_uses FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'smartoffer_private'
      AND tablename = 'search_jwt_uses'
      AND policyname <> 'smartoffer_executor_consume_search_jwt'
  ) THEN
    RAISE EXCEPTION 'P1 migration refused: review existing search JWT ledger RLS policies';
  END IF;
END
$$;
DROP POLICY IF EXISTS smartoffer_executor_consume_search_jwt
  ON smartoffer_private.search_jwt_uses;
CREATE POLICY smartoffer_executor_consume_search_jwt
  ON smartoffer_private.search_jwt_uses FOR ALL TO smartoffer_search_executor
  USING (true) WITH CHECK (true);
CREATE INDEX IF NOT EXISTS search_jwt_uses_expires_at_idx
  ON smartoffer_private.search_jwt_uses (expires_at);

-- Only the definer role can consume a token. The RPC and token ledger update
-- share a transaction and a unique key across all approved search operations.
CREATE OR REPLACE FUNCTION smartoffer_private.consume_search_jwt()
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
DECLARE
  token_claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
BEGIN
  DELETE FROM smartoffer_private.search_jwt_uses
  WHERE expires_at < statement_timestamp() - INTERVAL '1 minute';
  INSERT INTO smartoffer_private.search_jwt_uses (jti, expires_at)
  VALUES ((token_claims ->> 'jti')::uuid, to_timestamp((token_claims ->> 'exp')::bigint))
  ON CONFLICT (jti) DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Search token already used' USING ERRCODE = '42501';
  END IF;
END
$function$;

-- The definer is the dedicated NOLOGIN executor with column-level SELECT.
CREATE OR REPLACE FUNCTION smartoffer_api.match_products(
  query_embedding public.vector,
  match_limit integer DEFAULT 5
)
RETURNS TABLE (
  sku varchar,
  nazwa text,
  opis text,
  cena numeric,
  podobienstwo double precision
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
SET statement_timeout = '2s'
AS $function$
BEGIN
  IF query_embedding IS NULL THEN
    RAISE EXCEPTION 'query_embedding is required' USING ERRCODE = '22023';
  END IF;
  IF public.vector_dims(query_embedding) <> 1536 THEN
    RAISE EXCEPTION 'Invalid embedding dimension' USING ERRCODE = '22023';
  END IF;
  IF match_limit IS NULL OR match_limit < 1 THEN
    RAISE EXCEPTION 'match_limit must be a positive integer' USING ERRCODE = '22023';
  END IF;

  PERFORM smartoffer_private.consume_search_jwt();

  RETURN QUERY
  SELECT
    product.sku,
    product.nazwa_wyswietlana_sklep_b2b AS nazwa,
    product.opis_produktu_producent AS opis,
    product.cena_katalogowa AS cena,
    1 - (product.embedding OPERATOR(public.<=>) query_embedding) AS podobienstwo
  FROM public.products AS product
  WHERE product.embedding IS NOT NULL
  ORDER BY product.embedding OPERATOR(public.<=>) query_embedding
  LIMIT LEAST(match_limit, 10);
END
$function$;

ALTER FUNCTION smartoffer_api.match_products(public.vector, integer)
  OWNER TO smartoffer_search_executor;
REVOKE CREATE ON SCHEMA smartoffer_api FROM smartoffer_search_executor;

CREATE OR REPLACE FUNCTION smartoffer_private.check_search_jwt()
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
SET statement_timeout = '500ms'
AS $function$
DECLARE
  claims jsonb;
  expiration bigint;
  issued_at bigint;
  now_epoch bigint := floor(extract(epoch FROM statement_timestamp()))::bigint;
BEGIN
  IF current_user <> 'smartoffer_search' THEN
    RAISE EXCEPTION 'Search role required' USING ERRCODE = '42501';
  END IF;

  claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  IF claims IS NULL OR
     claims ->> 'role' IS DISTINCT FROM 'smartoffer_search' OR
     claims ->> 'iss' IS DISTINCT FROM 'smartoffer-search-bff' OR
     claims ->> 'aud' IS DISTINCT FROM 'smartoffer-postgrest' OR
     coalesce(claims ->> 'exp', '') !~ '^[0-9]{1,12}$' OR
     coalesce(claims ->> 'iat', '') !~ '^[0-9]{1,12}$' OR
     coalesce(claims ->> 'jti', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'Invalid search token claims' USING ERRCODE = '42501';
  END IF;

  expiration := (claims ->> 'exp')::bigint;
  issued_at := (claims ->> 'iat')::bigint;
  IF expiration <= now_epoch OR
     expiration > now_epoch + 60 OR
     expiration <= issued_at OR
     expiration - issued_at > 60 OR
     issued_at > now_epoch + 30 OR
     issued_at < now_epoch - 120 THEN
    RAISE EXCEPTION 'Expired or invalid search token time claims' USING ERRCODE = '42501';
  END IF;

END
$function$;

ALTER FUNCTION smartoffer_private.check_search_jwt() OWNER TO smartoffer_migrator;

-- Revoke all pre-existing app-schema function grants from roles capable of
-- reaching PostgREST. Existing API functions are closed unless explicitly
-- granted below. Do not revoke privileges on extension schemas globally.
DO $$
DECLARE
  function_row record;
BEGIN
  FOR function_row IN
    SELECT namespace.nspname, procedure.proname,
           pg_get_function_identity_arguments(procedure.oid) AS identity_arguments
    FROM pg_proc AS procedure
    JOIN pg_namespace AS namespace ON namespace.oid = procedure.pronamespace
    WHERE namespace.nspname IN ('smartoffer_api', 'smartoffer_private')
      AND procedure.prokind = 'f'
      AND procedure.oid <> 'smartoffer_api.match_products(public.vector,integer)'::regprocedure
      AND procedure.oid <> 'smartoffer_private.check_search_jwt()'::regprocedure
  LOOP
    EXECUTE format(
      'ALTER FUNCTION %I.%I(%s) OWNER TO smartoffer_migrator',
      function_row.nspname, function_row.proname, function_row.identity_arguments
    );
    EXECUTE format(
      'REVOKE ALL ON FUNCTION %I.%I(%s) FROM PUBLIC, smartoffer_anon, smartoffer_authenticator, smartoffer_search, smartoffer_search_executor, smartoffer_quote',
      function_row.nspname, function_row.proname, function_row.identity_arguments
    );
  END LOOP;
END
$$;

-- The search executor owns only the approved RPC and is not a PostgREST role.
REVOKE ALL ON FUNCTION smartoffer_api.match_products(public.vector, integer)
  FROM PUBLIC, smartoffer_anon, smartoffer_authenticator, smartoffer_search, smartoffer_search_executor, smartoffer_quote;
GRANT EXECUTE ON FUNCTION smartoffer_api.match_products(public.vector, integer)
  TO smartoffer_search;
REVOKE ALL ON FUNCTION smartoffer_private.check_search_jwt()
  FROM PUBLIC, smartoffer_anon, smartoffer_authenticator, smartoffer_search, smartoffer_search_executor, smartoffer_quote;
GRANT EXECUTE ON FUNCTION smartoffer_private.check_search_jwt()
  TO smartoffer_search;
GRANT EXECUTE ON FUNCTION smartoffer_private.consume_search_jwt()
  TO smartoffer_search_executor;

-- Retire only the legacy application RPC; extension function grants are left
-- untouched. This function is also outside PostgREST's exposed schema.
DO $$
BEGIN
  IF to_regprocedure('public.match_products(public.vector,integer)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.match_products(public.vector, integer) FROM PUBLIC';
    EXECUTE 'REVOKE ALL ON FUNCTION public.match_products(public.vector, integer) FROM smartoffer_anon, smartoffer_authenticator, smartoffer_search, smartoffer_search_executor, smartoffer_quote';
  END IF;
END
$$;

ALTER DEFAULT PRIVILEGES FOR ROLE smartoffer_migrator, smartoffer_migrator_login
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE smartoffer_migrator IN SCHEMA smartoffer_api
  REVOKE EXECUTE ON FUNCTIONS FROM smartoffer_anon, smartoffer_authenticator, smartoffer_search, smartoffer_search_executor, smartoffer_quote;
ALTER DEFAULT PRIVILEGES FOR ROLE smartoffer_migrator IN SCHEMA smartoffer_private
  REVOKE EXECUTE ON FUNCTIONS FROM smartoffer_anon, smartoffer_authenticator, smartoffer_search, smartoffer_search_executor, smartoffer_quote;
ALTER DEFAULT PRIVILEGES FOR ROLE smartoffer_migrator_login IN SCHEMA smartoffer_api
  REVOKE EXECUTE ON FUNCTIONS FROM smartoffer_anon, smartoffer_authenticator, smartoffer_search, smartoffer_search_executor, smartoffer_quote;
ALTER DEFAULT PRIVILEGES FOR ROLE smartoffer_migrator_login IN SCHEMA smartoffer_private
  REVOKE EXECUTE ON FUNCTIONS FROM smartoffer_anon, smartoffer_authenticator, smartoffer_search, smartoffer_search_executor, smartoffer_quote;

ALTER ROLE smartoffer_search SET statement_timeout = '2s';
ALTER ROLE smartoffer_search SET lock_timeout = '500ms';
ALTER ROLE smartoffer_search_executor SET statement_timeout = '2s';
ALTER ROLE smartoffer_search_executor SET lock_timeout = '500ms';
ALTER ROLE smartoffer_migrator_login SET statement_timeout = '30s';

COMMIT;
