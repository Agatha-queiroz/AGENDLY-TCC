# Etapa 1 — Segurança e vínculo de funcionários (revisão final)

## Estado confirmado (leitura)
- INSERT de `business_members` aceita `user_id = auth.uid() AND member_role='staff'` sem validação; `status` default `'ativo'`.
- Políticas `auth.uid() = user_id` em appointments, clients, services, staff_members, tasks, time_blocks.
- Funções SECURITY DEFINER com EXECUTE para PUBLIC/anon/authenticated.
- Saneamento: cada dono tem no máximo 1 empresa. appointments sem empresa: 13 identificáveis pelo dono, 1 sem empresa. clients: 1 sem empresa identificável; services: 1. staff_members sem empresa: 0. time_blocks: 2 (folga). 1 duplicidade (empresa+e-mail) em business_members.

## Permissões das funções (individuais)
| Função | authenticated | anon | Motivo |
|---|---|---|---|
| is_business_owner / is_business_member / has_business_permission | EXECUTE | não | usadas nas políticas |
| validate_business_access_code | EXECUTE | não | retorna só nome + exige aprovação |
| generate_business_code | não | não | chamada só dentro de create_owner_business |
| handle_new_user_profile | não | não | só o trigger (roda como owner, não precisa de grant) |
| create_owner_business, claim_staff_invite, request_business_join, review_join_request, invite_business_member, remove_business_member | EXECUTE | não | RPCs com validação interna |
Todas: `SECURITY DEFINER`, `SET search_path = public, pg_temp`, nomes qualificados, `auth.uid()` obrigatório (exceção se nulo), parâmetros validados (trim, tamanho, formato).

## Convite e confirmação de e-mail
- Identidade = `auth.users.email` + `email_confirmed_at` (lidos dentro da função). `raw_user_meta_data` só pré-preenche o formulário, nunca autoriza.
- `claim_staff_invite(_code)`: exige e-mail confirmado; trava (`FOR UPDATE`) o convite `status='convidado'`, `user_id IS NULL`, `lower(email)=lower(e-mail da conta)` da empresa do código. Encontrou → vira `ativo` (ou `aguardando_aprovacao` se a empresa exigir) e liga `staff_members.member_id`. E-mail diferente → erro "convite não encontrado" (sem revelar existência).
- Código válido sem convite → `request_business_join` cria `business_members status='solicitado'`, sem `staff_members`, sem acesso (helpers só aceitam `ativo`).
- `review_join_request(_member_id, _approve)`: exige `manage_staff`; aprovação na mesma transação ativa o membro, atribui cargo e cria/associa `staff_members` (associa se já existir um sem member_id com mesmo e-mail na empresa, senão cria). Recusa → `recusado`.
- Removido (`status='removido'`) não pode reivindicar nem solicitar de novo; só o Owner reconvida.
- Duplicidade: índices únicos parciais + `FOR UPDATE`; segunda conta simultânea recebe erro.
- O claim roda no primeiro login após confirmação (layout autenticado), não no signUp.

## RLS (todas TO authenticated)
- business_members: SELECT próprio ou `is_business_member`; INSERT/UPDATE/DELETE **sem política direta** (só RPC). Owner mantém acesso por RPC.
- businesses: política atual do dono + SELECT para `is_business_member`.
- clients: SELECT/escrita `manage_clients`. Para a agenda, nome do cliente via view `appointment_client_names` (SECURITY INVOKER sobre RPC restrita a `view_agenda`) — sem telefone/observações.
- services: SELECT `is_business_member`; escrita `manage_services`.
- staff_members: SELECT `is_business_member`; escrita `manage_staff`.
- appointments: SELECT `view_agenda`; INSERT/UPDATE/DELETE `edit_agenda`; todos com `business_id` validado.
- time_blocks: nova coluna `scope ('empresa'|'individual')`. Empresa: escrita `manage_settings`. Individual: escrita pelo funcionário do próprio `staff_id` ou `manage_staff`. SELECT `is_business_member`.
- tasks: mantém por usuário.
- profiles: mantém só o próprio; equipe lê nome/avatar via RPC `get_team_directory(_business_id)` (membros ativos), sem expor telefone.

## business_id
- Sem preenchimento automático. Telas enviam `business_id` (empresa selecionada); políticas checam `is_business_member/has_business_permission(auth.uid(), business_id, ...)`.
- Saneamento: atualizar apenas linhas cujo `user_id` é dono de exatamente 1 empresa (13 appointments, clients e services correspondentes). As 3 sem empresa (1 appointment, 1 client, 1 service) ficam NULL, comentadas como órfãs, invisíveis pela RLS; relatório entregue para decisão antes de qualquer NOT NULL.
- `SET NOT NULL` só em migração posterior, após confirmação de 0 nulos ou decisão sobre órfãs.

## Ordem exata das migrações
```text
M1 aditiva: colunas business_id (nullable) em clients/services/time_blocks, scope, índices únicos parciais,
   default status 'convidado'; backfill determinístico; resolver duplicidade (status 'removido')
M2 RPCs + grants individuais (nenhuma política removida)
F1 frontend: auth.tsx/permissions.ts/funcionarios.tsx usam RPCs; layout chama claim
M3 numa única transação: DROP política INSERT vulnerável + bloquear UPDATE/DELETE direto + REVOKEs
M4 políticas operacionais novas (CREATE novas e DROP antigas na mesma transação)
F2 telas enviam business_id
M5 NOT NULL (só após aprovação do saneamento)
```
Janela vulnerável: a brecha existe hoje; M2 não a amplia e M3 fecha logo após F1. Se preferir fechar já, M3 pode vir antes de F1 (cadastro de funcionário fica indisponível minutos).

