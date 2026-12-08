DO $$
BEGIN
  IF has_schema_privilege('smartoffer_search', 'smartoffer_auth', 'USAGE')
     OR has_schema_privilege('smartoffer_authenticator', 'smartoffer_auth', 'USAGE')
     OR has_table_privilege('smartoffer_search', 'smartoffer_auth.accounts', 'SELECT')
     OR has_table_privilege('smartoffer_sessions', 'smartoffer_auth.accounts', 'UPDATE')
     OR has_any_column_privilege('smartoffer_sessions', 'public.products', 'SELECT')
     OR has_table_privilege('smartoffer_sessions', 'public.products', 'INSERT')
     OR has_function_privilege(
       'smartoffer_sessions', 'smartoffer_api.search_catalog(text[],text,text,integer,integer)', 'EXECUTE'
     )
     OR pg_has_role('smartoffer_authenticator', 'smartoffer_sessions', 'MEMBER')
     OR EXISTS (
       SELECT 1 FROM pg_roles WHERE rolname = 'smartoffer_sessions'
        AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)
     ) THEN
    RAISE EXCEPTION 'Session and catalog privileges are not isolated';
  END IF;
END
$$;
