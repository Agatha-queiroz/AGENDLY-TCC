CREATE OR REPLACE FUNCTION public.guard_business_member_change()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _ref uuid; _is_real_owner boolean; _priv boolean := false; _mail text;
BEGIN
  IF _uid IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.business_id IS DISTINCT FROM OLD.business_id THEN RAISE EXCEPTION 'business_id_immutable'; END IF;
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      SELECT pg_catalog.lower(pg_catalog.btrim(u.email)) INTO _mail
        FROM auth.users u WHERE u.id = _uid AND u.email_confirmed_at IS NOT NULL;
      IF (OLD.user_id IS NULL
          AND NEW.user_id IS NOT NULL AND NEW.user_id = _uid
          AND OLD.member_role IS NOT NULL AND OLD.member_role <> 'owner'
          AND OLD.email IS NOT NULL AND pg_catalog.btrim(OLD.email) <> ''
          AND _mail IS NOT NULL AND _mail <> ''
          AND _mail = pg_catalog.lower(pg_catalog.btrim(OLD.email))
          AND (pg_catalog.to_jsonb(NEW) - 'user_id' - 'updated_at')
            = (pg_catalog.to_jsonb(OLD) - 'user_id' - 'updated_at')) IS NOT TRUE THEN
        RAISE EXCEPTION 'user_id_immutable';
      END IF;
    END IF;
    _ref := OLD.business_id;
  ELSE
    _ref := NEW.business_id;
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = _ref AND b.user_id = _uid)
    INTO _is_real_owner;
  IF NEW.custom_role_id IS NOT NULL THEN
    SELECT COALESCE((cr.permissions->>'manage_staff')::boolean, false)
        OR COALESCE((cr.permissions->>'manage_settings')::boolean, false)
      INTO _priv FROM public.custom_roles cr
     WHERE cr.id = NEW.custom_role_id AND cr.business_id = _ref;
    IF NOT FOUND THEN RAISE EXCEPTION 'role_not_in_business'; END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.member_role = 'owner' THEN
    IF NOT _is_real_owner THEN RAISE EXCEPTION 'owner_member_protected'; END IF;
    IF NEW.member_role <> 'owner' THEN RAISE EXCEPTION 'owner_demotion_forbidden'; END IF;
  END IF;
  IF _is_real_owner THEN RETURN NEW; END IF;
  IF NEW.member_role = 'owner' THEN RAISE EXCEPTION 'owner_role_forbidden'; END IF;
  IF _priv AND (TG_OP = 'INSERT' OR NEW.custom_role_id IS DISTINCT FROM OLD.custom_role_id) THEN
    RAISE EXCEPTION 'privileged_role_forbidden';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.join_business_with_code(_code text)
 RETURNS TABLE(business_id uuid, business_name text, member_status text)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _b record; _email text; _name text; _mail text; _inv uuid;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000'; END IF;
  SELECT b.id, b.name, b.require_staff_approval INTO _b FROM public.businesses b
   WHERE pg_catalog.upper(pg_catalog.btrim(b.access_code)) = pg_catalog.upper(pg_catalog.btrim(_code))
   LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_code' USING ERRCODE = 'P0002'; END IF;
  SELECT p.email, p.full_name INTO _email, _name FROM public.profiles p WHERE p.id = _uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile_missing' USING ERRCODE = 'P0002'; END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(_b.id::text || ':' || _uid::text, 0));

  IF NOT EXISTS (SELECT 1 FROM public.business_members bm WHERE bm.business_id = _b.id AND bm.user_id = _uid) THEN
    SELECT pg_catalog.lower(pg_catalog.btrim(u.email)) INTO _mail
      FROM auth.users u WHERE u.id = _uid AND u.email_confirmed_at IS NOT NULL;
    IF _mail IS NOT NULL THEN
      SELECT bm.id INTO _inv FROM public.business_members bm
       WHERE bm.business_id = _b.id AND bm.user_id IS NULL AND bm.member_role <> 'owner'
         AND pg_catalog.lower(pg_catalog.btrim(bm.email)) = _mail
       ORDER BY CASE bm.status WHEN 'inativo' THEN 0 WHEN 'pendente' THEN 1 ELSE 2 END, bm.created_at, bm.id
       LIMIT 1
       FOR UPDATE;
    END IF;
    IF _inv IS NOT NULL THEN
      UPDATE public.business_members SET user_id = _uid, updated_at = pg_catalog.now()
       WHERE id = _inv AND user_id IS NULL;
    ELSE
      INSERT INTO public.business_members (business_id, user_id, member_role, custom_role_id, email, full_name, status)
      VALUES (_b.id, _uid, 'staff', NULL, _email, _name,
              CASE WHEN _b.require_staff_approval THEN 'pendente' ELSE 'ativo' END)
      ON CONFLICT (business_id, user_id) WHERE user_id IS NOT NULL DO NOTHING;
    END IF;
  END IF;

  RETURN QUERY SELECT bm.business_id, _b.name::text, bm.status
    FROM public.business_members bm WHERE bm.business_id = _b.id AND bm.user_id = _uid;
END $function$;

DO $$
DECLARE
  _g oid := 'public.guard_business_member_change()'::regprocedure;
  _j oid := 'public.join_business_with_code(text)'::regprocedure;
  _bad text := '';
BEGIN
  IF NOT has_function_privilege('postgres', _g, 'EXECUTE')      THEN _bad := _bad || ' guard:postgres-ausente'; END IF;
  IF NOT has_function_privilege('service_role', _g, 'EXECUTE')  THEN _bad := _bad || ' guard:service_role-ausente'; END IF;
  IF has_function_privilege('anon', _g, 'EXECUTE')              THEN _bad := _bad || ' guard:anon'; END IF;
  IF has_function_privilege('authenticated', _g, 'EXECUTE')     THEN _bad := _bad || ' guard:authenticated'; END IF;
  IF NOT has_function_privilege('postgres', _j, 'EXECUTE')      THEN _bad := _bad || ' rpc:postgres-ausente'; END IF;
  IF NOT has_function_privilege('authenticated', _j, 'EXECUTE') THEN _bad := _bad || ' rpc:authenticated-ausente'; END IF;
  IF NOT has_function_privilege('service_role', _j, 'EXECUTE')  THEN _bad := _bad || ' rpc:service_role-ausente'; END IF;
  IF has_function_privilege('anon', _j, 'EXECUTE')              THEN _bad := _bad || ' rpc:anon'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid IN (_g, _j) AND p.proacl IS NULL)
     OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
                WHERE p.oid IN (_g, _j) AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    _bad := _bad || ' PUBLIC';
  END IF;
  IF NOT (SELECT bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""'])
            FROM pg_proc p WHERE p.oid IN (_g, _j)) THEN
    _bad := _bad || ' secdef/search_path';
  END IF;
  IF _bad <> '' THEN RAISE EXCEPTION '0007 abortada, ACL/propriedades divergentes:%', _bad; END IF;
END $$;