# Etapa 1 — Segurança e vínculo de funcionários (versão 5, revisão final)

## 1. Pré-requisitos verificados nesta revisão (somente leitura)
- `business_members`: 0 duplicidades por (empresa, usuário). Há 1 duplicidade por (empresa, e-mail): membros `c3a06dde…` e `5eb0d81a…`, ambos `pendente`, sem conta.
- `staff_members`: 0 duplicidades por `member_id`. Cada membro duplicado tem um registro operacional próprio (`83dfcc2d…` → c3a06dde, `d6d7c561…` → 5eb0d81a), ambos `pendente`.
- `staff_members.user_id` = dono da empresa em 100% das linhas.
- Cargos de sistema: Gerente e Recepcionista têm `view_agenda` e `edit_agenda`; Profissional tem só `view_agenda`. Não existe permissão que diferencie "agenda inteira" de "própria agenda".
- Agendamentos sem profissional: 7.
- Órfãos sem empresa identificável: 1 agendamento, 1 cliente, 1 serviço.
- As políticas atuais de todas as tabelas foram listadas e são removidas uma a uma no item 1 de M3.

## 1b. Verificado nesta revisão
- Funções em `public` (6): todas SECURITY DEFINER com `search_path=public` e EXECUTE para PUBLIC, anon, authenticated e service_role.
- Códigos: 3 empresas, 3 códigos distintos, 0 fora de `^AGD-[A-HJ-NP-Z2-9]{6}$`; índice único `businesses_access_code_idx` existe. `generate_business_code` usa 24 letras (sem I e O) + 8 dígitos = 32.
- `custom_roles.permissions`: 100% objetos com valores booleanos, só as 8 chaves conhecidas. Todos os cargos são de sistema; só Gerente e Recepcionista têm `edit_agenda`.
- `availability_requests`: 0 linhas; colunas conferidas.
- RLS habilitado nas 14 tabelas.
- Órfãos: appointment `894c16ad-c9db-42c1-8f8a-1d17dc371e93`, client `8b719dff-7553-492d-aa36-14bd31e5c112`, service `e0775298-f852-4269-98eb-87cb3cb42ecf`.

## 1c. Problemas encontrados na v4 e correções
| # | Problema | Correção |
|---|---|---|
| 1 | `custom_roles`: UPDATE podia trocar `business_id`/`is_system`, editar cargos de sistema e conceder permissões que o autor não tem | trigger `_guard_custom_roles`, grant de UPDATE só em `name, description, permissions` |
| 2 | `availability_requests`: UPDATE livre em todos os campos | sem UPDATE/DELETE direto; RPCs com transições fixas |
| 3 | `_check_code`: chamadas simultâneas podiam passar do limite | `pg_advisory_xact_lock` por conta |
| 4 | Pós-checagem de M3 por contagem | lista esperada comparada nos dois sentidos + comando, papel, expressão, RLS e privilégios |
| 5 | Grants só nas funções citadas | auditoria de todas as funções de `public` + `ALTER DEFAULT PRIVILEGES` |
| 6 | `[A-Z2-9]` = 34 caracteres | `[A-HJ-NP-Z2-9]` = 32, igual a `generate_business_code` |
| 7 | Esquema presumido | M0 com pré-checagens que abortam |
| 8 | Regra de agenda repetida em dois lugares | helper único `my_can_see_staff_agenda` |
| 9 | Órfãos | ids fixos verificados antes/depois de M1–M3; M4 bloqueada |
| 10 | Fechamento da brecha | M3a logo após M2, removendo todas as escritas diretas em `business_members` |
| 11 | Gerente podia trocar o próprio cargo | `update_business_member` recusa o próprio vínculo e cargo acima das permissões do autor |

## 2. Decisões de projeto
1. **Vínculos só por RPC.** Fica uma única política de SELECT em `business_members`; não há política de INSERT, UPDATE ou DELETE. A alteração de cargo e dados é feita pela RPC `update_business_member`, que aceita só nome, telefone e cargo e nunca altera owner, status ou `user_id`.
2. **Agenda.** Nova permissão `view_all_agenda`.
   - Quem tem `view_all_agenda` vê toda a agenda da empresa.
   - Quem tem só `view_agenda` vê apenas os agendamentos com `staff_id` igual ao seu próprio registro.
   - Backfill: só os cargos de sistema Gerente e Recepcionista recebem `view_all_agenda` (M0 aborta se outro cargo tiver `edit_agenda`). Agendamentos sem profissional ficam visíveis apenas para quem tem `view_all_agenda`.
3. **`staff_members.user_id`.** Continua significando "conta da empresa/dono que gerencia o registro" e é sempre `businesses.user_id`, mesmo na criação via claim ou aprovação. A conta do funcionário é identificada somente por `staff_members.member_id → business_members.user_id`. Assim, o dono e o funcionário ficam separados e a conta do funcionário nunca é gravada em `staff_members.user_id`. A coluna recebe um COMMENT.
4. **Clientes.** A tabela completa exige `manage_clients`. A agenda recebe só id e nome pela função `agenda_client_names`. Quem tem só a própria agenda recebe apenas os clientes dos seus próprios agendamentos.
5. **Exclusão.** As novas chaves estrangeiras usam `ON DELETE RESTRICT`. Uma empresa com clientes, serviços ou bloqueios não pode ser apagada sem decisão explícita, e o app não oferece exclusão de empresa. As chaves que já existem não são alteradas nesta etapa.
6. **Códigos de acesso.**
   - Os códigos têm 6 caracteres de um alfabeto de 32 (`A-H J-N P-Z 2-9`), 32⁶ ≈ 1,07 bilhão de combinações.
   - A tabela `access_code_attempts` registra cada tentativa. Com 5 falhas em 15 minutos por conta, ou 20 em 24 horas, o resultado é `bloqueado_temporariamente`.
   - Atomicidade: `pg_advisory_xact_lock` por conta serializa as chamadas; contagem e registro ocorrem sob a trava, então chamadas paralelas não ultrapassam o limite.
   - Limitação: o limite é por conta. Com muitas contas confirmadas o atacante multiplica tentativas (100 contas ≈ 2.000/dia; acerto esperado em ~500 mil dias). Melhoria futura: alerta quando falhas globais por hora passarem de um limiar.
   - A validação só é feita dentro de `claim_staff_invite` e `request_business_join`, exige conta com e-mail confirmado e devolve `codigo_invalido` sem levantar erro, para que a tentativa fique gravada.
   - `validate_business_access_code` deixa de ser acessível a usuários. Por isso o cadastro não valida mais o código antes da conta existir.
   - Nenhuma resposta inclui o `business_id`. O nome da empresa só aparece após um código válido.
7. **Status.**
   - `business_members`: `pendente` (convite), `aguardando_aprovacao`, `solicitado`, `ativo`, `recusado`, `removido`.
   - `staff_members`: `pendente`, `ativo`, `inativo`.

## 3. Sequência de execução e reversão
```text
0   Snapshot: pg_policies, grants de tabela/coluna/função, linhas afetadas → relatório
M1  M0 (pré-checagem) + estrutura aditiva + saneamento + pós-checagem
M2  Tabela de tentativas, helpers, RPCs, triggers, constraints, grants individuais
M3a DROP das 3 políticas de escrita de business_members + REVOKE (brecha fechada)
F1  Frontend: cadastro, claim, convites, aprovação, edição de membro (minutos após M3a)
M3  Troca de todas as políticas + grants por coluna + pós-checagem completa
F2  Telas enviam business_id; agenda própria/total; agenda_client_names
──  M4 BLOQUEADA até decisão expressa sobre os 3 órfãos
```
M1–M3 não dependem de M4: as políticas comparam `business_id` com a empresa do usuário, e linhas com `business_id` nulo simplesmente não aparecem para ninguém.

| Etapa | Se falhar | Reversão após aplicada |
|---|---|---|
| M1 | nada aplicado (transação) | colunas/índices ficam (aditivos); status `removido`/`inativo` voltam a `pendente` pelo snapshot; `view_all_agenda` removido com `permissions - 'view_all_agenda'` |
| M2 | nada aplicado | `DROP TRIGGER custom_roles_guard`, `DROP FUNCTION` das novas, `DROP TABLE access_code_attempts`, `DROP CONSTRAINT` de availability_requests; só antes de M3 ou após R3 |
| M3a | nada aplicado | R3a: política de INSERT apenas com `manage_staff` (nunca a original) |
| F1 | código anterior restaurado pelo histórico | — |
| M3 | nada aplicado (pós-checagem aborta) | R3: recria as políticas do snapshot exceto as 3 de escrita de business_members; restaura grants de tabela |
| M4 | aborta com órfãos | `DROP NOT NULL` |

## 4. SQL

