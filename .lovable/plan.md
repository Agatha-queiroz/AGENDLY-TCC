# Etapa 1 — Segurança e vínculo de funcionários (versão final)

## 1. Pré-requisitos verificados (leitura, 03/12/2026)
- Colunas: `clients`, `services` e `time_blocks` não têm `business_id`; `staff_members.business_id` e `appointments.business_id` são anuláveis; `staff_members.member_id` está preenchido em 100% das linhas.
- `businesses.user_id` é UNIQUE, então cada dono tem no máximo uma empresa. O backfill pelo dono é determinístico, não uma suposição.
- Estados reais: business_members `ativo/owner`, `ativo/staff`, `pendente/staff`; staff_members `ativo`, `pendente`; appointments `agendado`, `confirmado`; availability_requests vazia. Não existe CHECK de status em business_members.
- Duplicidade: 2 linhas `pendente`, `user_id` nulo, mesma empresa e mesmo e-mail (ids c3a06dde…, 5eb0d81a…).
- time_blocks (2 linhas): as duas com `staff_id` nulo e dono com empresa identificada → bloqueios corporativos daquela empresa.
- Órfãos sem empresa identificável: 1 appointment, 1 client, 1 service.
- Não existem views públicas, nem índices únicos em business_members além da PK.
- Políticas atuais: as mesmas do relatório anterior (INSERT vulnerável confirmado).

## 2. Decisões
- Vocabulário de status em business_members: `pendente` (convite do Owner, sem conta), `aguardando_aprovacao`, `solicitado` (código sem convite), `ativo`, `recusado`, `removido`. `pendente` é mantido para não quebrar os dados atuais.
- Novos helpers sem UID como parâmetro: `my_is_member(_biz)`, `my_has_perm(_biz,_perm)`, `my_is_owner(_biz)`, todos usando `auth.uid()` internamente. Os helpers antigos (que recebem `_user_id`) são reescritos nas políticas e ficam com EXECUTE revogado de anon/authenticated → ninguém consulta as permissões de outro UID.
- Em vez da view `appointment_client_names`: uma view SECURITY DEFINER ignora a RLS de clients e tende a vazar dados; uma view `security_invoker` exigiria liberar SELECT em clients. A solução é a RPC `agenda_client_names(_biz)`, que retorna somente `id, name` quando há `view_agenda` e nada mais. Telefone e observações continuam acessíveis só com `manage_clients`.
- O status retornado por `claim_staff_invite` é `ativo` ou `aguardando_aprovacao`, e a interface mostra uma mensagem diferente para cada um. Se não houver convite, retorna `sem_convite`, e a interface oferece "Solicitar entrada" (`request_business_join` → `solicitado`).

## 3. Ordem e recuperação
```text
M1 saneamento aditivo ─▶ M2 helpers + RPCs ─▶ F1 frontend usa RPCs
 ─▶ M3 (1 transação) troca TODAS as políticas + fecha INSERT + revoga helpers antigos
 ─▶ F2 telas enviam business_id ─▶ M4 NOT NULL (só após sua decisão sobre os 3 órfãos)
```
- Cada migração é atômica: se der erro, nada é aplicado. Antes de M3, um snapshot de `pg_policies` vai para o relatório.
- Brecha atual: M1/M2 não a ampliam. Opção mais segura: aplicar M3a (só o DROP do INSERT vulnerável) logo após M2 e antes do F1. O cadastro de funcionário fica indisponível até o F1, cerca de minutos dentro da mesma sessão de build.
- Reversão: M3 tem um script inverso que recria as políticas antigas, exceto o INSERT vulnerável, que nunca volta. M2 é revertida com `DROP FUNCTION`. As colunas de M1 ficam (são aditivas).

## 4. SQL completo

