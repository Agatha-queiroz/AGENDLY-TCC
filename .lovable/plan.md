# Revisão final pré-Build — vínculo de funcionários (T04/T07/T14/T05/T06)

Consultas read-only feitas agora: policies, índices e dados de `business_members`, `profiles`, `custom_roles`.

## 1. Achados
| # | Achado | Classe |
|---|---|---|
| B1 | **2 contas em `auth.users` sem linha em `profiles`**. A RPC v1 fazia `INSERT … SELECT FROM profiles` → para essas contas inseria 0 linhas e retornava vazio (falha silenciosa). | Bloqueador |
| B2 | UPDATE atual (`has_business_permission(...,'manage_staff')` em USING e CHECK) permite ao gerente trocar `user_id` (sequestrar vínculo para outra conta), `member_role` (inclusive para `owner`) e `custom_role_id` para "Gerente". | Bloqueador |
| B3 | DELETE por `manage_staff` permite ao gerente remover o vínculo do owner. | Bloqueador (baixo custo) |
| N1 | Sem limite de tentativas de código: a RPC pode ser chamada em loop por conta autenticada. Proteção existente: só exige sessão; códigos `AGD-` + 6 de 32 símbolos (~10⁹). Para a demo: aceitável, registrar como pendência. | Não bloqueador |
| N2 | Gerente com `manage_staff` pode editar `custom_roles` e ligar `manage_settings` no próprio cargo (policy de custom_roles). Fora deste bloco. | Não bloqueador |
| N3 | Nenhum staff está em mais de uma empresa hoje; a RPC permite vínculo em várias (cada uma com seu status). | Não bloqueador |

Confirmado: nomes exatos das policies = `Owners and managers can insert members`, `Owners and managers can update members`, `Owners and managers can delete members`, `Members can view own membership or business team`. Índices existentes: `business_members_pkey (id)`, `business_members_business_idx`, `business_members_user_idx` (não únicos) — nenhum conflita com o índice parcial. 0 duplicatas `(business_id,user_id)`.

## 2. Snapshot (antes da migration)
Salvar em `.lovable/snapshots/2026-12-04-business-members-policies.sql` a saída de
`SELECT policyname, cmd, roles, permissive, qual, with_check FROM pg_policies WHERE tablename='business_members';`
já convertida em `CREATE POLICY` textual. Expressões originais (lidas agora):
- INSERT CHECK: `has_business_permission(auth.uid(), business_id, 'manage_staff') OR (user_id = auth.uid() AND member_role = 'staff') OR (user_id = auth.uid() AND member_role = 'owner' AND is_business_owner(auth.uid(), business_id))`
- UPDATE USING/CHECK: `has_business_permission(auth.uid(), business_id, 'manage_staff')`
- DELETE USING: `has_business_permission(auth.uid(), business_id, 'manage_staff')`
Todas `TO authenticated`, PERMISSIVE. Rollback: `DROP` das novas + recriar estas três literalmente; `DROP TRIGGER`, `DROP FUNCTION` x2, `DROP INDEX`. Restaura exatamente (sem mudança de dados).

## 3. SQL revisado completo (v2 — ajuste do trigger e search_path)

### Correções em relação à v1
- **Empresa de referência:** INSERT verifica dono por `NEW.business_id`; UPDATE verifica por `OLD.business_id`. Como `business_id` e `user_id` passam a ser imutáveis em UPDATE **para todos** (inclusive o dono), não há como mover ou sequestrar vínculo.
- **Vínculo do owner:** linha com `OLD.member_role = 'owner'` só pode ser editada pelo dono real da empresa original e nunca pode deixar de ser `owner` (evita rebaixamento); ninguém além do dono real cria/promove a `owner`.
- **search_path:** em vez de `public, pg_temp`, uso `SET search_path = ''` e todos os objetos qualificados (`public.businesses`, `pg_catalog.upper` etc.). Com search_path vazio só `pg_catalog` é resolvido implicitamente e `pg_temp` nunca é procurado para funções/operadores; tabelas sem schema não resolveriam, por isso tudo vai qualificado. Isso elimina desvio por objetos temporários ou schemas não confiáveis. (`public, pg_temp` também seria seguro desde que `pg_temp` fique por último, mas `''` é mais estrito.)