### M0 — pré-checagem do esquema (primeira instrução de M1; aborta se divergir)
```sql
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('businesses','user_id','uuid','NO'),('businesses','access_code','text','YES'),
    ('businesses','require_staff_approval','boolean','NO'),('businesses','name','text','NO'),
    ('business_members','business_id','uuid','NO'),('business_members','user_id','uuid','YES'),
    ('business_members','member_role','text','NO'),('business_members','custom_role_id','uuid','YES'),
    ('business_members','email','text','NO'),('business_members','full_name','text','NO'),
    ('business_members','phone','text','NO'),('business_members','avatar_url','text','NO'),
    ('business_members','status','text','NO'),
    ('staff_members','user_id','uuid','NO'),('staff_members','business_id','uuid','YES'),
    ('staff_members','member_id','uuid','YES'),('staff_members','role','text','NO'),
    ('staff_members','email','text','NO'),('staff_members','avatar_url','text','NO'),
    ('staff_members','status','text','NO'),('staff_members','is_available','boolean','NO'),
    ('custom_roles','business_id','uuid','NO'),('custom_roles','permissions','jsonb','NO'),
    ('custom_roles','is_system','boolean','NO'),
    ('appointments','business_id','uuid','YES'),('appointments','staff_id','uuid','YES'),
    ('appointments','client_id','uuid','NO'),('appointments','service_id','uuid','YES'),
    ('time_blocks','staff_id','uuid','YES'),('time_blocks','user_id','uuid','NO'),
    ('clients','user_id','uuid','NO'),('services','user_id','uuid','NO'),
    ('availability_requests','requester_user_id','uuid','NO'),('availability_requests','staff_id','uuid','NO'),
    ('availability_requests','status','text','NO'),('availability_requests','reviewed_by','uuid','YES'),
    ('availability_requests','reviewed_at','timestamp with time zone','YES'),
    ('availability_requests','expires_at','timestamp with time zone','NO'),
    ('profiles','full_name','text','NO')) v(t,c,ty,nl)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
       AND table_name=r.t AND column_name=r.c AND data_type=r.ty AND is_nullable=r.nl)
    THEN RAISE EXCEPTION 'coluna divergente: %.%', r.t, r.c; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
     AND ((table_name IN ('clients','services','time_blocks') AND column_name='business_id')
       OR (table_name='time_blocks' AND column_name='scope')))
  THEN RAISE EXCEPTION 'coluna de M1 já existe'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND NOT relrowsecurity)
  THEN RAISE EXCEPTION 'tabela sem RLS'; END IF;
  IF EXISTS (SELECT 1 FROM public.custom_roles WHERE jsonb_typeof(permissions)<>'object'
     OR EXISTS (SELECT 1 FROM jsonb_each(permissions) e WHERE jsonb_typeof(e.value)<>'boolean'
        OR e.key NOT IN ('view_agenda','edit_agenda','manage_staff','manage_clients','manage_services',
                         'view_reports','manage_settings','view_finances')))
  THEN RAISE EXCEPTION 'permissions com formato inesperado'; END IF;
  IF EXISTS (SELECT 1 FROM public.custom_roles WHERE COALESCE((permissions->>'edit_agenda')::boolean,false)
             AND NOT (is_system AND name IN ('Gerente','Recepcionista')))
  THEN RAISE EXCEPTION 'cargo inesperado com edit_agenda'; END IF;
  IF EXISTS (SELECT 1 FROM public.businesses WHERE access_code IS NOT NULL AND access_code !~ '^AGD-[A-HJ-NP-Z2-9]{6}$')
  OR EXISTS (SELECT 1 FROM public.businesses WHERE access_code IS NOT NULL GROUP BY upper(access_code) HAVING count(*)>1)
  THEN RAISE EXCEPTION 'códigos fora do padrão ou repetidos'; END IF;
  IF EXISTS (SELECT 1 FROM public.business_members WHERE status NOT IN ('ativo','pendente') OR member_role NOT IN ('owner','staff'))
  OR EXISTS (SELECT 1 FROM public.staff_members WHERE status NOT IN ('ativo','pendente'))
  OR EXISTS (SELECT 1 FROM public.availability_requests)
  THEN RAISE EXCEPTION 'estados divergentes'; END IF;
  IF (SELECT count(*) FROM public.appointments WHERE id='894c16ad-c9db-42c1-8f8a-1d17dc371e93' AND business_id IS NULL)
   + (SELECT count(*) FROM public.clients  WHERE id='8b719dff-7553-492d-aa36-14bd31e5c112')
   + (SELECT count(*) FROM public.services WHERE id='e0775298-f852-4269-98eb-87cb3cb42ecf') <> 3
  THEN RAISE EXCEPTION 'órfãos divergentes'; END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace) <> 6
  THEN RAISE EXCEPTION 'funções em public divergentes'; END IF;
END $$;
```

### M1 — estrutura e saneamento
```sql
-- 1. pré-checagens (abortam se o banco divergir do verificado)
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.business_members WHERE user_id IS NOT NULL
             GROUP BY business_id,user_id HAVING count(*)>1)
  THEN RAISE EXCEPTION 'duplicidade (empresa,usuário) inesperada'; END IF;
  IF EXISTS (SELECT 1 FROM public.staff_members WHERE member_id IS NOT NULL
             GROUP BY member_id HAVING count(*)>1)
  THEN RAISE EXCEPTION 'duplicidade de member_id em staff_members'; END IF;
  IF (SELECT count(*) FROM (SELECT 1 FROM public.business_members
        GROUP BY business_id,lower(email) HAVING count(*)>1) d) <> 1
  THEN RAISE EXCEPTION 'conjunto de duplicidades por e-mail mudou'; END IF;
  IF EXISTS (SELECT 1 FROM public.business_members
             WHERE id IN ('c3a06dde-9ecf-4312-9246-575c80161833','5eb0d81a-6c90-4d39-acae-84d342525ac4')
               AND (user_id IS NOT NULL OR status<>'pendente'))
  THEN RAISE EXCEPTION 'membros duplicados mudaram de estado'; END IF;
  IF EXISTS (SELECT 1 FROM public.staff_members s JOIN public.businesses b ON b.id=s.business_id
             WHERE s.user_id<>b.user_id)
  THEN RAISE EXCEPTION 'staff_members.user_id diverge do dono'; END IF;
END $$;

-- 2. duplicidade: mantém o vínculo mais antigo; o outro e seu registro operacional são desativados
CREATE TEMP TABLE _dup ON COMMIT DROP AS
  SELECT id, row_number() OVER (ORDER BY created_at, id) AS rn
  FROM public.business_members
  WHERE id IN ('c3a06dde-9ecf-4312-9246-575c80161833','5eb0d81a-6c90-4d39-acae-84d342525ac4');
UPDATE public.business_members SET status='removido', updated_at=now()
 WHERE id IN (SELECT id FROM _dup WHERE rn>1);
UPDATE public.staff_members SET status='inativo', is_available=false
 WHERE member_id IN (SELECT id FROM _dup WHERE rn>1);

-- 3. restrições de estado
ALTER TABLE public.business_members
  ADD CONSTRAINT business_members_status_chk
    CHECK (status IN ('pendente','aguardando_aprovacao','solicitado','ativo','recusado','removido')),
  ADD CONSTRAINT business_members_role_chk CHECK (member_role IN ('owner','staff'));
ALTER TABLE public.business_members ALTER COLUMN status SET DEFAULT 'pendente';
ALTER TABLE public.staff_members
  ADD CONSTRAINT staff_members_status_chk CHECK (status IN ('pendente','ativo','inativo'));

-- 4. índices únicos (só após o saneamento)
CREATE UNIQUE INDEX bm_biz_user_uq  ON public.business_members(business_id,user_id)
  WHERE user_id IS NOT NULL AND status<>'removido';
CREATE UNIQUE INDEX bm_biz_email_uq ON public.business_members(business_id,lower(email))
  WHERE status<>'removido';
CREATE UNIQUE INDEX sm_member_uq    ON public.staff_members(member_id) WHERE member_id IS NOT NULL;

-- 5. business_id nas tabelas operacionais (RESTRICT: nada some em cascata)
ALTER TABLE public.clients     ADD COLUMN business_id uuid REFERENCES public.businesses(id) ON DELETE RESTRICT;
ALTER TABLE public.services    ADD COLUMN business_id uuid REFERENCES public.businesses(id) ON DELETE RESTRICT;
ALTER TABLE public.time_blocks ADD COLUMN business_id uuid REFERENCES public.businesses(id) ON DELETE RESTRICT,
                               ADD COLUMN scope text NOT NULL DEFAULT 'individual'
                                 CHECK (scope IN ('empresa','individual'));
CREATE INDEX clients_business_idx      ON public.clients(business_id);
CREATE INDEX services_business_idx     ON public.services(business_id);
CREATE INDEX time_blocks_business_idx  ON public.time_blocks(business_id);
CREATE INDEX appointments_business_idx ON public.appointments(business_id);
CREATE INDEX appointments_staff_idx    ON public.appointments(staff_id);

-- 6. backfill determinístico (businesses.user_id é UNIQUE)
UPDATE public.clients c      SET business_id=b.id FROM public.businesses b WHERE b.user_id=c.user_id AND c.business_id IS NULL;
UPDATE public.services s     SET business_id=b.id FROM public.businesses b WHERE b.user_id=s.user_id AND s.business_id IS NULL;
UPDATE public.appointments a SET business_id=b.id FROM public.businesses b WHERE b.user_id=a.user_id AND a.business_id IS NULL;
UPDATE public.time_blocks t  SET business_id=s.business_id, scope='individual'
  FROM public.staff_members s
 WHERE t.staff_id=s.id AND t.business_id IS NULL AND s.business_id IS NOT NULL;
UPDATE public.time_blocks t  SET business_id=b.id, scope='empresa'
  FROM public.businesses b
 WHERE t.staff_id IS NULL AND t.business_id IS NULL AND b.user_id=t.user_id;

-- 7. view_all_agenda só para Gerente/Recepcionista de sistema (conferido em M0)
UPDATE public.custom_roles
   SET permissions = permissions || jsonb_build_object('view_all_agenda', is_system AND name IN ('Gerente','Recepcionista'));

-- 8. pós-checagem de M1
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.appointments WHERE id='894c16ad-c9db-42c1-8f8a-1d17dc371e93' AND business_id IS NOT NULL)
  OR EXISTS (SELECT 1 FROM public.clients  WHERE id='8b719dff-7553-492d-aa36-14bd31e5c112' AND business_id IS NOT NULL)
  OR EXISTS (SELECT 1 FROM public.services WHERE id='e0775298-f852-4269-98eb-87cb3cb42ecf' AND business_id IS NOT NULL)
  THEN RAISE EXCEPTION 'órfão foi associado'; END IF;
  IF EXISTS (SELECT 1 FROM public.staff_members s JOIN public.business_members m ON m.id=s.member_id
             WHERE m.status='removido' AND s.status<>'inativo')
  THEN RAISE EXCEPTION 'profissional ativo ligado a vínculo removido'; END IF;
END $$;


COMMENT ON COLUMN public.staff_members.user_id IS 'Conta da empresa (dono) que gerencia o registro; a conta do funcionário é member_id -> business_members.user_id';
```