### M1 — saneamento e estrutura (aditiva)
```sql
-- pré-checagem: aborta se o cenário mudou
DO $$ BEGIN
  IF (SELECT count(*) FROM public.business_members
      WHERE id IN ('c3a06dde-9ecf-4312-9246-575c80161833','5eb0d81a-6c90-4d39-acae-84d342525ac4')
        AND user_id IS NULL AND status='pendente') <> 2
  THEN RAISE EXCEPTION 'duplicidade mudou; revisar'; END IF;
END $$;

-- duplicidade: mantém a linha referenciada por staff_members; se ambas forem, mantém a mais antiga e repontar
WITH d AS (
  SELECT bm.id, bm.created_at,
         EXISTS(SELECT 1 FROM public.staff_members s WHERE s.member_id=bm.id) AS ref
  FROM public.business_members bm
  WHERE bm.id IN ('c3a06dde-9ecf-4312-9246-575c80161833','5eb0d81a-6c90-4d39-acae-84d342525ac4')
), k AS (SELECT id FROM d ORDER BY ref DESC, created_at ASC LIMIT 1)
UPDATE public.staff_members s SET member_id=(SELECT id FROM k)
 WHERE s.member_id IN (SELECT id FROM d) AND s.member_id <> (SELECT id FROM k);
-- a segunda linha não é apagada: vira 'removido'
UPDATE public.business_members SET status='removido', updated_at=now()
 WHERE id IN ('c3a06dde-9ecf-4312-9246-575c80161833','5eb0d81a-6c90-4d39-acae-84d342525ac4')
   AND id <> (SELECT id FROM public.business_members
              WHERE id IN ('c3a06dde-9ecf-4312-9246-575c80161833','5eb0d81a-6c90-4d39-acae-84d342525ac4')
              ORDER BY EXISTS(SELECT 1 FROM public.staff_members s WHERE s.member_id=business_members.id) DESC, created_at
              LIMIT 1);
-- staff ligado ao removido (se houver) também vira 'removido'

ALTER TABLE public.business_members ADD CONSTRAINT business_members_status_chk
  CHECK (status IN ('pendente','aguardando_aprovacao','solicitado','ativo','recusado','removido'));
ALTER TABLE public.business_members ADD CONSTRAINT business_members_role_chk
  CHECK (member_role IN ('owner','staff'));
ALTER TABLE public.business_members ALTER COLUMN status SET DEFAULT 'pendente';
CREATE UNIQUE INDEX bm_biz_user_uq  ON public.business_members(business_id,user_id) WHERE user_id IS NOT NULL AND status <> 'removido';
CREATE UNIQUE INDEX bm_biz_email_uq ON public.business_members(business_id,lower(email)) WHERE status <> 'removido';
CREATE UNIQUE INDEX sm_member_uq    ON public.staff_members(member_id) WHERE member_id IS NOT NULL;

ALTER TABLE public.clients     ADD COLUMN business_id uuid REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE public.services    ADD COLUMN business_id uuid REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE public.time_blocks ADD COLUMN business_id uuid REFERENCES public.businesses(id) ON DELETE CASCADE,
                               ADD COLUMN scope text NOT NULL DEFAULT 'individual'
                               CHECK (scope IN ('empresa','individual'));
CREATE INDEX ON public.clients(business_id); CREATE INDEX ON public.services(business_id);
CREATE INDEX ON public.time_blocks(business_id); CREATE INDEX ON public.appointments(business_id);

-- backfill determinístico (businesses.user_id é UNIQUE)
UPDATE public.clients c  SET business_id=b.id FROM public.businesses b WHERE b.user_id=c.user_id AND c.business_id IS NULL;
UPDATE public.services s SET business_id=b.id FROM public.businesses b WHERE b.user_id=s.user_id AND s.business_id IS NULL;
UPDATE public.appointments a SET business_id=b.id FROM public.businesses b WHERE b.user_id=a.user_id AND a.business_id IS NULL;
-- time_blocks: com profissional → empresa do profissional; sem profissional → corporativo da empresa do dono
UPDATE public.time_blocks t SET business_id=s.business_id, scope='individual'
  FROM public.staff_members s WHERE t.staff_id=s.id AND t.business_id IS NULL AND s.business_id IS NOT NULL;
UPDATE public.time_blocks t SET business_id=b.id, scope='empresa'
  FROM public.businesses b WHERE t.staff_id IS NULL AND b.user_id=t.user_id AND t.business_id IS NULL;
-- quem continuar NULL fica órfão: invisível pela RLS e listado no relatório
COMMENT ON COLUMN public.clients.business_id IS 'NULL = registro órfão legado, pendente de decisão';
```

