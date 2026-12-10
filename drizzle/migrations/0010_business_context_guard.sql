CREATE FUNCTION public.enforce_business_context()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _uid  uuid := auth.uid();
  _perm text := NULLIF(TG_ARGV[0], '');
  _ids  uuid[];
BEGIN
  IF _uid IS NULL THEN
    -- Manutenção só em contexto administrativo identificado (JWT service_role ou sessão do banco administrativa)
    IF auth.role() = 'service_role' OR session_user IN ('postgres', 'supabase_admin') THEN
      IF TG_OP = 'UPDATE' AND NEW.business_id IS DISTINCT FROM OLD.business_id AND OLD.business_id IS NOT NULL THEN
        RAISE EXCEPTION 'business_id_immutable';
      END IF;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.business_id IS DISTINCT FROM OLD.business_id THEN
      RAISE EXCEPTION 'business_id_immutable';
    END IF;
    IF NEW.business_id IS NULL THEN RETURN NEW; END IF;
  ELSIF NEW.business_id IS NULL THEN
    SELECT pg_catalog.array_agg(b.id) INTO _ids
      FROM public.businesses b
     WHERE (b.user_id = _uid
            OR EXISTS (SELECT 1 FROM public.business_members bm
                        WHERE bm.business_id = b.id AND bm.user_id = _uid AND bm.status = 'ativo'))
       AND CASE WHEN _perm IS NULL THEN public.is_business_member(_uid, b.id)
                ELSE public.has_business_permission(_uid, b.id, _perm) END;
    IF _ids IS NULL OR pg_catalog.cardinality(_ids) = 0 THEN
      RAISE EXCEPTION 'business_forbidden';
    ELSIF pg_catalog.cardinality(_ids) > 1 THEN
      RAISE EXCEPTION 'business_context_required';
    END IF;
    NEW.business_id := _ids[1];
    RETURN NEW;
  END IF;

  IF NOT COALESCE(CASE WHEN _perm IS NULL THEN public.is_business_member(_uid, NEW.business_id)
                       ELSE public.has_business_permission(_uid, NEW.business_id, _perm) END, false) THEN
    RAISE EXCEPTION 'business_forbidden';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.enforce_business_context() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_business_context() TO service_role;

CREATE TRIGGER clients_business_context BEFORE INSERT OR UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.enforce_business_context('manage_clients');
CREATE TRIGGER services_business_context BEFORE INSERT OR UPDATE ON public.services
  FOR EACH ROW EXECUTE FUNCTION public.enforce_business_context('manage_services');
CREATE TRIGGER time_blocks_business_context BEFORE INSERT OR UPDATE ON public.time_blocks
  FOR EACH ROW EXECUTE FUNCTION public.enforce_business_context('edit_agenda');
CREATE TRIGGER tasks_business_context BEFORE INSERT OR UPDATE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.enforce_business_context('');

DO $$
DECLARE _f oid := 'public.enforce_business_context()'::regprocedure; _err text := '';
BEGIN
  IF NOT (SELECT prosecdef FROM pg_catalog.pg_proc WHERE oid = _f) THEN _err := _err || ' not_secdef'; END IF;
  IF (SELECT proconfig FROM pg_catalog.pg_proc WHERE oid = _f) IS DISTINCT FROM ARRAY['search_path=""'] THEN _err := _err || ' search_path'; END IF;
  IF pg_catalog.has_function_privilege('anon', _f, 'EXECUTE') THEN _err := _err || ' anon_exec'; END IF;
  IF pg_catalog.has_function_privilege('authenticated', _f, 'EXECUTE') THEN _err := _err || ' auth_exec'; END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) a WHERE p.oid = _f AND a.grantee = 0) THEN _err := _err || ' public_exec'; END IF;
  IF NOT pg_catalog.has_function_privilege('service_role', _f, 'EXECUTE') THEN _err := _err || ' service_role_missing'; END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_trigger WHERE tgfoid = _f AND NOT tgisinternal) <> 4 THEN _err := _err || ' triggers'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clients WHERE id = '8b719dff-7553-492d-aa36-14bd31e5c112' AND business_id IS NULL)
     OR NOT EXISTS (SELECT 1 FROM public.services WHERE id = 'e0775298-f852-4269-98eb-87cb3cb42ecf' AND business_id IS NULL)
     OR NOT EXISTS (SELECT 1 FROM public.tasks WHERE id = 'e8d3ac04-208d-49e3-8cfe-e1ac41ab8650' AND business_id IS NULL)
     OR NOT EXISTS (SELECT 1 FROM public.appointments WHERE id = '894c16ad-c9db-42c1-8f8a-1d17dc371e93' AND business_id IS NULL)
     OR (SELECT count(*) FROM public.clients WHERE business_id IS NULL) <> 1
     OR (SELECT count(*) FROM public.services WHERE business_id IS NULL) <> 1
     OR (SELECT count(*) FROM public.tasks WHERE business_id IS NULL) <> 1 THEN _err := _err || ' orphans_changed'; END IF;
  IF _err <> '' THEN RAISE EXCEPTION 'post_check_failed:%', _err; END IF;
END $$;