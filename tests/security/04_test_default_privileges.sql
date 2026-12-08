-- Future functions created by either migration principal default to private.
SET ROLE smartoffer_migrator;
CREATE FUNCTION smartoffer_api.owner_acl_probe()
RETURNS integer
LANGUAGE sql
AS $$ SELECT 1 $$;
RESET ROLE;

SET ROLE smartoffer_migrator_login;
CREATE FUNCTION smartoffer_api.default_acl_probe()
RETURNS integer
LANGUAGE sql
AS $$ SELECT 1 $$;
RESET ROLE;

DO $$
BEGIN
  IF has_function_privilege(
       'smartoffer_search', 'smartoffer_api.default_acl_probe()', 'EXECUTE'
     ) OR has_function_privilege(
       'smartoffer_search', 'smartoffer_api.owner_acl_probe()', 'EXECUTE'
     ) OR EXISTS (
       SELECT 1
       FROM pg_proc AS function
       CROSS JOIN LATERAL aclexplode(
         coalesce(function.proacl, acldefault('f', function.proowner))
       ) AS acl
       WHERE function.oid IN ('smartoffer_api.default_acl_probe()'::regprocedure,
                              'smartoffer_api.owner_acl_probe()'::regprocedure)
         AND acl.grantee = 0
         AND acl.privilege_type = 'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'new API functions must not be executable before explicit approval';
  END IF;
END
$$;

DROP FUNCTION smartoffer_api.default_acl_probe();
DROP FUNCTION smartoffer_api.owner_acl_probe();
