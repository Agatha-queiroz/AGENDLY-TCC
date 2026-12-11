DO $check$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
      AND roles && ARRAY['public', 'anon']::name[]
      AND (
        COALESCE(qual, '') || ' ' || COALESCE(with_check, '')
      ) ~ '(is_business_owner|is_business_member|has_business_permission)[[:space:]]*\('
  ) THEN
    RAISE EXCEPTION 'authorization_helpers_anon_policy_dependency';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    WHERE p.oid IN (
      'public.is_business_owner(uuid,uuid)'::regprocedure,
      'public.is_business_member(uuid,uuid)'::regprocedure,
      'public.has_business_permission(uuid,uuid,text)'::regprocedure
    )
      AND pg_catalog.pg_get_userbyid(p.proowner) <> 'postgres'
  ) THEN
    RAISE EXCEPTION 'authorization_helpers_unexpected_owner';
  END IF;
END
$check$;

CREATE OR REPLACE FUNCTION public.is_business_owner(
  _user_id uuid, _business_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR _user_id IS DISTINCT FROM _uid THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.businesses b
    WHERE b.id = _business_id
      AND b.user_id = _uid
  ) OR EXISTS (
    SELECT 1
    FROM public.business_members bm
    WHERE bm.business_id = _business_id
      AND bm.user_id = _uid
      AND bm.member_role = 'owner'
      AND bm.status = 'ativo'
  );
END
$function$;

CREATE OR REPLACE FUNCTION public.is_business_member(
  _user_id uuid, _business_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR _user_id IS DISTINCT FROM _uid THEN
    RETURN false;
  END IF;

  RETURN public.is_business_owner(_uid, _business_id)
    OR EXISTS (
      SELECT 1
      FROM public.business_members bm
      WHERE bm.business_id = _business_id
        AND bm.user_id = _uid
        AND bm.status = 'ativo'
    );
END
$function$;

CREATE OR REPLACE FUNCTION public.has_business_permission(
  _user_id uuid, _business_id uuid, _perm text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR _user_id IS DISTINCT FROM _uid THEN
    RETURN false;
  END IF;

  RETURN public.is_business_owner(_uid, _business_id)
    OR EXISTS (
      SELECT 1
      FROM public.business_members bm
      JOIN public.custom_roles cr ON cr.id = bm.custom_role_id
      WHERE bm.business_id = _business_id
        AND bm.user_id = _uid
        AND bm.status = 'ativo'
        AND COALESCE((cr.permissions ->> _perm)::boolean, false) = true
    );
END
$function$;

REVOKE EXECUTE ON FUNCTION
  public.is_business_owner(uuid,uuid),
  public.is_business_member(uuid,uuid),
  public.has_business_permission(uuid,uuid,text)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.is_business_owner(uuid,uuid),
  public.is_business_member(uuid,uuid),
  public.has_business_permission(uuid,uuid,text)
TO postgres, authenticated, service_role;

DO $check$
DECLARE
  _f oid;
BEGIN
  FOREACH _f IN ARRAY ARRAY[
    'public.is_business_owner(uuid,uuid)'::regprocedure::oid,
    'public.is_business_member(uuid,uuid)'::regprocedure::oid,
    'public.has_business_permission(uuid,uuid,text)'::regprocedure::oid
  ] LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      WHERE p.oid = _f
        AND p.prosecdef
        AND p.provolatile = 's'
        AND pg_catalog.pg_get_userbyid(p.proowner) = 'postgres'
        AND p.proconfig IS NOT DISTINCT FROM ARRAY['search_path=""']::text[]
    ) THEN
      RAISE EXCEPTION 'authorization_helpers_configuration_failed:%', _f;
    END IF;

    IF pg_catalog.has_function_privilege('anon', _f, 'EXECUTE')
       OR EXISTS (
         SELECT 1
         FROM pg_catalog.pg_proc p
         CROSS JOIN LATERAL pg_catalog.aclexplode(
           COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
         ) a
         WHERE p.oid = _f
           AND a.grantee = 0
           AND a.privilege_type = 'EXECUTE'
       ) THEN
      RAISE EXCEPTION 'authorization_helpers_public_execution:%', _f;
    END IF;

    IF NOT pg_catalog.has_function_privilege('authenticated', _f, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('service_role', _f, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('postgres', _f, 'EXECUTE') THEN
      RAISE EXCEPTION 'authorization_helpers_required_execution_missing:%', _f;
    END IF;
  END LOOP;
END
$check$;