```sql
CREATE UNIQUE INDEX business_members_business_user_uniq
  ON public.business_members (business_id, user_id) WHERE user_id IS NOT NULL;

CREATE FUNCTION public.join_business_with_code(_code text)
RETURNS TABLE(business_id uuid, business_name text, member_status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _uid uuid := auth.uid(); _b record; _email text; _name text;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000'; END IF;
  SELECT b.id, b.name, b.require_staff_approval INTO _b FROM public.businesses b
   WHERE pg_catalog.upper(pg_catalog.btrim(b.access_code)) = pg_catalog.upper(pg_catalog.btrim(_code))
   LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_code' USING ERRCODE = 'P0002'; END IF;
  SELECT p.email, p.full_name INTO _email, _name FROM public.profiles p WHERE p.id = _uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile_missing' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.business_members (business_id, user_id, member_role, custom_role_id, email, full_name, status)
  VALUES (_b.id, _uid, 'staff', NULL, _email, _name,
          CASE WHEN _b.require_staff_approval THEN 'pendente' ELSE 'ativo' END)
  ON CONFLICT (business_id, user_id) WHERE user_id IS NOT NULL DO NOTHING;
  RETURN QUERY SELECT bm.business_id, _b.name, bm.status
    FROM public.business_members bm WHERE bm.business_id = _b.id AND bm.user_id = _uid;
END $$;
REVOKE EXECUTE ON FUNCTION public.join_business_with_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_business_with_code(text) TO authenticated;

CREATE FUNCTION public.guard_business_member_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _uid uuid := auth.uid(); _ref uuid; _is_real_owner boolean; _priv boolean := false;
BEGIN
  IF _uid IS NULL THEN RETURN NEW; END IF;  -- migrations/serviço

  IF TG_OP = 'UPDATE' THEN
    IF NEW.business_id IS DISTINCT FROM OLD.business_id THEN RAISE EXCEPTION 'business_id_immutable'; END IF;
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN RAISE EXCEPTION 'user_id_immutable'; END IF;
    _ref := OLD.business_id;
  ELSE
    _ref := NEW.business_id;
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = _ref AND b.user_id = _uid)
    INTO _is_real_owner;

  IF NEW.custom_role_id IS NOT NULL THEN
    SELECT COALESCE((cr.permissions->>'manage_staff')::boolean, false)
        OR COALESCE((cr.permissions->>'manage_settings')::boolean, false)
      INTO _priv FROM public.custom_roles cr
     WHERE cr.id = NEW.custom_role_id AND cr.business_id = _ref;
    IF NOT FOUND THEN RAISE EXCEPTION 'role_not_in_business'; END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.member_role = 'owner' THEN
    IF NOT _is_real_owner THEN RAISE EXCEPTION 'owner_member_protected'; END IF;
    IF NEW.member_role <> 'owner' THEN RAISE EXCEPTION 'owner_demotion_forbidden'; END IF;
  END IF;

  IF _is_real_owner THEN RETURN NEW; END IF;

  IF NEW.member_role = 'owner' THEN RAISE EXCEPTION 'owner_role_forbidden'; END IF;
  IF _priv AND (TG_OP = 'INSERT' OR NEW.custom_role_id IS DISTINCT FROM OLD.custom_role_id) THEN
    RAISE EXCEPTION 'privileged_role_forbidden';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.guard_business_member_change() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER business_members_guard BEFORE INSERT OR UPDATE ON public.business_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_business_member_change();

DROP POLICY "Owners and managers can insert members" ON public.business_members;
CREATE POLICY "Owners and managers can insert members" ON public.business_members
  FOR INSERT TO authenticated WITH CHECK (
    public.has_business_permission(auth.uid(), business_id, 'manage_staff')
    OR (user_id = auth.uid() AND member_role = 'owner'
        AND EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = business_id AND b.user_id = auth.uid())));

DROP POLICY "Owners and managers can delete members" ON public.business_members;
CREATE POLICY "Owners and managers can delete members" ON public.business_members
  FOR DELETE TO authenticated USING (
    public.has_business_permission(auth.uid(), business_id, 'manage_staff') AND member_role <> 'owner');
```
`auth.uid()` fica qualificado (`auth.`) e não depende do search_path. Trigger não precisa de EXECUTE para o chamador (triggers não checam EXECUTE do usuário).

