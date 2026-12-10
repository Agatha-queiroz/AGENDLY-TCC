ALTER TABLE public.clients     ADD COLUMN IF NOT EXISTS business_id uuid REFERENCES public.businesses(id);
ALTER TABLE public.services    ADD COLUMN IF NOT EXISTS business_id uuid REFERENCES public.businesses(id);
ALTER TABLE public.tasks       ADD COLUMN IF NOT EXISTS business_id uuid REFERENCES public.businesses(id);
ALTER TABLE public.time_blocks ADD COLUMN IF NOT EXISTS business_id uuid REFERENCES public.businesses(id);

WITH single AS (
  SELECT user_id, min(id::text)::uuid AS business_id
  FROM public.businesses GROUP BY user_id HAVING count(*) = 1
)
UPDATE public.clients t SET business_id = s.business_id
  FROM single s WHERE t.user_id = s.user_id AND t.business_id IS NULL;
WITH single AS (
  SELECT user_id, min(id::text)::uuid AS business_id
  FROM public.businesses GROUP BY user_id HAVING count(*) = 1
)
UPDATE public.services t SET business_id = s.business_id
  FROM single s WHERE t.user_id = s.user_id AND t.business_id IS NULL;
WITH single AS (
  SELECT user_id, min(id::text)::uuid AS business_id
  FROM public.businesses GROUP BY user_id HAVING count(*) = 1
)
UPDATE public.tasks t SET business_id = s.business_id
  FROM single s WHERE t.user_id = s.user_id AND t.business_id IS NULL;
WITH single AS (
  SELECT user_id, min(id::text)::uuid AS business_id
  FROM public.businesses GROUP BY user_id HAVING count(*) = 1
)
UPDATE public.time_blocks t SET business_id = s.business_id
  FROM single s
 WHERE t.user_id = s.user_id AND t.business_id IS NULL
   AND (t.staff_id IS NULL OR EXISTS (
        SELECT 1 FROM public.staff_members st
         WHERE st.id = t.staff_id AND st.business_id = s.business_id));

CREATE INDEX IF NOT EXISTS clients_business_id_idx     ON public.clients (business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS services_business_id_idx    ON public.services (business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tasks_business_id_idx       ON public.tasks (business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS time_blocks_business_id_idx ON public.time_blocks (business_id, block_date);

DO $$
DECLARE _c int; _s int; _t int; _b int;
BEGIN
  SELECT count(*) INTO _c FROM public.clients WHERE business_id IS NULL;
  SELECT count(*) INTO _s FROM public.services WHERE business_id IS NULL;
  SELECT count(*) INTO _t FROM public.tasks WHERE business_id IS NULL;
  SELECT count(*) INTO _b FROM public.time_blocks WHERE business_id IS NULL;
  IF (_c, _s, _t, _b) IS DISTINCT FROM (1, 1, 1, 0) THEN
    RAISE EXCEPTION 'backfill_unexpected: clients=%, services=%, tasks=%, time_blocks=%', _c, _s, _t, _b;
  END IF;
END $$;