# Etapa 1 — Segurança e vínculo de funcionários (versão 4, com correções obrigatórias)

Status: aguardando aprovação explícita. Nada foi executado.

## 1. Pré-requisitos verificados nesta revisão (somente leitura)
- `business_members`: 0 duplicidades por (empresa, usuário). Há 1 duplicidade por (empresa, e-mail): membros `c3a06dde…` e `5eb0d81a…`, ambos `pendente`, sem conta.
- `staff_members`: 0 duplicidades por `member_id`. Cada membro duplicado tem um registro operacional próprio (`83dfcc2d…` → c3a06dde, `d6d7c561…` → 5eb0d81a), ambos `pendente`.
- `staff_members.user_id` é igual ao dono da empresa em 100% das linhas. Na prática, significa "conta que criou o registro", não "conta do funcionário".
- Cargos de sistema: Gerente e Recepcionista têm `view_agenda` e `edit_agenda`; Profissional tem só `view_agenda`. Não existe permissão que diferencie "agenda inteira" de "própria agenda".
- Agendamentos sem profissional: 7.
- Órfãos sem empresa identificável: 1 agendamento, 1 cliente, 1 serviço.
- Políticas atuais nas tabelas da Etapa 2:
  - availability_requests: 3 políticas (view own/managed, review, create own).
  - business_holidays: 2 (view, manage).
  - custom_roles: 2 (view, manage).
  - staff_schedules: 2 (view, manage).
  - staff_services: 2 (view, manage).
- Políticas atuais nas demais tabelas: businesses tem 1 (dono). profiles tem 3 (só o próprio). As tabelas operacionais têm 1 cada, do tipo `auth.uid() = user_id`. business_members tem 4.

## 2. Decisões de projeto
1. **Vínculos só por RPC.** Fica uma única política de SELECT em `business_members`; não há política de INSERT, UPDATE ou DELETE. A alteração de cargo e dados é feita pela RPC `update_business_member`, que aceita só nome, telefone e cargo e nunca altera owner, status ou `user_id`.
2. **Agenda.** Nova permissão `view_all_agenda`.
   - Quem tem `view_all_agenda` vê toda a agenda da empresa.
   - Quem tem só `view_agenda` vê apenas os agendamentos com `staff_id` igual ao seu próprio registro.
   - Backfill proposto: cargos que já têm `edit_agenda` recebem `view_all_agenda`, preservando o que Gerente e Recepcionista veem hoje. O Profissional passa a ver só a própria agenda. *Depende de decisão sua.*
3. **`staff_members.user_id`.** Continua significando "conta da empresa/dono que gerencia o registro" e é sempre `businesses.user_id`, mesmo na criação via claim ou aprovação. A conta do funcionário é identificada somente por `staff_members.member_id → business_members.user_id`. Assim, o dono e o funcionário ficam separados e a conta do funcionário nunca é gravada em `staff_members.user_id`. A coluna recebe um COMMENT.
4. **Clientes.** A tabela completa exige `manage_clients`. A agenda recebe só id e nome pela função `agenda_client_names`. Quem tem só a própria agenda recebe apenas os clientes dos seus próprios agendamentos.
5. **Exclusão.** As novas chaves estrangeiras usam `ON DELETE RESTRICT`. Uma empresa com clientes, serviços ou bloqueios não pode ser apagada sem decisão explícita, e o app não oferece exclusão de empresa. As chaves que já existem não são alteradas nesta etapa.
6. **Códigos de acesso.**
   - Os códigos têm 6 caracteres de um alfabeto de 32, cerca de 1,07 bilhão de combinações.
   - A tabela `access_code_attempts` registra cada tentativa. Com 5 falhas em 15 minutos por conta, ou 20 em 24 horas, o resultado é `bloqueado_temporariamente`.
   - A validação só é feita dentro de `claim_staff_invite` e `request_business_join`, exige conta com e-mail confirmado e devolve `codigo_invalido` sem levantar erro, para que a tentativa fique gravada.
   - `validate_business_access_code` deixa de ser acessível a usuários. Por isso o cadastro não valida mais o código antes da conta existir.
   - Nenhuma resposta inclui o `business_id`. O nome da empresa só aparece após um código válido.
