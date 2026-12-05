CREATE OR REPLACE FUNCTION public.guard_custom_role_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _uid uuid := auth.uid(); _biz uuid; _new_priv boolean := false; _old_priv boolean := false;
BEGIN
  IF _uid IS NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.business_id IS DISTINCT FROM OLD.business_id THEN
    RAISE EXCEPTION 'business_id_immutable';
  END IF;
  _biz := CASE WHEN TG_OP = 'INSERT' THEN NEW.business_id ELSE OLD.business_id END;
  IF EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = _biz AND b.user_id = _uid) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    _new_priv := COALESCE((NEW.permissions->>'manage_staff')::boolean, false)
              OR COALESCE((NEW.permissions->>'manage_settings')::boolean, false);
  END IF;
  IF TG_OP <> 'INSERT' THEN
    _old_priv := COALESCE((OLD.permissions->>'manage_staff')::boolean, false)
              OR COALESCE((OLD.permissions->>'manage_settings')::boolean, false);
  END IF;
  IF _new_priv OR _old_priv THEN
    RAISE EXCEPTION 'privileged_role_owner_only';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

REVOKE EXECUTE ON FUNCTION public.guard_custom_role_change() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER custom_roles_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.custom_roles
FOR EACH ROW EXECUTE FUNCTION public.guard_custom_role_change();