### M2 — helpers e RPCs
```sql
CREATE FUNCTION public.my_is_member(_biz uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=public,pg_temp AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS(SELECT 1 FROM public.businesses WHERE id=_biz AND user_id=auth.uid())
    OR EXISTS(SELECT 1 FROM public.business_members WHERE business_id=_biz AND user_id=auth.uid() AND status='ativo'))
$$;
CREATE FUNCTION public.my_is_owner(_biz uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=public,pg_temp AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS(SELECT 1 FROM public.businesses WHERE id=_biz AND user_id=auth.uid())
    OR EXISTS(SELECT 1 FROM public.business_members WHERE business_id=_biz AND user_id=auth.uid()
              AND member_role='owner' AND status='ativo'))
$$;
CREATE FUNCTION public.my_has_perm(_biz uuid, _perm text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=public,pg_temp AS $$
  SELECT _perm IN ('view_agenda','edit_agenda','manage_staff','manage_clients','manage_services',
                   'view_reports','manage_settings','view_finances')
  AND (public.my_is_owner(_biz) OR EXISTS(
    SELECT 1 FROM public.business_members bm JOIN public.custom_roles cr
      ON cr.id=bm.custom_role_id AND cr.business_id=bm.business_id
    WHERE bm.business_id=_biz AND bm.user_id=auth.uid() AND bm.status='ativo'
      AND COALESCE((cr.permissions->>_perm)::boolean,false)))
$$;
CREATE FUNCTION public.my_staff_id(_biz uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=public,pg_temp AS $$
  SELECT s.id FROM public.staff_members s JOIN public.business_members bm ON bm.id=s.member_id
  WHERE s.business_id=_biz AND bm.user_id=auth.uid() AND bm.status='ativo' LIMIT 1
$$;

-- convite feito pelo Owner (cria member + staff na mesma transação, sem duplicar)
CREATE FUNCTION public.invite_business_member(_biz uuid,_email text,_name text,_phone text,_role uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_email text:=lower(trim(_email)); v_m uuid;
BEGIN
  IF NOT public.my_has_perm(_biz,'manage_staff') THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(v_email)>255 THEN RAISE EXCEPTION 'e-mail inválido'; END IF;
  IF length(trim(_name)) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'nome inválido'; END IF;
  IF _role IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.custom_roles WHERE id=_role AND business_id=_biz)
    THEN RAISE EXCEPTION 'cargo inválido'; END IF;
  INSERT INTO public.business_members(business_id,email,full_name,phone,custom_role_id,member_role,status)
    VALUES(_biz,v_email,trim(_name),COALESCE(trim(_phone),''),_role,'staff','pendente') RETURNING id INTO v_m;
  INSERT INTO public.staff_members(user_id,business_id,member_id,name,email,phone,status)
    VALUES(auth.uid(),_biz,v_m,trim(_name),v_email,COALESCE(trim(_phone),''),'pendente');
  RETURN v_m;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'já existe convite ou vínculo para este e-mail';
END $$;

-- reivindicação pelo destinatário
CREATE FUNCTION public.claim_staff_invite(_code text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_uid uuid:=auth.uid(); v_email text; v_conf timestamptz; v_biz public.businesses;
        v_m public.business_members; v_status text; v_staff uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'não autenticado' USING ERRCODE='42501'; END IF;
  IF _code IS NULL OR length(trim(_code)) > 20 THEN RAISE EXCEPTION 'código inválido'; END IF;
  SELECT lower(email),email_confirmed_at INTO v_email,v_conf FROM auth.users WHERE id=v_uid;
  IF v_conf IS NULL THEN RAISE EXCEPTION 'confirme seu e-mail antes de entrar na equipe'; END IF;
  SELECT * INTO v_biz FROM public.businesses WHERE upper(access_code)=upper(trim(_code));
  IF NOT FOUND THEN RAISE EXCEPTION 'código inválido'; END IF;
  IF EXISTS(SELECT 1 FROM public.business_members WHERE business_id=v_biz.id
            AND (user_id=v_uid OR lower(email)=v_email) AND status IN ('removido','recusado'))
    THEN RAISE EXCEPTION 'acesso encerrado; fale com o responsável'; END IF;
  SELECT * INTO v_m FROM public.business_members WHERE business_id=v_biz.id AND user_id=v_uid
    AND status IN ('ativo','aguardando_aprovacao','solicitado');
  IF FOUND THEN RETURN v_m.status; END IF;               -- idempotente
  SELECT * INTO v_m FROM public.business_members
   WHERE business_id=v_biz.id AND lower(email)=v_email AND user_id IS NULL AND status='pendente'
   FOR UPDATE;                                            -- trava contra disputa simultânea
  IF NOT FOUND THEN RETURN 'sem_convite'; END IF;
  v_status:=CASE WHEN v_biz.require_staff_approval THEN 'aguardando_aprovacao' ELSE 'ativo' END;
  UPDATE public.business_members SET user_id=v_uid,status=v_status,updated_at=now() WHERE id=v_m.id;
  -- associa ao registro operacional existente; cria só se não houver
  SELECT id INTO v_staff FROM public.staff_members WHERE business_id=v_biz.id
    AND (member_id=v_m.id OR (member_id IS NULL AND lower(email)=v_email)) ORDER BY (member_id=v_m.id) DESC LIMIT 1 FOR UPDATE;
  IF v_staff IS NULL THEN
    INSERT INTO public.staff_members(user_id,business_id,member_id,name,email,phone,status)
      VALUES(v_biz.user_id,v_biz.id,v_m.id,v_m.full_name,v_email,v_m.phone,
             CASE WHEN v_status='ativo' THEN 'ativo' ELSE 'pendente' END);
  ELSE
    UPDATE public.staff_members SET member_id=v_m.id,
      status=CASE WHEN v_status='ativo' THEN 'ativo' ELSE 'pendente' END WHERE id=v_staff;
  END IF;
  RETURN v_status;                                         -- 'ativo' | 'aguardando_aprovacao'
END $$;

-- código válido sem convite: apenas pedido, sem acesso nem staff
CREATE FUNCTION public.request_business_join(_code text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_uid uuid:=auth.uid(); v_email text; v_conf timestamptz; v_biz uuid; v_name text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'não autenticado' USING ERRCODE='42501'; END IF;
  SELECT lower(email),email_confirmed_at INTO v_email,v_conf FROM auth.users WHERE id=v_uid;
  IF v_conf IS NULL THEN RAISE EXCEPTION 'confirme seu e-mail'; END IF;
  SELECT id INTO v_biz FROM public.businesses WHERE upper(access_code)=upper(trim(_code));
  IF v_biz IS NULL THEN RAISE EXCEPTION 'código inválido'; END IF;
  IF EXISTS(SELECT 1 FROM public.business_members WHERE business_id=v_biz
            AND (user_id=v_uid OR lower(email)=v_email) AND status<>'pendente')
    THEN RAISE EXCEPTION 'já existe um vínculo ou pedido para esta conta'; END IF;
  SELECT full_name INTO v_name FROM public.profiles WHERE id=v_uid;
  INSERT INTO public.business_members(business_id,user_id,email,full_name,member_role,status)
    VALUES(v_biz,v_uid,v_email,COALESCE(v_name,''),'staff','solicitado');
  RETURN 'solicitado';
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'já existe um vínculo ou pedido para esta conta';
END $$;

-- aprovação/recusa pelo Owner (ou manage_staff), atômica
CREATE FUNCTION public.review_business_member(_member uuid,_approve boolean,_role uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_m public.business_members; v_staff uuid;
BEGIN
  SELECT * INTO v_m FROM public.business_members WHERE id=_member FOR UPDATE;
  IF NOT FOUND OR NOT public.my_has_perm(v_m.business_id,'manage_staff')
    THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  IF v_m.status NOT IN ('solicitado','aguardando_aprovacao') THEN RAISE EXCEPTION 'pedido já analisado'; END IF;
  IF NOT _approve THEN
    UPDATE public.business_members SET status='recusado',updated_at=now() WHERE id=_member; RETURN 'recusado';
  END IF;
  IF _role IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.custom_roles WHERE id=_role AND business_id=v_m.business_id)
    THEN RAISE EXCEPTION 'cargo inválido'; END IF;
  UPDATE public.business_members SET status='ativo',custom_role_id=COALESCE(_role,custom_role_id),updated_at=now()
   WHERE id=_member;
  SELECT id INTO v_staff FROM public.staff_members WHERE business_id=v_m.business_id
    AND (member_id=_member OR (member_id IS NULL AND lower(email)=lower(v_m.email)))
    ORDER BY (member_id=_member) DESC LIMIT 1 FOR UPDATE;
  IF v_staff IS NULL THEN
    INSERT INTO public.staff_members(user_id,business_id,member_id,name,email,phone,status)
      SELECT b.user_id,b.id,_member,v_m.full_name,v_m.email,v_m.phone,'ativo'
      FROM public.businesses b WHERE b.id=v_m.business_id;
  ELSE
    UPDATE public.staff_members SET member_id=_member,status='ativo' WHERE id=v_staff;
  END IF;
  RETURN 'ativo';
END $$;

-- remoção (soft) pelo Owner
CREATE FUNCTION public.remove_business_member(_member uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_m public.business_members;
BEGIN
  SELECT * INTO v_m FROM public.business_members WHERE id=_member FOR UPDATE;
  IF NOT FOUND OR NOT public.my_has_perm(v_m.business_id,'manage_staff') OR v_m.member_role='owner'
    THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  UPDATE public.business_members SET status='removido',updated_at=now() WHERE id=_member;
  UPDATE public.staff_members SET status='inativo',is_available=false WHERE member_id=_member;
END $$;

-- criação atômica da empresa do Owner
CREATE FUNCTION public.create_owner_business(_name text,_phone text,_category text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_uid uuid:=auth.uid(); v_email text; v_biz uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'não autenticado' USING ERRCODE='42501'; END IF;
  SELECT id INTO v_biz FROM public.businesses WHERE user_id=v_uid;
  IF v_biz IS NOT NULL THEN RETURN v_biz; END IF;
  IF length(trim(COALESCE(_name,''))) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'nome inválido'; END IF;
  SELECT email INTO v_email FROM auth.users WHERE id=v_uid;
  INSERT INTO public.businesses(user_id,name,phone,category,slug,access_code)
    VALUES(v_uid,trim(_name),COALESCE(_phone,''),COALESCE(_category,''),
           lower(regexp_replace(trim(_name),'[^a-zA-Z0-9]+','-','g'))||'-'||substr(md5(random()::text),1,4),
           public.generate_business_code()) RETURNING id INTO v_biz;
  INSERT INTO public.business_members(business_id,user_id,member_role,email,full_name,status)
    SELECT v_biz,v_uid,'owner',v_email,COALESCE(p.full_name,''),'ativo' FROM public.profiles p WHERE p.id=v_uid;
  INSERT INTO public.custom_roles(business_id,name,description,permissions,is_system) VALUES
   (v_biz,'Gerente','Acesso amplo à operação, equipe e relatórios.','{"view_agenda":true,"edit_agenda":true,"manage_staff":true,"manage_clients":true,"manage_services":true,"view_reports":true,"manage_settings":false,"view_finances":true}',true),
   (v_biz,'Recepcionista','Gerencia agendamentos e cadastro de clientes.','{"view_agenda":true,"edit_agenda":true,"manage_clients":true}',true),
   (v_biz,'Profissional','Acompanha a própria agenda e conclui atendimentos.','{"view_agenda":true}',true);
  RETURN v_biz;
END $$;

CREATE FUNCTION public.my_client_in_business(_client uuid,_biz uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT public.my_is_member(_biz) AND EXISTS(SELECT 1 FROM public.clients WHERE id=_client AND business_id=_biz)
$$;

-- dados mínimos para a agenda (sem telefone/observações)
CREATE FUNCTION public.agenda_client_names(_biz uuid) RETURNS TABLE(id uuid,name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT c.id,c.name FROM public.clients c
  WHERE c.business_id=_biz AND public.my_has_perm(_biz,'view_agenda')
$$;
-- diretório da equipe sem dados pessoais
CREATE FUNCTION public.team_directory(_biz uuid) RETURNS TABLE(member_id uuid,full_name text,avatar_url text,status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT bm.id,bm.full_name,bm.avatar_url,bm.status FROM public.business_members bm
  WHERE bm.business_id=_biz AND bm.status='ativo' AND public.my_is_member(_biz)
$$;

-- grants individuais
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
   'my_is_member(uuid)','my_is_owner(uuid)','my_has_perm(uuid,text)','my_staff_id(uuid)','my_client_in_business(uuid,uuid)',
   'invite_business_member(uuid,text,text,text,uuid)','claim_staff_invite(text)','request_business_join(text)',
   'review_business_member(uuid,boolean,uuid)','remove_business_member(uuid)',
   'create_owner_business(text,text,text)','agenda_client_names(uuid)','team_directory(uuid)']
  LOOP EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon',f);
       EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated',f); END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.handle_new_user_profile() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.generate_business_code() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_business_access_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_business_access_code(text) TO authenticated;
```
O trigger continua chamando `handle_new_user_profile`, porque o trigger executa a função como seu dono (postgres), que não precisa de grant. `service_role` não recebe grants extras porque nenhuma rotina de servidor usa essas RPCs.