7. **Status.**
   - `business_members`: `pendente` (convite), `aguardando_aprovacao`, `solicitado`, `ativo`, `recusado`, `removido`.
   - `staff_members`: `pendente`, `ativo`, `inativo`.

## 3. Sequência de execução e reversão
```text
0  Snapshot: SELECT de pg_policies, grants e linhas afetadas → relatório
M1 Estrutura aditiva + saneamento (com pré-checagens que abortam)
M2 Tabela de tentativas, helpers novos, RPCs, grants individuais
F1 Frontend passa a usar as RPCs (cadastro, convite, aprovação, edição de membro)
M3 Uma transação: drop de TODAS as políticas listadas + criação das novas + revokes + pós-checagem
F2 Telas enviam business_id explicitamente
M4 NOT NULL — somente após sua decisão sobre os 3 órfãos
```
- A brecha já existe hoje, e M1 e M2 não a ampliam. Para não manter a janela aberta, M3 é aplicada imediatamente após F1, na mesma sessão. Alternativa mais restrita: aplicar só `DROP POLICY "Owners and managers can insert members"` logo depois de M2; o cadastro de funcionário fica indisponível até F1 (alguns minutos).
- Cada migração roda em uma transação: se der erro, nada é aplicado.
- Reversão por migração inversa:
  - R3 recria as políticas antigas a partir do snapshot, exceto a política de INSERT vulnerável. No lugar dela entra uma política de INSERT só com `manage_staff`.
  - R2 faz `DROP FUNCTION` das RPCs e helpers novos e `DROP TABLE access_code_attempts`. Isso só é seguro antes de M3, ou após R3.
  - R1: colunas e índices novos podem ficar, porque não alteram nada para o código atual. Os registros marcados como `removido`/`inativo` podem voltar a `pendente` pelo snapshot.
  - M4 tem reversão direta com `DROP NOT NULL`.

## 4. SQL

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

-- 7. permissão nova (backfill a confirmar)
UPDATE public.custom_roles
   SET permissions = permissions || jsonb_build_object('view_all_agenda',
         COALESCE((permissions->>'edit_agenda')::boolean,false));

COMMENT ON COLUMN public.staff_members.user_id IS 'Conta da empresa (dono) que gerencia o registro; a conta do funcionário é member_id -> business_members.user_id';
COMMENT ON COLUMN public.clients.business_id IS 'NULL = registro legado órfão, preservado até decisão';
COMMENT ON COLUMN public.services.business_id IS 'NULL = registro legado órfão, preservado até decisão';
COMMENT ON COLUMN public.appointments.business_id IS 'NULL = registro legado órfão, preservado até decisão';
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

-- helpers: sempre auth.uid(), sem parâmetro de usuário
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
CREATE FUNCTION public.my_client_in_business(_client uuid, _biz uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT public.my_is_member(_biz)
     AND EXISTS (SELECT 1 FROM public.clients WHERE id=_client AND business_id=_biz)
$$;

-- controle de tentativas (interno)
CREATE FUNCTION public._check_code(_code text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_biz uuid; v_fail15 int; v_fail24 int;
BEGIN
  SELECT count(*) FILTER (WHERE attempted_at > now()-interval '15 minutes'),
         count(*) FILTER (WHERE attempted_at > now()-interval '24 hours')
    INTO v_fail15, v_fail24
    FROM public.access_code_attempts WHERE user_id=v_uid AND NOT success;
  IF v_fail15 >= 5 OR v_fail24 >= 20 THEN RETURN '00000000-0000-0000-0000-000000000000'; END IF;
  IF _code ~ '^AGD-[A-Z2-9]{6}$' OR upper(trim(_code)) ~ '^AGD-[A-Z2-9]{6}$' THEN
    SELECT id INTO v_biz FROM public.businesses WHERE upper(access_code)=upper(trim(_code));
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

-- reivindicação: retorna ativo | aguardando_aprovacao | sem_convite | codigo_invalido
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

  -- trava o convite: a segunda conta simultânea espera e depois não o encontra
  SELECT * INTO m FROM public.business_members
   WHERE business_id=v_biz AND lower(email)=v_email AND user_id IS NULL AND status='pendente'
   FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','sem_convite','business_name',b.name); END IF;

  v_status := CASE WHEN b.require_staff_approval THEN 'aguardando_aprovacao' ELSE 'ativo' END;
  UPDATE public.business_members SET user_id=v_uid, status=v_status, updated_at=now() WHERE id=m.id;

  -- registro operacional: reutiliza o do convite; senão um sem vínculo com o mesmo e-mail; senão cria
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

-- código válido sem convite: só pedido; sem acesso e sem staff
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
  IF _role IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.custom_roles WHERE id=_role AND business_id=m.business_id)
  THEN RAISE EXCEPTION 'cargo inválido'; END IF;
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
    '{"view_agenda":true,"view_all_agenda":true,"edit_agenda":true,"manage_staff":true,"manage_clients":true,"manage_services":true,"view_reports":true,"manage_settings":false,"view_finances":true}',true),
   (v_biz,'Recepcionista','Gerencia agendamentos e cadastro de clientes.',
    '{"view_agenda":true,"view_all_agenda":true,"edit_agenda":true,"manage_staff":false,"manage_clients":true,"manage_services":false,"view_reports":false,"manage_settings":false,"view_finances":false}',true),
   (v_biz,'Profissional','Acompanha a própria agenda e conclui atendimentos.',
    '{"view_agenda":true,"view_all_agenda":false,"edit_agenda":false,"manage_staff":false,"manage_clients":false,"manage_services":false,"view_reports":false,"manage_settings":false,"view_finances":false}',true);
  RETURN v_biz;
