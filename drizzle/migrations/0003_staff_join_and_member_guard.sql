CREATE UNIQUE INDEX business_members_business_user_uniq
  ON public.business_members (business_id, user_id) WHERE user_id IS NOT NULL;

CREATE FUNCTION public.join_business_with_code(_code text)
RETURNS TABLE(business_id uuid, business_name text, member_status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _uid uuid := auth.uid(); _b record; _email text; _name text;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000'; END IF;
  SELECT b.id, b.name, b.require_staff_approval INTO _b FROM public.businesses b
   WHERE pg_catalog.upper(pg_catalog.btrim(b.access_code)) = pg_catalog.upper(pg_catalog.btrim(_code))
   LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_code' USING ERRCODE = 'P0002'; END IF;
  SELECT p.email, p.full_name INTO _email, _name FROM public.profiles p WHERE p.id = _uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile_missing' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.business_members (business_id, user_id, member_role, custom_role_id, email, full_name, status)
  VALUES (_b.id, _uid, 'staff', NULL, _email, _name,
          CASE WHEN _b.require_staff_approval THEN 'pendente' ELSE 'ativo' END)
  ON CONFLICT (business_id, user_id) WHERE user_id IS NOT NULL DO NOTHING;
  RETURN QUERY SELECT bm.business_id, _b.name::text, bm.status
    FROM public.business_members bm WHERE bm.business_id = _b.id AND bm.user_id = _uid;
END $$;
REVOKE EXECUTE ON FUNCTION public.join_business_with_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_business_with_code(text) TO authenticated;

CREATE FUNCTION public.guard_business_member_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
END $$;
REVOKE EXECUTE ON FUNCTION public.guard_business_member_change() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER business_members_guard BEFORE INSERT OR UPDATE ON public.business_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_business_member_change();

DROP POLICY "Owners and managers can insert members" ON public.business_members;
CREATE POLICY "Owners and managers can insert members" ON public.business_members
  FOR INSERT TO authenticated WITH CHECK (
    public.has_business_permission(auth.uid(), business_id, 'manage_staff')
    OR (user_id = auth.uid() AND member_role = 'owner'
        AND EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = business_id AND b.user_id = auth.uid())));

DROP POLICY "Owners and managers can delete members" ON public.business_members;
CREATE POLICY "Owners and managers can delete members" ON public.business_members
  FOR DELETE TO authenticated USING (
    public.has_business_permission(auth.uid(), business_id, 'manage_staff') AND member_role <> 'owner');