`validate_business_access_code` passa a retornar somente `business_name, require_staff_approval`, sem `business_id`. Essa alteração entra em M2 como `CREATE OR REPLACE` com `DROP` prévio da assinatura antiga.

### M3 — troca de políticas (uma transação)
```sql
-- business_members: escrita só via RPC
DROP POLICY "Owners and managers can insert members" ON public.business_members;
DROP POLICY "Owners and managers can update members" ON public.business_members;
DROP POLICY "Owners and managers can delete members" ON public.business_members;
DROP POLICY "Members can view own membership or business team" ON public.business_members;
CREATE POLICY bm_select ON public.business_members FOR SELECT TO authenticated
  USING (user_id=auth.uid() OR public.my_has_perm(business_id,'manage_staff'));
-- membros comuns veem a equipe por team_directory (sem telefone/e-mail)
CREATE POLICY bm_update_staff ON public.business_members FOR UPDATE TO authenticated
  USING (public.my_has_perm(business_id,'manage_staff') AND member_role<>'owner')
  WITH CHECK (public.my_has_perm(business_id,'manage_staff') AND member_role<>'owner'
              AND status IN ('pendente','ativo','aguardando_aprovacao'));   -- troca de cargo/dados

-- businesses
CREATE POLICY biz_member_select ON public.businesses FOR SELECT TO authenticated USING (public.my_is_member(id));
-- (política do dono "Users manage own business" permanece)

-- clients
DROP POLICY "Users manage own clients" ON public.clients;
CREATE POLICY cli_all ON public.clients FOR ALL TO authenticated
  USING (public.my_has_perm(business_id,'manage_clients'))
  WITH CHECK (public.my_has_perm(business_id,'manage_clients'));

-- services
DROP POLICY "Users manage own services" ON public.services;
CREATE POLICY svc_select ON public.services FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY svc_write ON public.services FOR ALL TO authenticated
  USING (public.my_has_perm(business_id,'manage_services')) WITH CHECK (public.my_has_perm(business_id,'manage_services'));

-- staff_members
DROP POLICY "Users manage own staff" ON public.staff_members;
CREATE POLICY stf_select ON public.staff_members FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY stf_write ON public.staff_members FOR ALL TO authenticated
  USING (public.my_has_perm(business_id,'manage_staff')) WITH CHECK (public.my_has_perm(business_id,'manage_staff'));

-- appointments (cliente/serviço/profissional precisam ser da mesma empresa)
DROP POLICY "Users manage own appointments" ON public.appointments;
CREATE POLICY apt_select ON public.appointments FOR SELECT TO authenticated
  USING (public.my_has_perm(business_id,'view_agenda'));
CREATE POLICY apt_write ON public.appointments FOR ALL TO authenticated
  USING (public.my_has_perm(business_id,'edit_agenda'))
  WITH CHECK (public.my_has_perm(business_id,'edit_agenda')
    AND public.my_client_in_business(client_id,business_id)
    AND (service_id IS NULL OR EXISTS(SELECT 1 FROM public.services s WHERE s.id=service_id AND s.business_id=appointments.business_id))
    AND (staff_id IS NULL OR EXISTS(SELECT 1 FROM public.staff_members m WHERE m.id=staff_id AND m.business_id=appointments.business_id)));
-- my_client_in_business evita depender da RLS de clients para quem tem edit_agenda sem manage_clients.

-- time_blocks
DROP POLICY "Users manage own time blocks" ON public.time_blocks;
CREATE POLICY tb_select ON public.time_blocks FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY tb_company ON public.time_blocks FOR ALL TO authenticated
  USING (scope='empresa' AND public.my_has_perm(business_id,'manage_settings'))
  WITH CHECK (scope='empresa' AND staff_id IS NULL AND public.my_has_perm(business_id,'manage_settings'));
CREATE POLICY tb_individual ON public.time_blocks FOR ALL TO authenticated
  USING (scope='individual' AND (staff_id=public.my_staff_id(business_id) OR public.my_has_perm(business_id,'manage_staff')))
  WITH CHECK (scope='individual' AND staff_id IS NOT NULL
    AND EXISTS(SELECT 1 FROM public.staff_members m WHERE m.id=staff_id AND m.business_id=time_blocks.business_id)
    AND (staff_id=public.my_staff_id(business_id) OR public.my_has_perm(business_id,'manage_staff')));

-- tabelas da Etapa 2 reescritas com os novos helpers (mesma lógica de hoje)
-- custom_roles, staff_schedules, staff_services, business_holidays, availability_requests:
-- DROP das políticas atuais e CREATE equivalentes trocando has_business_permission(auth.uid(),x,p)
-- por my_has_perm(x,p) e is_business_member(auth.uid(),x) por my_is_member(x).

-- tasks: inalterada (pessoal). profiles: inalterada (só o próprio).

-- só agora os helpers antigos saem do alcance dos usuários
REVOKE ALL ON FUNCTION public.has_business_permission(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_business_member(uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_business_owner(uuid,uuid) FROM PUBLIC, anon, authenticated;

-- pós-checagem: aborta tudo se sobrar política antiga ou referência aos helpers antigos
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public'
     AND concat(qual,' ',with_check) ~ '(has_business_permission|is_business_member|is_business_owner)\(')
  THEN RAISE EXCEPTION 'política ainda usa helper antigo'; END IF;
END $$;
```