### M2 — tentativas, helpers, RPCs e grants
```sql
CREATE TABLE public.access_code_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  success boolean NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.access_code_attempts TO service_role;   -- usuários não acessam
ALTER TABLE public.access_code_attempts ENABLE ROW LEVEL SECURITY;  -- sem políticas = bloqueado
CREATE INDEX access_code_attempts_user_idx ON public.access_code_attempts(user_id, attempted_at DESC);
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon;

CREATE FUNCTION public.my_is_owner(_biz uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.businesses WHERE id=_biz AND user_id=auth.uid())
    OR EXISTS (SELECT 1 FROM public.business_members WHERE business_id=_biz AND user_id=auth.uid()
               AND member_role='owner' AND status='ativo'))
$$;
CREATE FUNCTION public.my_is_member(_biz uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT public.my_is_owner(_biz) OR EXISTS (
    SELECT 1 FROM public.business_members WHERE business_id=_biz AND user_id=auth.uid() AND status='ativo')
$$;
CREATE FUNCTION public.my_has_perm(_biz uuid, _perm text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT _perm IN ('view_agenda','view_all_agenda','edit_agenda','manage_staff','manage_clients',
                   'manage_services','view_reports','manage_settings','view_finances')
  AND (public.my_is_owner(_biz) OR EXISTS (
    SELECT 1 FROM public.business_members bm
    JOIN public.custom_roles cr ON cr.id=bm.custom_role_id AND cr.business_id=bm.business_id
    WHERE bm.business_id=_biz AND bm.user_id=auth.uid() AND bm.status='ativo'
      AND COALESCE((cr.permissions->>_perm)::boolean,false)))
$$;
CREATE FUNCTION public.my_staff_id(_biz uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT s.id FROM public.staff_members s
  JOIN public.business_members bm ON bm.id=s.member_id
  WHERE s.business_id=_biz AND bm.user_id=auth.uid() AND bm.status='ativo' AND s.status='ativo'
  LIMIT 1
$$;
CREATE FUNCTION public.my_can_see_staff_agenda(_biz uuid, _staff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT public.my_has_perm(_biz,'view_all_agenda')
      OR (_staff IS NOT NULL AND public.my_has_perm(_biz,'view_agenda') AND _staff = public.my_staff_id(_biz))
$$;
CREATE FUNCTION public.my_client_in_business(_client uuid, _biz uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT public.my_is_member(_biz)
     AND EXISTS (SELECT 1 FROM public.clients WHERE id=_client AND business_id=_biz)
$$;

CREATE FUNCTION public._check_code(_code text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_biz uuid; v_fail15 int; v_fail24 int;
        v_code text := upper(trim(COALESCE(_code,'')));
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'não autenticado' USING ERRCODE='42501'; END IF;
  -- serializa chamadas simultâneas da mesma conta até o fim da transação
  PERFORM pg_advisory_xact_lock(hashtextextended('agd_code:'||v_uid::text, 0));
  SELECT count(*) FILTER (WHERE attempted_at > now()-interval '15 minutes'),
         count(*) FILTER (WHERE attempted_at > now()-interval '24 hours')
    INTO v_fail15, v_fail24
    FROM public.access_code_attempts WHERE user_id=v_uid AND NOT success;
  IF v_fail15 >= 5 OR v_fail24 >= 20 THEN RETURN '00000000-0000-0000-0000-000000000000'; END IF;
  IF v_code ~ '^AGD-[A-HJ-NP-Z2-9]{6}$' THEN   -- mesmo alfabeto de generate_business_code
    SELECT id INTO v_biz FROM public.businesses WHERE upper(access_code)=v_code;
  END IF;
  INSERT INTO public.access_code_attempts(user_id,success) VALUES (v_uid, v_biz IS NOT NULL);
  RETURN v_biz;
END $$;


CREATE FUNCTION public._require_confirmed() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_email text; v_conf timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'não autenticado' USING ERRCODE='42501'; END IF;
  SELECT lower(email), email_confirmed_at INTO v_email, v_conf FROM auth.users WHERE id=auth.uid();
  IF v_conf IS NULL THEN RETURN NULL; END IF;
  RETURN v_email;
END $$;

--                | bloqueado_temporariamente | email_nao_confirmado | acesso_encerrado
CREATE FUNCTION public.claim_staff_invite(_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_email text; v_biz uuid; b public.businesses;
        m public.business_members; v_status text; v_staff uuid;
BEGIN
  v_email := public._require_confirmed();
  IF v_email IS NULL THEN RETURN jsonb_build_object('status','email_nao_confirmado'); END IF;
  IF _code IS NULL OR length(_code) > 20 THEN RETURN jsonb_build_object('status','codigo_invalido'); END IF;
  v_biz := public._check_code(_code);
  IF v_biz = '00000000-0000-0000-0000-000000000000' THEN RETURN jsonb_build_object('status','bloqueado_temporariamente'); END IF;
  IF v_biz IS NULL THEN RETURN jsonb_build_object('status','codigo_invalido'); END IF;
  SELECT * INTO b FROM public.businesses WHERE id=v_biz;

  IF EXISTS (SELECT 1 FROM public.business_members WHERE business_id=v_biz
             AND (user_id=v_uid OR lower(email)=v_email) AND status IN ('removido','recusado'))
  THEN RETURN jsonb_build_object('status','acesso_encerrado'); END IF;

  SELECT * INTO m FROM public.business_members
   WHERE business_id=v_biz AND user_id=v_uid AND status IN ('ativo','aguardando_aprovacao','solicitado');
  IF FOUND THEN RETURN jsonb_build_object('status',m.status,'business_name',b.name); END IF;

  SELECT * INTO m FROM public.business_members
   WHERE business_id=v_biz AND lower(email)=v_email AND user_id IS NULL AND status='pendente'
   FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','sem_convite','business_name',b.name); END IF;

  v_status := CASE WHEN b.require_staff_approval THEN 'aguardando_aprovacao' ELSE 'ativo' END;
  UPDATE public.business_members SET user_id=v_uid, status=v_status, updated_at=now() WHERE id=m.id;

  SELECT id INTO v_staff FROM public.staff_members
   WHERE business_id=v_biz AND (member_id=m.id OR (member_id IS NULL AND lower(email)=v_email))
   ORDER BY (member_id IS NOT DISTINCT FROM m.id) DESC, created_at
   LIMIT 1 FOR UPDATE;
  IF v_staff IS NULL THEN
    INSERT INTO public.staff_members(user_id,business_id,member_id,name,email,phone,status)
    VALUES (b.user_id, v_biz, m.id, m.full_name, v_email, m.phone,
            CASE WHEN v_status='ativo' THEN 'ativo' ELSE 'pendente' END);
  ELSE
    -- user_id NÃO é alterado: continua sendo a conta do dono (b.user_id)
    UPDATE public.staff_members
       SET member_id=m.id, user_id=b.user_id,
           status=CASE WHEN v_status='ativo' THEN 'ativo' ELSE 'pendente' END
     WHERE id=v_staff;
  END IF;
  RETURN jsonb_build_object('status',v_status,'business_name',b.name);
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('status','sem_convite');
END $$;

CREATE FUNCTION public.request_business_join(_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_email text; v_biz uuid; v_name text;
BEGIN
  v_email := public._require_confirmed();
  IF v_email IS NULL THEN RETURN jsonb_build_object('status','email_nao_confirmado'); END IF;
  v_biz := public._check_code(_code);
  IF v_biz = '00000000-0000-0000-0000-000000000000' THEN RETURN jsonb_build_object('status','bloqueado_temporariamente'); END IF;
  IF v_biz IS NULL THEN RETURN jsonb_build_object('status','codigo_invalido'); END IF;
  IF EXISTS (SELECT 1 FROM public.business_members WHERE business_id=v_biz
             AND (user_id=v_uid OR lower(email)=v_email) AND status<>'pendente')
  THEN RETURN jsonb_build_object('status','ja_existe'); END IF;
  SELECT full_name INTO v_name FROM public.profiles WHERE id=v_uid;
  INSERT INTO public.business_members(business_id,user_id,email,full_name,member_role,status)
  VALUES (v_biz, v_uid, v_email, COALESCE(v_name,''), 'staff', 'solicitado');
  RETURN jsonb_build_object('status','solicitado');
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('status','ja_existe');
END $$;

CREATE FUNCTION public.invite_business_member(_biz uuid,_email text,_name text,_phone text,_role uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_email text := lower(trim(_email)); v_m uuid; v_owner uuid;
BEGIN
  IF NOT public.my_has_perm(_biz,'manage_staff') THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(v_email)>255 THEN RAISE EXCEPTION 'e-mail inválido'; END IF;
  IF length(trim(COALESCE(_name,''))) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'nome inválido'; END IF;
  IF length(COALESCE(_phone,'')) > 30 THEN RAISE EXCEPTION 'telefone inválido'; END IF;
  IF _role IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.custom_roles WHERE id=_role AND business_id=_biz)
  THEN RAISE EXCEPTION 'cargo inválido'; END IF;
  SELECT user_id INTO v_owner FROM public.businesses WHERE id=_biz;
  INSERT INTO public.business_members(business_id,email,full_name,phone,custom_role_id,member_role,status)
  VALUES (_biz, v_email, trim(_name), COALESCE(trim(_phone),''), _role, 'staff', 'pendente')
  RETURNING id INTO v_m;
  INSERT INTO public.staff_members(user_id,business_id,member_id,name,email,phone,status)
  VALUES (v_owner, _biz, v_m, trim(_name), v_email, COALESCE(trim(_phone),''), 'pendente');
  RETURN v_m;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'já existe convite ou vínculo para este e-mail';
END $$;

CREATE FUNCTION public.update_business_member(_member uuid,_name text,_phone text,_role uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE m public.business_members;
BEGIN
  SELECT * INTO m FROM public.business_members WHERE id=_member FOR UPDATE;
  IF NOT FOUND OR NOT public.my_has_perm(m.business_id,'manage_staff') OR m.member_role='owner'
     OR m.status IN ('removido','recusado')
  THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  IF length(trim(COALESCE(_name,''))) NOT BETWEEN 1 AND 120 OR length(COALESCE(_phone,''))>30
  THEN RAISE EXCEPTION 'dados inválidos'; END IF;
  IF m.user_id = auth.uid() THEN RAISE EXCEPTION 'não é possível alterar o próprio vínculo'; END IF;
  IF _role IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.custom_roles WHERE id=_role AND business_id=m.business_id)
  THEN RAISE EXCEPTION 'cargo inválido'; END IF;
  IF _role IS NOT NULL AND NOT public.my_is_owner(m.business_id) AND public._role_exceeds_mine(_role, m.business_id)
  THEN RAISE EXCEPTION 'cargo com permissões acima das suas' USING ERRCODE='42501'; END IF;
  UPDATE public.business_members SET full_name=trim(_name), phone=COALESCE(trim(_phone),''),
         custom_role_id=_role, updated_at=now() WHERE id=_member;
  UPDATE public.staff_members SET name=trim(_name), phone=COALESCE(trim(_phone),'') WHERE member_id=_member;
END $$;

CREATE FUNCTION public.review_business_member(_member uuid,_approve boolean,_role uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE m public.business_members; v_staff uuid; v_owner uuid;
BEGIN
  SELECT * INTO m FROM public.business_members WHERE id=_member FOR UPDATE;
  IF NOT FOUND OR NOT public.my_has_perm(m.business_id,'manage_staff')
  THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  IF m.status NOT IN ('solicitado','aguardando_aprovacao') THEN RAISE EXCEPTION 'pedido já analisado'; END IF;

  IF NOT _approve THEN
    UPDATE public.business_members SET status='recusado', updated_at=now() WHERE id=_member;
    UPDATE public.staff_members SET status='inativo', is_available=false WHERE member_id=_member;
    RETURN 'recusado';
  END IF;

  IF _role IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.custom_roles WHERE id=_role AND business_id=m.business_id)
  THEN RAISE EXCEPTION 'cargo inválido'; END IF;
  SELECT user_id INTO v_owner FROM public.businesses WHERE id=m.business_id;
  UPDATE public.business_members SET status='ativo', custom_role_id=COALESCE(_role,custom_role_id),
         updated_at=now() WHERE id=_member;
  SELECT id INTO v_staff FROM public.staff_members
   WHERE business_id=m.business_id AND (member_id=_member OR (member_id IS NULL AND lower(email)=lower(m.email)))
   ORDER BY (member_id IS NOT DISTINCT FROM _member) DESC, created_at LIMIT 1 FOR UPDATE;
  IF v_staff IS NULL THEN
    INSERT INTO public.staff_members(user_id,business_id,member_id,name,email,phone,status)
    VALUES (v_owner, m.business_id, _member, m.full_name, m.email, m.phone, 'ativo');
  ELSE
    UPDATE public.staff_members SET member_id=_member, user_id=v_owner, status='ativo' WHERE id=v_staff;
  END IF;
  RETURN 'ativo';
END $$;

CREATE FUNCTION public.remove_business_member(_member uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE m public.business_members;
BEGIN
  SELECT * INTO m FROM public.business_members WHERE id=_member FOR UPDATE;
  IF NOT FOUND OR NOT public.my_has_perm(m.business_id,'manage_staff') OR m.member_role='owner'
  THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  UPDATE public.business_members SET status='removido', updated_at=now() WHERE id=_member;
  UPDATE public.staff_members SET status='inativo', is_available=false WHERE member_id=_member;
END $$;

CREATE FUNCTION public.create_owner_business(_name text,_phone text,_category text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_email text; v_biz uuid; v_full text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'não autenticado' USING ERRCODE='42501'; END IF;
  SELECT id INTO v_biz FROM public.businesses WHERE user_id=v_uid;
  IF v_biz IS NOT NULL THEN RETURN v_biz; END IF;
  IF length(trim(COALESCE(_name,''))) NOT BETWEEN 1 AND 120 OR length(COALESCE(_phone,''))>30
     OR length(COALESCE(_category,''))>60 THEN RAISE EXCEPTION 'dados inválidos'; END IF;
  SELECT email INTO v_email FROM auth.users WHERE id=v_uid;
  SELECT full_name INTO v_full FROM public.profiles WHERE id=v_uid;
  INSERT INTO public.businesses(user_id,name,phone,category,slug,access_code)
  VALUES (v_uid, trim(_name), COALESCE(_phone,''), COALESCE(_category,''),
          trim(both '-' from lower(regexp_replace(trim(_name),'[^a-zA-Z0-9]+','-','g')))||'-'||substr(md5(gen_random_uuid()::text),1,4),
          public.generate_business_code())
  RETURNING id INTO v_biz;
  INSERT INTO public.business_members(business_id,user_id,member_role,email,full_name,status)
  VALUES (v_biz, v_uid, 'owner', COALESCE(v_email,''), COALESCE(v_full,''), 'ativo');
  INSERT INTO public.custom_roles(business_id,name,description,permissions,is_system) VALUES
   (v_biz,'Gerente','Acesso amplo à operação, equipe e relatórios.',
    '{"view_agenda":true,"view_all_agenda":true,"edit_agenda":true,"manage_staff":true,"manage_clients":true,"manage_services":true,"view_reports":true,"view_finances":true}',true),
   (v_biz,'Recepcionista','Gerencia agendamentos e cadastro de clientes.',
    '{"view_agenda":true,"view_all_agenda":true,"edit_agenda":true,"manage_clients":true}',true),
   (v_biz,'Profissional','Acompanha a própria agenda e conclui atendimentos.',
    '{"view_agenda":true}',true);  -- chave ausente = false
  RETURN v_biz;
END $$;

CREATE FUNCTION public.agenda_client_names(_biz uuid) RETURNS TABLE(id uuid, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT c.id, c.name FROM public.clients c
  WHERE c.business_id=_biz
    AND ( public.my_has_perm(_biz,'view_all_agenda')
       OR EXISTS (SELECT 1 FROM public.appointments a WHERE a.client_id=c.id AND a.business_id=_biz
                  AND public.my_can_see_staff_agenda(_biz, a.staff_id)) )
$$;

CREATE FUNCTION public.team_directory(_biz uuid)
RETURNS TABLE(member_id uuid, staff_id uuid, full_name text, avatar_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT bm.id, s.id, bm.full_name, bm.avatar_url
  FROM public.business_members bm LEFT JOIN public.staff_members s ON s.member_id=bm.id
  WHERE bm.business_id=_biz AND bm.status='ativo' AND public.my_is_member(_biz)
$$;
-- custom_roles: cargo não pode conceder o que o autor não tem
CREATE FUNCTION public._role_exceeds_mine(_role uuid, _biz uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.custom_roles r, jsonb_each_text(r.permissions) e
                 WHERE r.id=_role AND e.value='true' AND NOT public.my_has_perm(_biz, e.key))
$$;
CREATE FUNCTION public._guard_custom_roles() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE k text;
BEGIN
  IF TG_OP IN ('INSERT','UPDATE') THEN
    IF jsonb_typeof(NEW.permissions)<>'object' THEN RAISE EXCEPTION 'permissions inválido'; END IF;
    FOR k IN SELECT key FROM jsonb_each(NEW.permissions) LOOP
      IF k NOT IN ('view_agenda','view_all_agenda','edit_agenda','manage_staff','manage_clients',
                   'manage_services','view_reports','manage_settings','view_finances')
         OR jsonb_typeof(NEW.permissions->k)<>'boolean'
      THEN RAISE EXCEPTION 'permissão inválida: %', k; END IF;
      IF auth.uid() IS NOT NULL AND (NEW.permissions->>k)::boolean
         AND NOT public.my_is_owner(NEW.business_id) AND NOT public.my_has_perm(NEW.business_id,k)
      THEN RAISE EXCEPTION 'não é possível conceder %', k USING ERRCODE='42501'; END IF;
    END LOOP;
    IF length(trim(NEW.name)) NOT BETWEEN 1 AND 60 OR length(NEW.description)>300 THEN RAISE EXCEPTION 'dados inválidos'; END IF;
  END IF;
  IF TG_OP='INSERT' AND NEW.is_system AND NOT public.my_is_owner(NEW.business_id) THEN
    RAISE EXCEPTION 'cargo de sistema só é criado com a empresa'; END IF;
  IF TG_OP='UPDATE' THEN
    IF NEW.business_id<>OLD.business_id OR NEW.is_system<>OLD.is_system OR NEW.id<>OLD.id OR NEW.created_at<>OLD.created_at
    THEN RAISE EXCEPTION 'campos estruturais não podem ser alterados'; END IF;
    IF OLD.is_system AND NOT public.my_is_owner(OLD.business_id)
    THEN RAISE EXCEPTION 'só o proprietário altera cargos de sistema' USING ERRCODE='42501'; END IF;
  END IF;
  IF TG_OP='DELETE' THEN
    IF OLD.is_system THEN RAISE EXCEPTION 'cargo de sistema não pode ser excluído'; END IF;
    IF EXISTS (SELECT 1 FROM public.business_members WHERE custom_role_id=OLD.id AND status<>'removido')
    THEN RAISE EXCEPTION 'cargo em uso'; END IF;
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER custom_roles_guard BEFORE INSERT OR UPDATE OR DELETE ON public.custom_roles
  FOR EACH ROW EXECUTE FUNCTION public._guard_custom_roles();
-- M1 (backfill de view_all_agenda) roda antes do trigger existir; create_owner_business roda como Owner.

-- availability_requests: pendente → aprovado | recusado (manage_staff, não o próprio pedido)
--                        pendente → cancelado (solicitante) ; pendente → expirado (após expires_at)
ALTER TABLE public.availability_requests
  ADD CONSTRAINT availability_requests_status_chk CHECK (status IN ('pendente','aprovado','recusado','cancelado','expirado')),
  ADD CONSTRAINT availability_requests_dates_chk  CHECK (end_date >= start_date),
  ADD CONSTRAINT availability_requests_reason_chk CHECK (length(reason) <= 500);

CREATE FUNCTION public.review_availability_request(_id uuid, _approve boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public.availability_requests; v text;
BEGIN
  SELECT * INTO r FROM public.availability_requests WHERE id=_id FOR UPDATE;
  IF NOT FOUND OR NOT public.my_has_perm(r.business_id,'manage_staff')
  THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  IF r.requester_user_id=auth.uid() AND NOT public.my_is_owner(r.business_id)
  THEN RAISE EXCEPTION 'não é possível analisar o próprio pedido'; END IF;
  IF r.status<>'pendente' THEN RAISE EXCEPTION 'pedido já analisado'; END IF;
  v := CASE WHEN r.expires_at < now() THEN 'expirado' WHEN _approve THEN 'aprovado' ELSE 'recusado' END;
  UPDATE public.availability_requests SET status=v,
         reviewed_by=CASE WHEN v='expirado' THEN NULL ELSE auth.uid() END,
         reviewed_at=CASE WHEN v='expirado' THEN NULL ELSE now() END
   WHERE id=_id;
  RETURN v;
END $$;

CREATE FUNCTION public.cancel_availability_request(_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public.availability_requests;
BEGIN
  SELECT * INTO r FROM public.availability_requests WHERE id=_id FOR UPDATE;
  IF NOT FOUND OR r.requester_user_id<>auth.uid() OR NOT public.my_is_member(r.business_id)
  THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  IF r.status<>'pendente' THEN RAISE EXCEPTION 'pedido já analisado'; END IF;
  UPDATE public.availability_requests SET status='cancelado' WHERE id=_id;
END $$;

-- grants individuais
REVOKE ALL ON FUNCTION public._role_exceeds_mine(uuid,uuid), public._guard_custom_roles() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._check_code(text), public._require_confirmed()
  FROM PUBLIC, anon, authenticated;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'my_is_owner(uuid)','my_is_member(uuid)','my_has_perm(uuid,text)','my_staff_id(uuid)',
    'my_client_in_business(uuid,uuid)','claim_staff_invite(text)','request_business_join(text)',
    'invite_business_member(uuid,text,text,text,uuid)','update_business_member(uuid,text,text,uuid)',
    'review_business_member(uuid,boolean,uuid)','remove_business_member(uuid)',
    'create_owner_business(text,text,text)','agenda_client_names(uuid)','team_directory(uuid)',
    'my_can_see_staff_agenda(uuid,uuid)','review_availability_request(uuid,boolean)','cancel_availability_request(uuid)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.handle_new_user_profile() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.generate_business_code() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_business_access_code(text) FROM PUBLIC, anon, authenticated;
```
O trigger de perfil roda como dono da função e segue funcionando sem grant (T-REG-1).