### Confirmações (por leitura do SQL; serão testadas no Build)
- **Gerente cadastra staff com cargo não privilegiado** (Recepcionista/Profissional/sem cargo): policy INSERT passa por `manage_staff`; trigger: não é dono, `member_role='staff'`, `_priv=false` → permitido.
- **Dono real cadastra funcionários** (qualquer cargo, inclusive Gerente): `_is_real_owner` por `NEW.business_id` → permitido. Cadastro do dono (`auth.tsx:136`, `ensureOwnerBusiness`) cria a linha `owner` → permitido.
- **Gerente bloqueado:** trocar `user_id`/`business_id` → `*_immutable`; promover a owner → `owner_role_forbidden`; editar linha do owner → `owner_member_protected`; atribuir Gerente → `privileged_role_forbidden`; cargo de outra empresa → `role_not_in_business`; apagar owner → policy DELETE (0 linhas).
- **Gerente que é dono de outra empresa** não ganha nada: a checagem usa `OLD.business_id` e a mudança de empresa é negada antes.
- **RPC** dispara o trigger como staff: `member_role='staff'`, cargo NULL → passa; nunca altera vínculo existente.
- Limitação conhecida: o dono real também não pode trocar `user_id`/`business_id` de um vínculo (deve excluir e convidar de novo) — dentro do escopo pedido.

### Impacto no rollback
Inalterado em estrutura: `DROP TRIGGER business_members_guard ON public.business_members; DROP FUNCTION public.guard_business_member_change(); DROP FUNCTION public.join_business_with_code(text); DROP INDEX public.business_members_business_user_uniq;` + recriar as policies INSERT e DELETE originais do snapshot (seção 2). A UPDATE policy não muda. Nenhum dado é alterado, então o rollback é exato.

## 4. Frontend — arquivos exatos
- `src/routes/auth.tsx`: cadastro staff com sessão e login staff passam a chamar `rpc('join_business_with_code')`; mensagens por `member_status` (`ativo` → painel, `pendente` → /aguardando, `inativo` → signOut + aviso) e por erro (`invalid_code`, `profile_missing` → "Perfil incompleto, contate o suporte da empresa").
- `src/routes/_authenticated/route.tsx` (`beforeLoad`): lê `profiles.account_type` e vínculos próprios. Regras:
  - owner → painel;
  - staff com algum vínculo `ativo` → painel;
  - staff só `pendente`, só `inativo` ou sem vínculo → `/aguardando` (texto por caso);
  - customer → `/aguardando` com aviso "área do cliente indisponível";
  - sem profile → `/aguardando` com aviso.
- `src/routes/aguardando.tsx` (nova, fora do layout para evitar loop): `beforeLoad` com `getUser()`; sem sessão → `/auth`. Botão Sair.
- `src/routes/_authenticated/funcionarios.tsx`: `ensureOwnerBusiness` só quando `account_type = 'owner'` (o guard do layout já barra os demais; dupla proteção).
- Opcional demo: ocultar opção "Cliente" no cadastro (`auth.tsx`).

## 5. d3b3573
A migration não contém GRANT/REVOKE em tabelas nem toca `validate_business_access_code`. Pós-checagem: anon com 0 privilégios de escrita; `has_function_privilege('anon','public.validate_business_access_code(text)','EXECUTE') = true`.

## 6. Testes
Sem contas reais (SQL em transação com `ROLLBACK`, `SET LOCAL role authenticated` + `request.jwt.claims` com UIDs existentes):
1. Staff existente tenta `INSERT` em outra empresa → negado por RLS.
2. Gerente (se houver; senão simulação com owner-staff) faz UPDATE `member_role='owner'`, troca `user_id`, atribui "Gerente" → exceções do trigger.
3. DELETE do owner por gerente → 0 linhas.
4. RPC com código inválido / UID sem profile → `invalid_code` / `profile_missing`; chamada repetida não duplica e não reativa `inativo`.
5. Owner real insere membro e atribui cargo → permitido.
6. Contagem de `businesses` antes/depois de abrir `/funcionarios` como staff.
Exigem contas de teste (navegador): cadastro staff com confirmação de e-mail → login com código; staff pendente bloqueado; staff ativo entra; owner segue acessando. Preciso de uma conta de funcionário confirmada (ou que você confirme o e-mail).

## 7. Estimativa (< 10 créditos, não garantida)
- Build (snapshot + migration + 4 arquivos): 4–6 (o ajuste do trigger não muda a estimativa; +0–1 só se um teste SQL do trigger exigir correção).
- Testes SQL + navegador + correções: 2–3.
- Versão reduzida (~4): migration completa + troca no `auth.tsx` + guard em `funcionarios.tsx`; deixar `/aguardando` só como redirecionamento simples.
Pendências registradas: limite de tentativas (N1), permissões de `custom_roles` (N2).

Nada foi alterado no banco, código ou Git.
