-- Snapshot antes das migrations 0005–0007 (08/12/2026).
-- appointments: sem triggers. 9 linhas com business_id NULL (IDs abaixo, para rollback da 0006).
-- Rollback 0005: DROP TRIGGER appointments_guard ON public.appointments; DROP FUNCTION public.guard_appointment_change();
-- Rollback 0006: UPDATE public.appointments SET business_id = NULL WHERE id IN (<lista em appointments_backfill_0006>);
-- Rollback 0007: reaplicar a função abaixo (versão da 0003).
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
-- appointments_backfill_0006 (IDs com business_id NULL antes da 0006):
-- 894c16ad-c9db-42c1-8f8a-1d17dc371e93, ef552ce3-129a-470f-be33-ea7be76f504e, 678085d2-dac9-4228-b2fa-25cab5af4549,
-- 30cc3b2b-0d1e-4f7a-bce4-a822ae691c70, 24909bf2-a850-4ccd-9e8f-34926bd9fbcf, 137d3163-a127-4928-a8bc-87df397f6960,
-- 8415c00c-9fac-4934-bf98-91d7d4f1de29, d87d2bf0-df30-48aa-95f1-5fa182cd72f0, ff0aaabb-9e91-4cc3-92f5-ede36086219b