### M3a — fechamento imediato da brecha (logo após M2, antes de F1)
```sql
DROP POLICY "Owners and managers can insert members" ON public.business_members;
DROP POLICY "Owners and managers can update members" ON public.business_members;
DROP POLICY "Owners and managers can delete members" ON public.business_members;
REVOKE INSERT, UPDATE, DELETE ON public.business_members FROM anon, authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='business_members' AND cmd<>'SELECT')
  OR has_table_privilege('authenticated','public.business_members','INSERT,UPDATE,DELETE')
  OR has_table_privilege('anon','public.business_members','INSERT,UPDATE,DELETE')
  THEN RAISE EXCEPTION 'escrita direta em business_members ainda possível'; END IF;
END $$;
```
- Impacto até F1 (minutos, na mesma sessão): param de funcionar o cadastro de funcionário com código e, na tela Funcionários, convidar, mudar status e remover. No cadastro de um novo Owner a empresa é criada, mas o vínculo de equipe dele falha; o Owner mantém acesso total, porque `my_is_owner` também reconhece `businesses.user_id`. Login e as demais telas continuam funcionando.
- Escritas indevidas que restam até M3: UPDATE amplo em `custom_roles`, `availability_requests` e `staff_members` para quem tem `manage_staff`, e o legado `auth.uid() = user_id`, que só alcança o dono. Nenhuma delas permite a alguém de fora entrar numa empresa. M3 entra logo em seguida.
- Reversão R3a: `CREATE POLICY bm_insert_admin ... WITH CHECK (public.my_has_perm(business_id,'manage_staff'))` + `GRANT INSERT`. Jamais restaura a política original.