END $$;

-- dados mínimos de clientes para a agenda
CREATE FUNCTION public.agenda_client_names(_biz uuid) RETURNS TABLE(id uuid, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT c.id, c.name FROM public.clients c
  WHERE c.business_id=_biz
    AND ( public.my_has_perm(_biz,'view_all_agenda')
       OR ( public.my_has_perm(_biz,'view_agenda') AND EXISTS (
              SELECT 1 FROM public.appointments a
              WHERE a.client_id=c.id AND a.business_id=_biz AND a.staff_id=public.my_staff_id(_biz))))
$$;

CREATE FUNCTION public.team_directory(_biz uuid)
RETURNS TABLE(member_id uuid, staff_id uuid, full_name text, avatar_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT bm.id, s.id, bm.full_name, bm.avatar_url
  FROM public.business_members bm LEFT JOIN public.staff_members s ON s.member_id=bm.id
  WHERE bm.business_id=_biz AND bm.status='ativo' AND public.my_is_member(_biz)
$$;

-- grants individuais
REVOKE ALL ON FUNCTION public._check_code(text), public._require_confirmed()
  FROM PUBLIC, anon, authenticated;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'my_is_owner(uuid)','my_is_member(uuid)','my_has_perm(uuid,text)','my_staff_id(uuid)',
    'my_client_in_business(uuid,uuid)','claim_staff_invite(text)','request_business_join(text)',
    'invite_business_member(uuid,text,text,text,uuid)','update_business_member(uuid,text,text,uuid)',
    'review_business_member(uuid,boolean,uuid)','remove_business_member(uuid)',
    'create_owner_business(text,text,text)','agenda_client_names(uuid)','team_directory(uuid)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.handle_new_user_profile() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.generate_business_code() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_business_access_code(text) FROM PUBLIC, anon, authenticated;
```
O trigger `on_auth_user_created_profile` executa `handle_new_user_profile` como dono da função, então continua funcionando sem grant a usuários. O teste T-REG-1 confirma isso.

### M3 — substituição completa das políticas (uma transação)
```sql
-- 1. remoção de TODAS as políticas antigas listadas no levantamento
DROP POLICY "Members can view own membership or business team" ON public.business_members;
DROP POLICY "Owners and managers can insert members"            ON public.business_members;
DROP POLICY "Owners and managers can update members"            ON public.business_members;
DROP POLICY "Owners and managers can delete members"            ON public.business_members;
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
-- mantidas: businesses "Users manage own business", profiles (3), tasks "Users manage own tasks"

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

-- 6. staff_members (member_id/status só mudam via RPC: coluna protegida por trigger abaixo)
CREATE POLICY stf_select ON public.staff_members FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY stf_update ON public.staff_members FOR UPDATE TO authenticated
  USING (public.my_has_perm(business_id,'manage_staff')) WITH CHECK (public.my_has_perm(business_id,'manage_staff'));
REVOKE INSERT, DELETE ON public.staff_members FROM anon, authenticated;
REVOKE UPDATE ON public.staff_members FROM authenticated;
GRANT UPDATE (name, role, is_available, phone, avatar_url) ON public.staff_members TO authenticated;

-- 7. appointments
CREATE POLICY apt_select ON public.appointments FOR SELECT TO authenticated
  USING ( public.my_has_perm(business_id,'view_all_agenda')
       OR (public.my_has_perm(business_id,'view_agenda') AND staff_id IS NOT NULL
           AND staff_id = public.my_staff_id(business_id)) );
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

-- 9. custom_roles
CREATE POLICY cr_select ON public.custom_roles FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY cr_insert ON public.custom_roles FOR INSERT TO authenticated WITH CHECK (public.my_has_perm(business_id,'manage_staff'));
CREATE POLICY cr_update ON public.custom_roles FOR UPDATE TO authenticated
  USING (public.my_has_perm(business_id,'manage_staff')) WITH CHECK (public.my_has_perm(business_id,'manage_staff'));
CREATE POLICY cr_delete ON public.custom_roles FOR DELETE TO authenticated
  USING (public.my_has_perm(business_id,'manage_staff') AND NOT is_system);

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

-- 13. availability_requests
CREATE POLICY ar_select ON public.availability_requests FOR SELECT TO authenticated
  USING ((requester_user_id = auth.uid() AND public.my_is_member(business_id))
         OR public.my_has_perm(business_id,'manage_staff'));
CREATE POLICY ar_insert ON public.availability_requests FOR INSERT TO authenticated
  WITH CHECK (requester_user_id = auth.uid() AND status='pendente'
    AND staff_id = public.my_staff_id(business_id));
CREATE POLICY ar_update ON public.availability_requests FOR UPDATE TO authenticated
  USING (public.my_has_perm(business_id,'manage_staff')) WITH CHECK (public.my_has_perm(business_id,'manage_staff'));

-- 14. nada operacional para anon
REVOKE ALL ON public.business_members, public.appointments, public.clients, public.services,
  public.staff_members, public.time_blocks, public.custom_roles, public.staff_schedules,
  public.staff_services, public.business_holidays, public.availability_requests, public.businesses,
  public.profiles, public.tasks FROM anon;

-- 15. helpers antigos fora do alcance de usuários
REVOKE ALL ON FUNCTION public.has_business_permission(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_business_member(uuid,uuid)          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_business_owner(uuid,uuid)           FROM PUBLIC, anon, authenticated;

-- 16. pós-checagem (qualquer falha desfaz a migração inteira)
DO $$ DECLARE n int; BEGIN
  -- políticas antigas ou helpers antigos
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
             AND concat(qual,' ',with_check) ~ '(has_business_permission|is_business_member|is_business_owner)\(')
  THEN RAISE EXCEPTION 'política usa helper antigo'; END IF;
  -- padrão legado de dono nas tabelas operacionais
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
             AND tablename IN ('appointments','clients','services','staff_members','time_blocks')
             AND concat(qual,' ',with_check) ~ 'auth\.uid\(\) = user_id')
  THEN RAISE EXCEPTION 'política legada auth.uid() = user_id remanescente'; END IF;
  -- nenhuma política para anon/public
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND roles && ARRAY['public','anon']::name[])
  THEN RAISE EXCEPTION 'política aplicada a anon/public'; END IF;
  -- business_members só com SELECT
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='business_members' AND cmd<>'SELECT')
  THEN RAISE EXCEPTION 'business_members com política de escrita'; END IF;
  -- contagem exata de políticas por tabela
  SELECT count(*) INTO n FROM pg_policies WHERE schemaname='public';
  IF n <> 43 THEN RAISE EXCEPTION 'total de políticas inesperado: %', n; END IF;
  -- permissões residuais
  IF has_function_privilege('authenticated','public.has_business_permission(uuid,uuid,text)','EXECUTE')
  OR has_function_privilege('anon','public.my_has_perm(uuid,text)','EXECUTE')
  OR has_function_privilege('authenticated','public.handle_new_user_profile()','EXECUTE')
  OR has_function_privilege('authenticated','public.validate_business_access_code(text)','EXECUTE')
  OR has_function_privilege('authenticated','public._check_code(text)','EXECUTE')
  THEN RAISE EXCEPTION 'permissão residual de função'; END IF;
  IF has_table_privilege('authenticated','public.business_members','INSERT')
  OR has_table_privilege('authenticated','public.business_members','UPDATE')
  OR has_table_privilege('authenticated','public.business_members','DELETE')
  OR has_table_privilege('anon','public.appointments','SELECT')
  THEN RAISE EXCEPTION 'permissão residual de tabela'; END IF;