## SQL principal (resumo)
```sql
-- M1
ALTER TABLE public.clients ADD COLUMN business_id uuid REFERENCES public.businesses(id);
ALTER TABLE public.services ADD COLUMN business_id uuid REFERENCES public.businesses(id);
ALTER TABLE public.time_blocks ADD COLUMN business_id uuid REFERENCES public.businesses(id),
  ADD COLUMN scope text NOT NULL DEFAULT 'individual';
UPDATE public.clients c SET business_id=b.id FROM public.businesses b WHERE b.user_id=c.user_id AND c.business_id IS NULL;
-- idem services, time_blocks, appointments
ALTER TABLE public.business_members ALTER COLUMN status SET DEFAULT 'convidado';
CREATE UNIQUE INDEX bm_biz_user_uq ON public.business_members(business_id,user_id) WHERE user_id IS NOT NULL AND status<>'removido';
CREATE UNIQUE INDEX bm_biz_email_uq ON public.business_members(business_id,lower(email)) WHERE status<>'removido';

-- M2 (exemplo)
CREATE FUNCTION public.claim_staff_invite(_code text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_uid uuid:=auth.uid(); v_email text; v_conf timestamptz; v_biz public.businesses; v_m public.business_members;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'não autenticado'; END IF;
  SELECT email,email_confirmed_at INTO v_email,v_conf FROM auth.users WHERE id=v_uid;
  IF v_conf IS NULL THEN RAISE EXCEPTION 'confirme seu e-mail'; END IF;
  SELECT * INTO v_biz FROM public.businesses WHERE upper(access_code)=upper(trim(_code));
  IF NOT FOUND THEN RAISE EXCEPTION 'código inválido'; END IF;
  SELECT * INTO v_m FROM public.business_members WHERE business_id=v_biz.id
    AND lower(email)=lower(v_email) AND user_id IS NULL AND status='convidado' FOR UPDATE;
  IF NOT FOUND THEN RETURN 'sem_convite'; END IF;
  UPDATE public.business_members SET user_id=v_uid,
    status=CASE WHEN v_biz.require_staff_approval THEN 'aguardando_aprovacao' ELSE 'ativo' END,
    updated_at=now() WHERE id=v_m.id;
  RETURN 'vinculado';
END $$;
REVOKE ALL ON FUNCTION public.claim_staff_invite(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_staff_invite(text) TO authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user_profile() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.generate_business_code() FROM PUBLIC, anon, authenticated;

-- M3
DROP POLICY "Owners and managers can insert members" ON public.business_members;
DROP POLICY "Owners and managers can update members" ON public.business_members;
DROP POLICY "Owners and managers can delete members" ON public.business_members;

-- M4 (exemplo appointments)
DROP POLICY "Users manage own appointments" ON public.appointments;
CREATE POLICY appt_select ON public.appointments FOR SELECT TO authenticated
  USING (public.has_business_permission(auth.uid(),business_id,'view_agenda'));
CREATE POLICY appt_write ON public.appointments FOR ALL TO authenticated
  USING (public.has_business_permission(auth.uid(),business_id,'edit_agenda'))
  WITH CHECK (public.has_business_permission(auth.uid(),business_id,'edit_agenda'));
```
O SQL completo de cada migração será apresentado na implementação, migração por migração, antes de aplicar.

## Recuperação
- Cada migração é transacional: erro → nada aplicado.
- Reversão por migração inversa: M4 recria políticas antigas; M3 recria política INSERT só com `manage_staff` (nunca a vulnerável); M2 `DROP FUNCTION`; M1 colunas ficam (aditivas, marcadas DEPRECATED).
- Antes de M3/M4, snapshot via SELECT de `pg_policies` salvo no relatório.

## Testes e critérios de aceite
- Owner: cadastro/login/criação da empresa atômica; vê e edita tudo; cargos personalizados intactos.
- Funcionário ativo: acesso conforme cargo; sem `manage_clients` não lê clientes; altera só o próprio bloqueio individual.
- Pendente/solicitado: 0 linhas operacionais.
- E-mail diferente do convite: "convite não encontrado", nenhum vínculo.
- E-mail não confirmado: claim recusado.
- Duas contas simultâneas: só 1 vínculo; a outra recebe erro.
- Removido: claim e solicitação recusados.
- Outra empresa: SELECT 0 linhas; INSERT/UPDATE/DELETE negados; RPCs com ids alheios recusadas.
- Falha transacional: forçar erro no meio de review/create → nenhuma linha parcial.
- `bunx vitest run` e fluxo no navegador.
Aceite: todos os testes passam, 0 duplicidades, linter sem alertas novos.

## Créditos
| Item | Créditos |
|---|---|
| M1 colunas + saneamento | 4–6 |
| M2 RPCs (6) + grants | 8–12 |
| F1 frontend convite/cadastro | 8–12 |
| M3 fechar brecha | 1–2 |
| M4 RLS operacional + time_blocks/clients/profiles | 6–9 |
| F2 business_id nas telas | 6–9 |
| M5 NOT NULL | 1–2 |
| Testes | 6–9 |
| Total | ~40–61 |
