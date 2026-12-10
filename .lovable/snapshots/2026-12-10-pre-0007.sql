-- Snapshot pré-0007. Gerado em 2026-12-10T03:05:06.119385Z (implantação logo em seguida).
-- Rollback: reaplicar as duas funções abaixo (não altera dados). Reversão de vínculos exige autorização separada.
-- Convites com user_id NULL antes da 0007: c3a06dde-9ecf-4312-9246-575c80161833, 5eb0d81a-6c90-4d39-acae-84d342525ac4,
-- 144fbde7-9e86-4728-9af8-d7d1f3243be2, b3529e8d-96e5-4789-9df6-51a29a896aa2
CREATE OR REPLACE FUNCTION public.guard_business_member_change()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _ref uuid; _is_real_owner boolean; _priv boolean := false;
BEGIN
  IF _uid IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.business_id IS DISTINCT FROM OLD.business_id THEN RAISE EXCEPTION 'business_id_immutable'; END IF;
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN RAISE EXCEPTION 'user_id_immutable'; END IF;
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
DECLARE _uid uuid := auth.uid(); _b record; _email text; _name text;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000'; END IF;
  SELECT b.id, b.name, b.require_staff_approval INTO _b FROM public.businesses b
   WHERE pg_catalog.upper(pg_catalog.btrim(b.access_code)) = pg_catalog.upper(pg_catalog.btrim(_code)) LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_code' USING ERRCODE = 'P0002'; END IF;
  SELECT p.email, p.full_name INTO _email, _name FROM public.profiles p WHERE p.id = _uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile_missing' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.business_members (business_id, user_id, member_role, custom_role_id, email, full_name, status)
  VALUES (_b.id, _uid, 'staff', NULL, _email, _name, CASE WHEN _b.require_staff_approval THEN 'pendente' ELSE 'ativo' END)
  ON CONFLICT (business_id, user_id) WHERE user_id IS NOT NULL DO NOTHING;
  RETURN QUERY SELECT bm.business_id, _b.name::text, bm.status FROM public.business_members bm WHERE bm.business_id = _b.id AND bm.user_id = _uid;
END $function$;
