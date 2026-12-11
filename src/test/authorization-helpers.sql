-- Read-only regression checks for the installed helpers.
-- Run with an administrative read session without a user JWT.
-- This does NOT substitute for authenticated/anonymous API tests.
SELECT 'owner_without_session' AS test,
  auth.uid() IS NULL AND
  public.is_business_owner(NULL::uuid, NULL::uuid) IS FALSE AS passed
UNION ALL
SELECT 'member_without_session',
  auth.uid() IS NULL AND
  public.is_business_member(NULL::uuid, NULL::uuid) IS FALSE
UNION ALL
SELECT 'permission_without_session',
  auth.uid() IS NULL AND
  public.has_business_permission(NULL::uuid, NULL::uuid, 'manage_staff') IS FALSE;

SELECT p.oid::regprocedure::text AS test,
  NOT pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
  AND pg_catalog.has_function_privilege('postgres', p.oid, 'EXECUTE')
  AND pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')
  AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.aclexplode(
      COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
    ) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) AS passed
FROM pg_catalog.pg_proc p
WHERE p.oid IN (
  'public.is_business_owner(uuid,uuid)'::regprocedure,
  'public.is_business_member(uuid,uuid)'::regprocedure,
  'public.has_business_permission(uuid,uuid,text)'::regprocedure
);