### M3 — substituição completa das políticas (uma transação)
```sql
-- 1. remoção de TODAS as políticas antigas listadas no levantamento
DROP POLICY "Members can view own membership or business team" ON public.business_members;
DROP POLICY "Users manage own appointments" ON public.appointments;
DROP POLICY "Users manage own clients"      ON public.clients;
DROP POLICY "Users manage own services"     ON public.services;
DROP POLICY "Users manage own staff"        ON public.staff_members;
DROP POLICY "Users manage own time blocks"  ON public.time_blocks;
DROP POLICY "Business members can view roles"                ON public.custom_roles;
DROP POLICY "Owners and managers can manage roles"           ON public.custom_roles;
DROP POLICY "Business members can view staff schedules"      ON public.staff_schedules;
DROP POLICY "Owners and managers can manage staff schedules" ON public.staff_schedules;
DROP POLICY "Business members can view staff services"       ON public.staff_services;
DROP POLICY "Owners and managers can manage staff services"  ON public.staff_services;
DROP POLICY "Business members can view holidays"             ON public.business_holidays;
DROP POLICY "Owners and managers can manage holidays"        ON public.business_holidays;
DROP POLICY "Members can view own or managed availability requests" ON public.availability_requests;
DROP POLICY "Owners and managers can review availability requests"   ON public.availability_requests;
DROP POLICY "Staff can create own availability requests"             ON public.availability_requests;

-- 2. business_members: somente leitura; escrita só via RPC
CREATE POLICY bm_select ON public.business_members FOR SELECT TO authenticated
 USING (user_id = auth.uid() OR public.my_has_perm(business_id,'manage_staff'));
REVOKE INSERT, UPDATE, DELETE ON public.business_members FROM anon, authenticated;

-- 3. businesses
CREATE POLICY biz_member_select ON public.businesses FOR SELECT TO authenticated
 USING (public.my_is_member(id));

-- 4. clients (dados completos só com manage_clients)
CREATE POLICY cli_select ON public.clients FOR SELECT TO authenticated USING (public.my_has_perm(business_id,'manage_clients'));
CREATE POLICY cli_insert ON public.clients FOR INSERT TO authenticated WITH CHECK (public.my_has_perm(business_id,'manage_clients'));
CREATE POLICY cli_update ON public.clients FOR UPDATE TO authenticated
 USING (public.my_has_perm(business_id,'manage_clients')) WITH CHECK (public.my_has_perm(business_id,'manage_clients'));
CREATE POLICY cli_delete ON public.clients FOR DELETE TO authenticated USING (public.my_has_perm(business_id,'manage_clients'));

-- 5. services
CREATE POLICY svc_select ON public.services FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY svc_insert ON public.services FOR INSERT TO authenticated WITH CHECK (public.my_has_perm(business_id,'manage_services'));
CREATE POLICY svc_update ON public.services FOR UPDATE TO authenticated
 USING (public.my_has_perm(business_id,'manage_services')) WITH CHECK (public.my_has_perm(business_id,'manage_services'));
CREATE POLICY svc_delete ON public.services FOR DELETE TO authenticated USING (public.my_has_perm(business_id,'manage_services'));

-- 6. staff_members (member_id/status/business_id só mudam via RPC: grant por coluna)
CREATE POLICY stf_select ON public.staff_members FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY stf_update ON public.staff_members FOR UPDATE TO authenticated
 USING (public.my_has_perm(business_id,'manage_staff')) WITH CHECK (public.my_has_perm(business_id,'manage_staff'));
REVOKE INSERT, DELETE ON public.staff_members FROM anon, authenticated;
REVOKE UPDATE ON public.staff_members FROM authenticated;
GRANT UPDATE (name, role, is_available, phone, avatar_url) ON public.staff_members TO authenticated;

-- 7. appointments
CREATE POLICY apt_select ON public.appointments FOR SELECT TO authenticated
  USING (public.my_can_see_staff_agenda(business_id, staff_id));
CREATE POLICY apt_insert ON public.appointments FOR INSERT TO authenticated
 WITH CHECK ( public.my_has_perm(business_id,'edit_agenda')
 AND public.my_client_in_business(client_id,business_id)
 AND (service_id IS NULL OR EXISTS (SELECT 1 FROM public.services s WHERE s.id=service_id AND s.business_id=appointments.business_id))
 AND (staff_id IS NULL OR EXISTS (SELECT 1 FROM public.staff_members m WHERE m.id=staff_id AND m.business_id=appointments.business_id)) );
CREATE POLICY apt_update ON public.appointments FOR UPDATE TO authenticated
 USING (public.my_has_perm(business_id,'edit_agenda'))
 WITH CHECK ( public.my_has_perm(business_id,'edit_agenda')
 AND public.my_client_in_business(client_id,business_id)
 AND (service_id IS NULL OR EXISTS (SELECT 1 FROM public.services s WHERE s.id=service_id AND s.business_id=appointments.business_id))
 AND (staff_id IS NULL OR EXISTS (SELECT 1 FROM public.staff_members m WHERE m.id=staff_id AND m.business_id=appointments.business_id)) );
CREATE POLICY apt_delete ON public.appointments FOR DELETE TO authenticated
 USING (public.my_has_perm(business_id,'edit_agenda'));

-- 8. time_blocks: corporativo x individual
CREATE POLICY tb_select ON public.time_blocks FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY tb_company_write ON public.time_blocks FOR ALL TO authenticated
 USING (scope='empresa' AND public.my_has_perm(business_id,'manage_settings'))
 WITH CHECK (scope='empresa' AND staff_id IS NULL AND public.my_has_perm(business_id,'manage_settings'));
CREATE POLICY tb_individual_write ON public.time_blocks FOR ALL TO authenticated
 USING (scope='individual' AND (staff_id = public.my_staff_id(business_id) OR public.my_has_perm(business_id,'manage_staff')))
 WITH CHECK (scope='individual' AND staff_id IS NOT NULL
 AND EXISTS (SELECT 1 FROM public.staff_members m WHERE m.id=staff_id AND m.business_id=time_blocks.business_id)
 AND (staff_id = public.my_staff_id(business_id) OR public.my_has_perm(business_id,'manage_staff')));

-- 9. custom_roles (campos estruturais e cargos de sistema protegidos por custom_roles_guard)
CREATE POLICY cr_select ON public.custom_roles FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY cr_insert ON public.custom_roles FOR INSERT TO authenticated
  WITH CHECK (public.my_has_perm(business_id,'manage_staff') AND NOT is_system);
CREATE POLICY cr_update ON public.custom_roles FOR UPDATE TO authenticated
  USING (public.my_has_perm(business_id,'manage_staff')) WITH CHECK (public.my_has_perm(business_id,'manage_staff'));
CREATE POLICY cr_delete ON public.custom_roles FOR DELETE TO authenticated
  USING (public.my_has_perm(business_id,'manage_staff') AND NOT is_system);
REVOKE INSERT, UPDATE ON public.custom_roles FROM authenticated;
GRANT INSERT (business_id, name, description, permissions) ON public.custom_roles TO authenticated;
GRANT UPDATE (name, description, permissions) ON public.custom_roles TO authenticated;
-- várias empresas: cada linha é avaliada pelo próprio business_id; business_id não é atualizável

-- 10. staff_schedules
CREATE POLICY ss_select ON public.staff_schedules FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY ss_write ON public.staff_schedules FOR ALL TO authenticated
 USING (public.my_has_perm(business_id,'manage_staff'))
 WITH CHECK (public.my_has_perm(business_id,'manage_staff')
 AND EXISTS (SELECT 1 FROM public.staff_members m WHERE m.id=staff_id AND m.business_id=staff_schedules.business_id));

-- 11. staff_services
CREATE POLICY ssv_select ON public.staff_services FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY ssv_write ON public.staff_services FOR ALL TO authenticated
 USING (public.my_has_perm(business_id,'manage_staff'))
 WITH CHECK (public.my_has_perm(business_id,'manage_staff')
 AND EXISTS (SELECT 1 FROM public.staff_members m WHERE m.id=staff_id AND m.business_id=staff_services.business_id)
 AND EXISTS (SELECT 1 FROM public.services s WHERE s.id=service_id AND s.business_id=staff_services.business_id));

-- 12. business_holidays
CREATE POLICY bh_select ON public.business_holidays FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY bh_write ON public.business_holidays FOR ALL TO authenticated
 USING (public.my_has_perm(business_id,'manage_settings')) WITH CHECK (public.my_has_perm(business_id,'manage_settings'));

-- 13. availability_requests (sem UPDATE/DELETE direto; transições só por RPC)
CREATE POLICY ar_select ON public.availability_requests FOR SELECT TO authenticated
  USING ((requester_user_id = auth.uid() AND public.my_is_member(business_id))
         OR public.my_has_perm(business_id,'manage_staff'));
CREATE POLICY ar_insert ON public.availability_requests FOR INSERT TO authenticated
  WITH CHECK (requester_user_id = auth.uid() AND status='pendente'
    AND reviewed_by IS NULL AND reviewed_at IS NULL
    AND staff_id = public.my_staff_id(business_id));
REVOKE INSERT, UPDATE, DELETE ON public.availability_requests FROM authenticated;
GRANT INSERT (business_id, staff_id, requester_user_id, request_type, start_date, end_date, reason)
  ON public.availability_requests TO authenticated;

-- 14. nada operacional para anon
REVOKE ALL ON public.business_members, public.appointments, public.clients, public.services,
  public.staff_members, public.time_blocks, public.custom_roles, public.staff_schedules,
  public.staff_services, public.business_holidays, public.availability_requests, public.businesses,
  public.profiles, public.tasks FROM anon;

-- 15. helpers antigos fora do alcance de usuários
REVOKE ALL ON FUNCTION public.has_business_permission(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_business_member(uuid,uuid)          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_business_owner(uuid,uuid)           FROM PUBLIC, anon, authenticated;

-- 16. pós-checagem completa (qualquer falha desfaz M3 inteira)
CREATE TEMP TABLE _exp(t text, n text, cmd text, req text) ON COMMIT DROP;
INSERT INTO _exp VALUES
 ('business_members','bm_select','SELECT','my_has_perm'),
 ('businesses','Users manage own business','ALL','auth.uid()'),
 ('businesses','biz_member_select','SELECT','my_is_member'),
 ('profiles','Users can insert own profile','INSERT','auth.uid()'),
 ('profiles','Users can update own profile','UPDATE','auth.uid()'),
 ('profiles','Users can view own profile','SELECT','auth.uid()'),
 ('tasks','Users manage own tasks','ALL','auth.uid()'),
 ('clients','cli_select','SELECT','manage_clients'),('clients','cli_insert','INSERT','manage_clients'),
 ('clients','cli_update','UPDATE','manage_clients'),('clients','cli_delete','DELETE','manage_clients'),
 ('services','svc_select','SELECT','my_is_member'),('services','svc_insert','INSERT','manage_services'),
 ('services','svc_update','UPDATE','manage_services'),('services','svc_delete','DELETE','manage_services'),
 ('staff_members','stf_select','SELECT','my_is_member'),('staff_members','stf_update','UPDATE','manage_staff'),
 ('appointments','apt_select','SELECT','my_can_see_staff_agenda'),('appointments','apt_insert','INSERT','edit_agenda'),
 ('appointments','apt_update','UPDATE','edit_agenda'),('appointments','apt_delete','DELETE','edit_agenda'),
 ('time_blocks','tb_select','SELECT','my_is_member'),('time_blocks','tb_company_write','ALL','manage_settings'),
 ('time_blocks','tb_individual_write','ALL','my_staff_id'),
 ('custom_roles','cr_select','SELECT','my_is_member'),('custom_roles','cr_insert','INSERT','manage_staff'),
 ('custom_roles','cr_update','UPDATE','manage_staff'),('custom_roles','cr_delete','DELETE','manage_staff'),
 ('staff_schedules','ss_select','SELECT','my_is_member'),('staff_schedules','ss_write','ALL','manage_staff'),
 ('staff_services','ssv_select','SELECT','my_is_member'),('staff_services','ssv_write','ALL','manage_staff'),
 ('business_holidays','bh_select','SELECT','my_is_member'),('business_holidays','bh_write','ALL','manage_settings'),
 ('availability_requests','ar_select','SELECT','my_is_member'),('availability_requests','ar_insert','INSERT','my_staff_id');

DO $$ DECLARE r record; e text; BEGIN
  -- 16.1 políticas sobrando ou faltando (dois sentidos)
  FOR r IN SELECT tablename AS t, policyname AS n FROM pg_policies WHERE schemaname='public'
           EXCEPT SELECT t, n FROM _exp LOOP
    RAISE EXCEPTION 'política não prevista: %.%', r.t, r.n; END LOOP;
  FOR r IN SELECT t, n FROM _exp EXCEPT SELECT tablename, policyname FROM pg_policies WHERE schemaname='public' LOOP
    RAISE EXCEPTION 'política ausente: %.%', r.t, r.n; END LOOP;
  -- 16.2 comando, papel, tipo e expressão
  FOR r IN SELECT p.*, x.cmd AS ecmd, x.req FROM pg_policies p
           JOIN _exp x ON x.t=p.tablename AND x.n=p.policyname WHERE p.schemaname='public' LOOP
    e := concat(r.qual,' ',r.with_check);
    IF r.cmd <> r.ecmd THEN RAISE EXCEPTION 'comando divergente em %', r.policyname; END IF;
    IF r.roles <> ARRAY['authenticated']::name[] THEN RAISE EXCEPTION 'papel divergente em %', r.policyname; END IF;
    IF r.permissive <> 'PERMISSIVE' THEN RAISE EXCEPTION 'tipo divergente em %', r.policyname; END IF;
    IF position(r.req IN e) = 0 THEN RAISE EXCEPTION 'expressão sem % em %', r.req, r.policyname; END IF;
    IF e ~ '(has_business_permission|is_business_member|is_business_owner)\(' OR e ~* '^\s*true\s*$'
    THEN RAISE EXCEPTION 'expressão proibida em %', r.policyname; END IF;
    IF r.tablename NOT IN ('businesses','profiles','tasks','business_members') AND e !~ 'business_id'
    THEN RAISE EXCEPTION 'política sem business_id em %', r.policyname; END IF;
  END LOOP;
  -- 16.3 RLS
  IF EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND NOT relrowsecurity)
  THEN RAISE EXCEPTION 'tabela sem RLS'; END IF;
  -- 16.4 privilégios efetivos de tabela
  FOR r IN SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' LOOP
    IF has_table_privilege('anon','public.'||quote_ident(r.relname),'SELECT,INSERT,UPDATE,DELETE')
    THEN RAISE EXCEPTION 'anon com privilégio em %', r.relname; END IF;
    IF NOT has_table_privilege('service_role','public.'||quote_ident(r.relname),'SELECT')
    THEN RAISE EXCEPTION 'service_role sem leitura em %', r.relname; END IF;
  END LOOP;
  IF has_table_privilege('authenticated','public.business_members','INSERT,UPDATE,DELETE')
  OR has_table_privilege('authenticated','public.availability_requests','UPDATE,DELETE')
  OR has_table_privilege('authenticated','public.staff_members','INSERT,DELETE')
  OR has_table_privilege('authenticated','public.access_code_attempts','SELECT,INSERT,UPDATE,DELETE')
  OR has_column_privilege('authenticated','public.custom_roles','business_id','UPDATE')
  OR has_column_privilege('authenticated','public.custom_roles','is_system','UPDATE,INSERT')
  OR has_column_privilege('authenticated','public.staff_members','member_id','UPDATE')
  OR has_column_privilege('authenticated','public.staff_members','business_id','UPDATE')
  OR has_column_privilege('authenticated','public.staff_members','status','UPDATE')
  OR has_column_privilege('authenticated','public.availability_requests','status','UPDATE')
  THEN RAISE EXCEPTION 'privilégio residual de authenticated'; END IF;
  -- 16.5 auditoria de TODAS as funções de public
  FOR r IN SELECT p.oid, p.prosecdef, p.proconfig, p.prorettype,
                  p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' AS sig
           FROM pg_proc p WHERE p.pronamespace='public'::regnamespace LOOP
    IF has_function_privilege('anon', r.oid, 'EXECUTE') THEN RAISE EXCEPTION 'anon executa %', r.sig; END IF;
    IF r.prosecdef AND NOT (array_to_string(r.proconfig,',') ~ 'search_path=public')
    THEN RAISE EXCEPTION 'search_path ausente em %', r.sig; END IF;
    IF has_function_privilege('authenticated', r.oid, 'EXECUTE') <> (r.sig = ANY (ARRAY[
      'my_is_owner(_biz uuid)','my_is_member(_biz uuid)','my_has_perm(_biz uuid, _perm text)','my_staff_id(_biz uuid)',
      'my_client_in_business(_client uuid, _biz uuid)','my_can_see_staff_agenda(_biz uuid, _staff uuid)',
      'claim_staff_invite(_code text)','request_business_join(_code text)',
      'invite_business_member(_biz uuid, _email text, _name text, _phone text, _role uuid)',
      'update_business_member(_member uuid, _name text, _phone text, _role uuid)',
      'review_business_member(_member uuid, _approve boolean, _role uuid)','remove_business_member(_member uuid)',
      'create_owner_business(_name text, _phone text, _category text)','agenda_client_names(_biz uuid)',
      'team_directory(_biz uuid)','review_availability_request(_id uuid, _approve boolean)',
      'cancel_availability_request(_id uuid)']))
    THEN RAISE EXCEPTION 'EXECUTE de authenticated divergente em %', r.sig; END IF;
  END LOOP;
END $$;
```
A lista `_exp` é a fonte de verdade (7 mantidas + 29 novas = 36), conferida nos dois sentidos; não há verificação por contagem.

