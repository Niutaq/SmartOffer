DO $$
DECLARE
  app_role text;
  membership_count integer;
  executor_membership_count integer;
  api_function_count integer;
  rpc_owner text;
  rpc_is_definer boolean;
  rpc_config text[];
BEGIN
  FOREACH app_role IN ARRAY ARRAY[
    'smartoffer_admin', 'smartoffer_migrator', 'smartoffer_authenticator',
    'smartoffer_anon', 'smartoffer_search', 'smartoffer_search_executor',
    'smartoffer_quote', 'smartoffer_migrator_login'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_roles
      WHERE rolname = app_role
        AND NOT rolsuper AND NOT rolbypassrls
        AND NOT rolcreatedb AND NOT rolcreaterole
    ) THEN
      RAISE EXCEPTION 'role attributes violate least privilege: %', app_role;
    END IF;
  END LOOP;

  IF (SELECT rolcanlogin FROM pg_roles WHERE rolname = 'smartoffer_authenticator') IS DISTINCT FROM true
     OR (SELECT rolcanlogin FROM pg_roles WHERE rolname = 'smartoffer_migrator_login') IS DISTINCT FROM true
     OR EXISTS (
       SELECT 1 FROM pg_roles
       WHERE rolname IN (
         'smartoffer_admin', 'smartoffer_migrator', 'smartoffer_anon',
         'smartoffer_search', 'smartoffer_search_executor', 'smartoffer_quote'
       ) AND rolcanlogin
     ) THEN
    RAISE EXCEPTION 'LOGIN must be limited to authenticator and separate migrator login';
  END IF;

  SELECT count(*) INTO membership_count
  FROM pg_auth_members AS membership
  JOIN pg_roles AS member ON member.oid = membership.member
  WHERE member.rolname = 'smartoffer_authenticator';
  IF membership_count <> 2
     OR NOT pg_has_role('smartoffer_authenticator', 'smartoffer_search', 'MEMBER')
     OR NOT pg_has_role('smartoffer_authenticator', 'smartoffer_anon', 'MEMBER')
     OR pg_has_role('smartoffer_authenticator', 'smartoffer_admin', 'MEMBER')
     OR pg_has_role('smartoffer_authenticator', 'smartoffer_migrator', 'MEMBER')
     OR pg_has_role('smartoffer_authenticator', 'smartoffer_search_executor', 'MEMBER') THEN
    RAISE EXCEPTION 'authenticator memberships are not restricted to anon/search';
  END IF;

  SELECT count(*) INTO executor_membership_count
  FROM pg_auth_members AS membership
  JOIN pg_roles AS member ON member.oid = membership.member
  WHERE member.rolname = 'smartoffer_search_executor';
  IF executor_membership_count <> 0 THEN
    RAISE EXCEPTION 'search executor must not be a member of any role';
  END IF;

  IF pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'public.products'::regclass))
       <> 'smartoffer_migrator' THEN
    RAISE EXCEPTION 'migrator must own public.products';
  END IF;
  IF pg_has_role('smartoffer_authenticator', 'smartoffer_migrator', 'MEMBER')
     OR pg_has_role('smartoffer_search', 'smartoffer_migrator', 'MEMBER')
     OR pg_has_role('smartoffer_quote', 'smartoffer_migrator', 'MEMBER') THEN
    RAISE EXCEPTION 'authenticator and runtime roles must not own or assume the PIM owner role';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid = 'public.products'::regclass AND relrowsecurity AND relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'PIM RLS must be enabled and forced';
  END IF;

  IF has_table_privilege('smartoffer_anon', 'public.products', 'SELECT')
     OR has_table_privilege('smartoffer_anon', 'public.products', 'INSERT')
     OR has_table_privilege('smartoffer_anon', 'public.products', 'UPDATE')
     OR has_table_privilege('smartoffer_anon', 'public.products', 'DELETE')
     OR has_table_privilege('smartoffer_search', 'public.products', 'SELECT')
     OR has_table_privilege('smartoffer_search', 'public.products', 'INSERT')
     OR has_table_privilege('smartoffer_search', 'public.products', 'UPDATE')
     OR has_table_privilege('smartoffer_search', 'public.products', 'DELETE')
     OR has_table_privilege('smartoffer_quote', 'public.products', 'SELECT')
     OR has_table_privilege('smartoffer_authenticator', 'public.products', 'SELECT')
     OR has_table_privilege('smartoffer_authenticator', 'public.products', 'INSERT')
     OR has_table_privilege('smartoffer_authenticator', 'public.products', 'UPDATE')
     OR has_table_privilege('smartoffer_authenticator', 'public.products', 'DELETE')
     OR has_table_privilege('smartoffer_search', 'public.product_secrets', 'SELECT') THEN
    RAISE EXCEPTION 'runtime role has direct PIM/table privileges';
  END IF;

  IF has_column_privilege('smartoffer_search', 'public.products', 'purchase_price', 'SELECT')
     OR has_column_privilege('smartoffer_fixture_legacy', 'public.products', 'purchase_price', 'SELECT')
     OR has_column_privilege('smartoffer_search', 'public.products', 'internal_margin', 'SELECT')
     OR has_column_privilege('smartoffer_search', 'public.products', 'embedding', 'SELECT') THEN
    RAISE EXCEPTION 'JWT role must not read raw or confidential columns';
  END IF;

  IF NOT has_column_privilege('smartoffer_search_executor', 'public.products', 'sku', 'SELECT')
     OR NOT has_column_privilege('smartoffer_search_executor', 'public.products', 'embedding', 'SELECT')
     OR has_table_privilege('smartoffer_search_executor', 'public.products', 'SELECT')
     OR has_column_privilege('smartoffer_search_executor', 'public.products', 'purchase_price', 'SELECT')
     OR has_column_privilege('smartoffer_search_executor', 'public.products', 'internal_margin', 'SELECT')
     OR has_column_privilege('smartoffer_search_executor', 'public.products', 'supplier_internal_notes', 'SELECT')
     OR has_column_privilege('smartoffer_search_executor', 'public.products', 'customer_private_data', 'SELECT')
     OR has_table_privilege('smartoffer_search_executor', 'public.products', 'INSERT')
     OR has_table_privilege('smartoffer_search_executor', 'public.products', 'UPDATE')
     OR has_table_privilege('smartoffer_search_executor', 'public.products', 'DELETE') THEN
    RAISE EXCEPTION 'search executor column allowlist is too broad';
  END IF;

  IF has_table_privilege('smartoffer_search', 'smartoffer_private.search_jwt_uses', 'SELECT')
     OR has_table_privilege('smartoffer_search', 'smartoffer_private.search_jwt_uses', 'INSERT')
     OR has_table_privilege('smartoffer_search', 'smartoffer_private.search_jwt_uses', 'DELETE')
     OR has_table_privilege('smartoffer_anon', 'smartoffer_private.search_jwt_uses', 'SELECT')
     OR has_table_privilege('smartoffer_search_executor', 'smartoffer_private.search_jwt_uses', 'UPDATE')
     OR NOT has_table_privilege('smartoffer_search_executor', 'smartoffer_private.search_jwt_uses', 'INSERT')
     OR NOT has_table_privilege('smartoffer_search_executor', 'smartoffer_private.search_jwt_uses', 'DELETE')
     OR NOT has_column_privilege('smartoffer_search_executor', 'smartoffer_private.search_jwt_uses', 'jti', 'SELECT')
     OR NOT has_column_privilege('smartoffer_search_executor', 'smartoffer_private.search_jwt_uses', 'expires_at', 'SELECT') THEN
    RAISE EXCEPTION 'search JWT replay ledger grants are too broad';
  END IF;

  IF NOT has_function_privilege(
       'smartoffer_search', 'smartoffer_api.match_products(public.vector,integer)', 'EXECUTE'
     )
     OR NOT has_function_privilege(
       'smartoffer_search', 'smartoffer_private.check_search_jwt()', 'EXECUTE'
     )
     OR has_function_privilege('smartoffer_search', 'smartoffer_api.dump_private()', 'EXECUTE')
     OR has_function_privilege('smartoffer_anon', 'smartoffer_api.match_products(public.vector,integer)', 'EXECUTE')
     OR has_function_privilege('smartoffer_anon', 'smartoffer_private.check_search_jwt()', 'EXECUTE')
     OR has_function_privilege('smartoffer_quote', 'smartoffer_api.match_products(public.vector,integer)', 'EXECUTE')
     OR has_function_privilege('smartoffer_search', 'public.match_products(public.vector,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'function grants violate the approved RPC allowlist';
  END IF;

  SELECT count(*) INTO api_function_count
  FROM pg_proc AS function
  JOIN pg_namespace AS schema ON schema.oid = function.pronamespace
  WHERE schema.nspname = 'smartoffer_api'
    AND has_function_privilege('smartoffer_search', function.oid, 'EXECUTE')
    AND function.oid IS DISTINCT FROM to_regprocedure('smartoffer_api.match_products(public.vector,integer)')
    AND function.oid IS DISTINCT FROM to_regprocedure('smartoffer_api.search_catalog(text[],text,text,integer,integer)');
  IF api_function_count <> 0 THEN
    RAISE EXCEPTION 'search can execute an unapproved API function';
  END IF;

  SELECT pg_get_userbyid(function.proowner), function.prosecdef, function.proconfig
  INTO rpc_owner, rpc_is_definer, rpc_config
  FROM pg_proc AS function
  WHERE function.oid = 'smartoffer_api.match_products(public.vector,integer)'::regprocedure;
  IF rpc_owner <> 'smartoffer_search_executor'
     OR NOT rpc_is_definer
     OR NOT ('search_path=pg_catalog' = ANY(rpc_config))
     OR NOT ('statement_timeout=2s' = ANY(rpc_config))
     OR pg_has_role('smartoffer_authenticator', 'smartoffer_search_executor', 'MEMBER') THEN
    RAISE EXCEPTION 'controlled RPC owner, definer configuration or membership is unsafe';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_proc AS function
    JOIN pg_namespace AS schema ON schema.oid = function.pronamespace
    CROSS JOIN LATERAL aclexplode(
      coalesce(function.proacl, acldefault('f', function.proowner))
    ) AS acl
    WHERE schema.nspname = 'smartoffer_api'
      AND acl.grantee = 0
      AND acl.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'PUBLIC must not execute functions in smartoffer_api';
  END IF;
END
$$;

-- Check the SQL cap independently of PostgREST's separate ten-row limit.
DO $$
DECLARE
  result_count integer;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object(
    'jti', gen_random_uuid(), 'exp', extract(epoch FROM now())::bigint + 60
  )::text, true);
  SELECT count(*) INTO result_count
  FROM smartoffer_api.match_products(
    ('[1,' || array_to_string(array_fill(0, ARRAY[1535]), ',') || ']')::public.vector, 1000
  );
  IF result_count <> 10 THEN
    RAISE EXCEPTION 'expected SQL cap of ten, got %', result_count;
  END IF;
END
$$;