END $$;
```
O total de 43 políticas é calculado assim: 4 de businesses e profiles mantidas + 1 de tasks + 38 novas. O número exato é recontado na implementação a partir do próprio SQL e atualizado antes de aplicar.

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
Os 3 órfãos (1 agendamento, 1 cliente, 1 serviço) continuam preservados e sem alteração até sua decisão. Enquanto existirem, M4 aborta sozinha.

## 5. Frontend alterado
- `src/routes/auth.tsx`:
  - Remove os INSERTs em `business_members` e a validação anônima do código.
  - O cadastro só cria a conta; o código digitado fica guardado no navegador apenas como conveniência.
- `src/routes/_authenticated/route.tsx`:
  - No primeiro acesso com código pendente, chama `claim_staff_invite`.
  - Mensagens distintas para: `ativo`, `aguardando_aprovacao`, `sem_convite` (botão "Solicitar entrada"), `codigo_invalido`, `bloqueado_temporariamente`, `email_nao_confirmado` e `acesso_encerrado`.
- `src/lib/permissions.ts`: inclui `view_all_agenda`; `ensureOwnerBusiness` passa a chamar `create_owner_business`.
- `src/routes/_authenticated/funcionarios.tsx`:
  - Convidar, editar, aprovar/recusar e remover passam a usar as RPCs.
  - Nova lista de pedidos pendentes.
  - Equipe carregada por `team_directory`.
- `clientes.tsx`, `servicos.tsx`, `agenda.tsx`, `dashboard.tsx`, `configuracoes.tsx`: enviam e filtram `business_id` explicitamente. A agenda usa `agenda_client_names`.
- `src/test/`: testes da matriz de permissões (`parsePermissions`, `view_all_agenda`).

## 6. Testes de aceitação
Os testes rodam em SQL, com `SET LOCAL role authenticated` e `request.jwt.claims` dentro de transações finalizadas com ROLLBACK, e no navegador. Personas: Owner A, Gerente A, Recepcionista A, Profissional P1 e Profissional P2 (empresa A), funcionário pendente A, solicitante A e Owner B (empresa B).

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
| T-MIG-1 | Pré e pós-checagens de M1/M3/M4 | abortam com dados divergentes (testado em transação com ROLLBACK) |

Critérios de aceite:
- Todos os testes passam.
- O linter de segurança não aponta alertas novos.
- `bunx vitest run` passa.
- Zero duplicidades nos índices únicos.
- Os 3 órfãos continuam intactos.

## 7. Créditos estimados
| Item | Créditos |
|---|---|
| Snapshot + M1 | 4–6 |
| M2 (tabela, helpers, 11 RPCs, grants) | 12–16 |
| F1 (cadastro, claim, convites, aprovação) | 10–14 |
| M3 (38 políticas + revokes + pós-checagem) | 8–11 |
| F2 (business_id, agenda própria/total, clientes) | 8–12 |
| M4 | 1–2 |
| Testes de aceitação | 8–12 |
| **Total** | **~51–73** |

## 8. Riscos residuais
- O nome da empresa é revelado a quem acerta um código válido. Esse risco é mitigado pelo limite de tentativas e pela exigência de e-mail confirmado.
- Profissionais deixam de ver a agenda inteira: é uma mudança de comportamento visível.
- `ON DELETE CASCADE` continua nas chaves antigas (por exemplo, appointments → clients e staff_* → businesses); a revisão delas fica para uma etapa futura.
- A conferência de conflitos de horário fica fora desta etapa (Etapa 2).

## 9. Dependem de decisão sua
1. Dar `view_all_agenda` a todo cargo que já tenha `edit_agenda` (proposto), ou definir cargo a cargo.
2. Destino dos 3 órfãos: arquivar, associar manualmente ou manter. M4 só roda depois dessa decisão.
3. Ordem de fechamento da brecha: M3 logo após F1 (proposto) ou o DROP isolado antes de F1.
4. Limites de tentativas: 5 em 15 minutos e 20 em 24 horas (proposto).