### M4 — obrigatoriedade (somente após sua decisão)
```sql
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.clients       WHERE business_id IS NULL) THEN RAISE EXCEPTION 'clients com órfãos'; END IF;
  IF EXISTS (SELECT 1 FROM public.services      WHERE business_id IS NULL) THEN RAISE EXCEPTION 'services com órfãos'; END IF;
  IF EXISTS (SELECT 1 FROM public.appointments  WHERE business_id IS NULL) THEN RAISE EXCEPTION 'appointments com órfãos'; END IF;
  IF EXISTS (SELECT 1 FROM public.time_blocks   WHERE business_id IS NULL) THEN RAISE EXCEPTION 'time_blocks com órfãos'; END IF;
  IF EXISTS (SELECT 1 FROM public.staff_members WHERE business_id IS NULL) THEN RAISE EXCEPTION 'staff_members com órfãos'; END IF;
END $$;
ALTER TABLE public.clients       ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE public.services      ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE public.appointments  ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE public.time_blocks   ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE public.staff_members ALTER COLUMN business_id SET NOT NULL;
```
Os 3 órfãos ficam intactos; com eles, M4 aborta sozinha.

## 5. Frontend alterado
- `auth.tsx`: sem INSERT em business_members nem validação anônima de código; cadastro só cria a conta.
- `_authenticated/route.tsx`: chama `claim_staff_invite` no primeiro acesso e mostra uma mensagem por status (ativo, aguardando aprovação, sem convite → "Solicitar entrada", código inválido, bloqueado, e-mail não confirmado, acesso encerrado).
- `lib/permissions.ts`: `view_all_agenda`; `ensureOwnerBusiness` → `create_owner_business`.
- `funcionarios.tsx`: convidar/editar/aprovar/recusar/remover via RPC, lista de pedidos, equipe via `team_directory`.
- `clientes`, `servicos`, `agenda`, `dashboard`, `configuracoes`: enviam e filtram `business_id`; agenda usa `agenda_client_names`.
- `src/test/`: testes da matriz de permissões.

