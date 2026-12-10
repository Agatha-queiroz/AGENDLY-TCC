DO $t13$
DECLARE
  old_definition text;
  new_definition text;
  appointments_before text;
  clients_before text;
BEGIN
  LOCK TABLE public.clients, public.appointments IN ACCESS EXCLUSIVE MODE;
  SELECT pg_get_constraintdef(oid) INTO old_definition FROM pg_constraint
    WHERE conrelid = 'public.appointments'::regclass AND conname = 'appointments_client_id_fkey';
  IF old_definition IS DISTINCT FROM 'FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE' THEN
    RAISE EXCEPTION 'T13 unexpected existing foreign key: %', old_definition;
  END IF;
  SELECT md5(coalesce(string_agg(to_jsonb(a)::text, '|' ORDER BY a.id), '')) INTO appointments_before FROM public.appointments a;
  SELECT md5(coalesce(string_agg(to_jsonb(c)::text, '|' ORDER BY c.id), '')) INTO clients_before FROM public.clients c;

  ALTER TABLE public.appointments DROP CONSTRAINT appointments_client_id_fkey;
  ALTER TABLE public.appointments ADD CONSTRAINT appointments_client_id_fkey
    FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE RESTRICT;

  SELECT pg_get_constraintdef(oid) INTO new_definition FROM pg_constraint
    WHERE conrelid = 'public.appointments'::regclass AND conname = 'appointments_client_id_fkey' AND convalidated;
  IF new_definition IS DISTINCT FROM 'FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT' THEN
    RAISE EXCEPTION 'T13 unexpected installed foreign key: %', new_definition;
  END IF;
  IF appointments_before IS DISTINCT FROM (SELECT md5(coalesce(string_agg(to_jsonb(a)::text, '|' ORDER BY a.id), '')) FROM public.appointments a)
    OR clients_before IS DISTINCT FROM (SELECT md5(coalesce(string_agg(to_jsonb(c)::text, '|' ORDER BY c.id), '')) FROM public.clients c) THEN
    RAISE EXCEPTION 'T13 existing records changed';
  END IF;

  -- Exercise the installed FK definition on temporary rows only, never real data.
  CREATE TEMP TABLE t13_clients (id uuid PRIMARY KEY) ON COMMIT DROP;
  CREATE TEMP TABLE t13_appointments (id uuid PRIMARY KEY, client_id uuid NOT NULL) ON COMMIT DROP;
  EXECUTE 'ALTER TABLE pg_temp.t13_appointments ADD CONSTRAINT t13_history_test ' ||
    replace(new_definition, 'REFERENCES clients(id)', 'REFERENCES pg_temp.t13_clients(id)');
  INSERT INTO pg_temp.t13_clients VALUES ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');
  INSERT INTO pg_temp.t13_appointments VALUES ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002');
  DELETE FROM pg_temp.t13_clients WHERE id = '00000000-0000-0000-0000-000000000001';
  IF EXISTS (SELECT 1 FROM pg_temp.t13_clients WHERE id = '00000000-0000-0000-0000-000000000001') THEN
    RAISE EXCEPTION 'T13 client without history was not deleted';
  END IF;
  BEGIN
    DELETE FROM pg_temp.t13_clients WHERE id = '00000000-0000-0000-0000-000000000002';
    RAISE EXCEPTION 'T13 client with history deletion was not blocked';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
  IF (SELECT count(*) FROM pg_temp.t13_clients) <> 1 OR (SELECT count(*) FROM pg_temp.t13_appointments) <> 1 THEN
    RAISE EXCEPTION 'T13 temporary history was not preserved';
  END IF;
END;
$t13$;