### M4 — obrigatoriedade (somente após sua decisão)
```sql
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.clients WHERE business_id IS NULL)
  OR EXISTS(SELECT 1 FROM public.services WHERE business_id IS NULL)
  OR EXISTS(SELECT 1 FROM public.appointments WHERE business_id IS NULL)
  OR EXISTS(SELECT 1 FROM public.time_blocks WHERE business_id IS NULL)
  THEN RAISE EXCEPTION 'há registros órfãos; decisão pendente'; END IF;
END $$;
ALTER TABLE public.clients ALTER COLUMN business_id SET NOT NULL;
-- idem services, appointments, time_blocks, staff_members
```
Os 3 órfãos (1 agendamento, 1 cliente, 1 serviço) não são apagados nem associados. Antes de M4 eles são listados para você decidir entre arquivar e associar manualmente.

## 5. Frontend (F1/F2)
- `auth.tsx`: remove os INSERTs diretos. O signUp só cria a conta, e o código digitado fica guardado localmente para o primeiro login.
- Layout autenticado: chama `claim_staff_invite` e mostra "Bem-vindo à equipe" (ativo), "Aguardando aprovação do responsável" (aguardando_aprovacao) ou "Solicitar entrada" (sem_convite → `request_business_join` → "Pedido enviado").
- `permissions.ts`: `ensureOwnerBusiness` passa a usar `create_owner_business`.
- `funcionarios.tsx`: convidar, aprovar e remover via RPCs, com lista de pedidos pendentes.
- `clientes`, `servicos`, `agenda` e `dashboard` enviam e filtram `business_id` explicitamente. A agenda usa `agenda_client_names`.