## 6. Testes de aceitação
SQL com `SET LOCAL role authenticated` + `request.jwt.claims` e ROLLBACK, e no navegador. Personas: Owner A, Gerente A, Recepcionista A, P1 e P2 (empresa A), pendente A, solicitante A, Owner B.

| ID | Cenário | Esperado |
|---|---|---|
| T-REG-1 | Cadastro de novo Owner | perfil criado pelo trigger; `create_owner_business` gera 1 empresa, 1 membro owner e 3 cargos; repetir não duplica |
| T-REG-2 | Login e telas do Owner A | todas as telas atuais funcionando |
| T-AG-1 | Gerente/Recepcionista consultam a agenda | todos os agendamentos de A, incluindo os 7 sem profissional |
| T-AG-2 | P1 consulta a agenda | só os agendamentos com `staff_id` = P1 |
| T-AG-3 | P2 consulta a agenda | só os de P2; nenhum de P1 |
| T-AG-4 | P1 tenta editar agendamento | negado (sem `edit_agenda`) |
| T-CL-1 | Recepcionista lê clients | linhas completas |
| T-CL-2 | P1 lê clients | 0 linhas; `agenda_client_names` devolve só id e nome dos clientes dos agendamentos de P1 |
| T-CL-3 | Recepcionista cria agendamento com cliente de B | negado |
| T-TB-1 | P1 cria bloqueio individual próprio | ok |
| T-TB-2 | P1 cria/edita bloqueio de P2 ou corporativo | negado |
| T-TB-3 | Owner edita bloqueio corporativo | ok |
| T-BM-1 | Qualquer usuário faz INSERT/UPDATE/DELETE direto em business_members | negado (sem grant e sem política) |
| T-BM-2 | Gerente altera cargo via `update_business_member` | ok; owner, status e user_id não são aceitos |
| T-INV-1 | Convite + claim com o mesmo e-mail confirmado | `ativo`, ou `aguardando_aprovacao` se a empresa exigir; 1 membro, 1 staff, `staff.user_id` = dono |
| T-INV-2 | Claim com e-mail diferente do convite | `sem_convite`; convite intacto |
| T-INV-3 | E-mail não confirmado | `email_nao_confirmado`; nada alterado |
| T-INV-4 | Duas sessões, mesmo convite, simultâneas | 1 vínculo; a outra recebe `sem_convite`; 0 duplicidades |
| T-INV-5 | Código válido sem convite | `solicitado`; 0 linhas operacionais; nenhum staff criado |
| T-INV-6 | Recusa do pedido | membro `recusado`; staff, se existir, `inativo`; novo claim retorna `acesso_encerrado` |
| T-INV-7 | Aprovação | membro `ativo`; staff reutilizado ou criado uma única vez |
| T-INV-8 | Removido tenta claim/request | `acesso_encerrado` / `ja_existe` |
| T-SEC-1 | 6 códigos errados em 15 minutos | 6ª tentativa retorna `bloqueado_temporariamente`, mesmo com código certo |
| T-SEC-2 | Chamada a `my_has_perm` | responde só pelo usuário logado; helpers antigos negados |
| T-SEC-3 | Anon chama qualquer RPC ou tabela | negado |
| T-ISO-1 | Owner B lê ou altera dados de A (todas as tabelas) | 0 linhas / negado |
| T-ISO-2 | Owner B chama RPCs com ids de A | `sem permissão` |
| T-TX-1 | Erro forçado no meio de `review_business_member` / `create_owner_business` | nenhuma linha parcial |
| T-CR-1 | Gerente altera `business_id` ou `is_system` de um cargo | negado (sem grant de coluna e trigger) |
| T-CR-2 | Gerente edita cargo de sistema | negado; Owner consegue |
| T-CR-3 | Gerente cria cargo com `manage_settings` (que não tem) | negado |
| T-CR-4 | Usuário com `manage_staff` em A e B altera cargo de B usando sessão de A | só afeta linhas da empresa em que tem a permissão |
| T-CR-5 | Excluir cargo de sistema ou em uso | negado |
| T-BM-3 | Gerente troca o próprio cargo | negado |
| T-AR-1 | P1 cria pedido para P2 ou já aprovado | negado |
| T-AR-2 | UPDATE direto em availability_requests | negado |
| T-AR-3 | Gerente aprova; segunda aprovação | `aprovado`; depois `pedido já analisado` |
| T-AR-4 | P1 tenta aprovar/cancelar pedido de outro | negado; P1 cancela o próprio pendente |
| T-AR-5 | Pedido vencido | revisão retorna `expirado` |
| T-SEC-4 | 10 chamadas paralelas com código errado (mesma conta) | exatamente 5 falhas registradas antes do bloqueio |
| T-SEC-5 | Código fora do alfabeto (com I/O) | `codigo_invalido` |
| T-AG-5 | P1 consulta agendamentos sem profissional | 0 linhas; Gerente vê os 7 |
| T-AG-6 | `agenda_client_names` para P1 e Gerente | mesmo conjunto que as linhas visíveis da agenda de cada um |
| T-ORF-1 | Após M1–M3 | 3 órfãos idênticos ao snapshot |
| T-M3A-1 | Após M3a, INSERT/UPDATE/DELETE direto em business_members | negado para todos |
| T-MIG-1 | Checagens de M1/M3/M4 | abortam com dados divergentes |

