CREATE OR REPLACE FUNCTION public.guard_appointment_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _biz uuid; _k1 bigint; _k2 bigint; _check_conflict boolean; _check_rel boolean;
BEGIN
  IF NEW.end_time <= NEW.start_time THEN RAISE EXCEPTION 'appointment_invalid_time'; END IF;

  IF NEW.business_id IS NULL THEN
    SELECT b.id INTO NEW.business_id FROM public.businesses b WHERE b.user_id = NEW.user_id ORDER BY b.created_at LIMIT 1;
  END IF;
  IF NEW.business_id IS NULL THEN RAISE EXCEPTION 'appointment_business_mismatch'; END IF;

  _check_rel := TG_OP = 'INSERT'
    OR NEW.business_id IS DISTINCT FROM OLD.business_id
    OR NEW.client_id IS DISTINCT FROM OLD.client_id
    OR NEW.service_id IS DISTINCT FROM OLD.service_id
    OR NEW.staff_id IS DISTINCT FROM OLD.staff_id;
  IF _check_rel THEN
    IF NOT EXISTS (SELECT 1 FROM public.clients c JOIN public.businesses b ON b.user_id = c.user_id
                   WHERE c.id = NEW.client_id AND b.id = NEW.business_id) THEN
      RAISE EXCEPTION 'appointment_business_mismatch'; END IF;
    IF NEW.service_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.services s JOIN public.businesses b ON b.user_id = s.user_id
                   WHERE s.id = NEW.service_id AND b.id = NEW.business_id) THEN
      RAISE EXCEPTION 'appointment_business_mismatch'; END IF;
    IF NEW.staff_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.staff_members st
                   WHERE st.id = NEW.staff_id AND st.business_id = NEW.business_id) THEN
      RAISE EXCEPTION 'appointment_business_mismatch'; END IF;
  END IF;

  IF NEW.staff_id IS NULL OR NEW.status = 'cancelado' THEN RETURN NEW; END IF;
  _check_conflict := TG_OP = 'INSERT'
    OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
    OR NEW.appointment_date IS DISTINCT FROM OLD.appointment_date
    OR NEW.start_time IS DISTINCT FROM OLD.start_time
    OR NEW.end_time IS DISTINCT FROM OLD.end_time
    OR OLD.status = 'cancelado';
  IF NOT _check_conflict THEN RETURN NEW; END IF;

  _k1 := pg_catalog.hashtextextended(NEW.staff_id::text || NEW.appointment_date::text, 0);
  IF TG_OP = 'UPDATE' AND OLD.staff_id IS NOT NULL
     AND (OLD.staff_id, OLD.appointment_date) IS DISTINCT FROM (NEW.staff_id, NEW.appointment_date) THEN
    _k2 := pg_catalog.hashtextextended(OLD.staff_id::text || OLD.appointment_date::text, 0);
    PERFORM pg_catalog.pg_advisory_xact_lock(LEAST(_k1, _k2));
    PERFORM pg_catalog.pg_advisory_xact_lock(GREATEST(_k1, _k2));
  ELSE
    PERFORM pg_catalog.pg_advisory_xact_lock(_k1);
  END IF;

  IF EXISTS (SELECT 1 FROM public.appointments a
             WHERE a.staff_id = NEW.staff_id AND a.appointment_date = NEW.appointment_date
               AND a.id <> NEW.id AND a.status <> 'cancelado'
               AND a.start_time < NEW.end_time AND NEW.start_time < a.end_time) THEN
    RAISE EXCEPTION 'appointment_conflict';
  END IF;
  RETURN NEW;
END $function$;

REVOKE ALL ON FUNCTION public.guard_appointment_change() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER appointments_guard BEFORE INSERT OR UPDATE ON public.appointments
FOR EACH ROW EXECUTE FUNCTION public.guard_appointment_change();