## 6. Testes e critérios de aceite
| Cenário | Esperado |
|---|---|
| Owner: cadastro/login/empresa | 1 empresa, 1 member owner, 3 cargos; repetir não duplica |
| Funcionário ativo (Recepcionista) | cria agendamento; vê clientes |
| Profissional (só view_agenda) | vê agenda e nomes; não lê telefone/observações; não edita; altera só o próprio bloqueio |
| Pendente / aguardando / solicitado | 0 linhas em tabelas operacionais |
| E-mail diferente do convite | `sem_convite`; nenhuma alteração no convite |
| E-mail não confirmado | claim recusado |
| Duas contas simultâneas | 1 vínculo; a outra recebe `sem_convite` ou erro de unicidade |
| Removido tenta voltar | recusado por claim e request |
| Outra empresa | SELECT 0 linhas; INSERT/UPDATE/DELETE negados; RPCs com ids alheios recusadas; `my_has_perm` só responde pelo próprio usuário |
| Falha transacional | erro forçado após o 1º INSERT em create/review → nenhuma linha parcial |
| Regressão Owner | login e telas atuais funcionando; `bunx vitest run` verde |
Os testes SQL usam `set local role authenticated` + `request.jwt.claims` dentro de transações com ROLLBACK. Aceite: todos passam, 0 duplicidades, linter sem alertas novos.

## 7. Créditos
| Migração/etapa | Créditos |
|---|---|
| Pré-checagem + M1 | 4–6 |
| M2 helpers + 9 RPCs + grants | 10–14 |
| F1 cadastro/convite/aprovação | 8–12 |
| M3 troca de políticas (inclui tabelas Etapa 2) | 6–9 |
| F2 business_id nas telas + agenda_client_names | 7–10 |
| M4 NOT NULL | 1–2 |
| Testes multi-perfil | 6–9 |
| Total | ~42–62 |