Aceite: todos os testes passam, linter sem alertas novos, `bunx vitest run` verde, 0 duplicidades, 3 órfãos intactos.

## 7. Créditos estimados
| Item | Créditos |
|---|---|
| Snapshot + M0/M1 | 5–7 |
| M2 (helpers, 14 RPCs, trigger, constraints, grants) | 14–18 |
| M3a | 1–2 |
| F1 | 10–14 |
| M3 (29 políticas + grants por coluna + pós-checagem) | 9–12 |
| F2 | 8–12 |
| Testes de aceitação | 10–14 |
| M4 (quando liberada) | 1–2 |
| **Total** | **~58–81** |

## 8. Riscos residuais
- Quem acerta um código válido vê o nome da empresa (mitigado por limite de tentativas e e-mail confirmado).
- Profissionais passam a ver só a própria agenda.
- Chaves antigas com CASCADE (ex.: appointments → clients) ficam para etapa futura.
- Conflitos de horário: Etapa 2.

## 9. Pendente após M3
- F2 completo (telas enviando `business_id`) e testes no navegador.
- M4 (NOT NULL), bloqueada até sua decisão sobre os 3 órfãos.
- Conflitos de horário, feriados bloqueando agenda e botão Ocupado (Etapa 2/3).
- Revisão das chaves antigas com `ON DELETE CASCADE`.
- Alerta de tentativas distribuídas de código.
- Tela para pedidos de folga usando as novas RPCs.

## 10. Dependem de decisão sua
1. Destino dos 3 órfãos (arquivar, associar manualmente com indicação sua, ou manter).
2. Confirmar `view_all_agenda` só para Gerente e Recepcionista (proposto).
3. Confirmar M3a antes de F1 (proposto) e a indisponibilidade de alguns minutos.
4. Confirmar limites de 5 falhas/15 min e 20/24 h.
