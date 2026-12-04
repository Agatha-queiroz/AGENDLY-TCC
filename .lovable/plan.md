# Plano mínimo para demonstração — vínculo de funcionários (T04/T07/T14/T05/T06)

## 1. Estado confirmado nesta sessão (leituras)
- `business_members` INSERT aceita `user_id = auth.uid() AND member_role = 'staff'` sem código (e com `status` livre, inclusive `ativo`).
- UPDATE exige `manage_staff`, mas não impede que um gerente defina `member_role = 'owner'`.
- Sem duplicidade `(business_id, user_id)` hoje (0); estados reais: `owner/ativo`, `staff/ativo`, `staff/pendente`.
- `auth.tsx`: vínculo do funcionário só ocorre se `signUp` devolver sessão; o código já fica salvo em `user_metadata.access_code`. Login de staff só bloqueia `inativo`.
- `funcionarios.tsx:99` chama `ensureOwnerBusiness(user)` para qualquer conta.
- `route.tsx` não verifica perfil/status.
- `d3b3573`: HEAD, anon sem escrita, EXECUTE de `validate_business_access_code` preservado.

## 2. Migration única (aditiva)
```sql
-- a) índice de unicidade (0 duplicatas hoje)
CREATE UNIQUE INDEX business_members_business_user_uniq
  ON public.business_members (business_id, user_id) WHERE user_id IS NOT NULL;

-- b) RPC de ingresso: usa auth.uid(), nunca aceita cargo nem status do cliente
CREATE FUNCTION public.join_business_with_code(_code text)
RETURNS TABLE(business_id uuid, business_name text, status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _uid uuid := auth.uid(); _b record; _st text;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  SELECT id, name, require_staff_approval INTO _b FROM businesses
   WHERE upper(trim(access_code)) = upper(trim(_code));
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_code'; END IF;
  _st := CASE WHEN _b.require_staff_approval THEN 'pendente' ELSE 'ativo' END;
  INSERT INTO business_members (business_id, user_id, member_role, custom_role_id, email, full_name, status)
  SELECT _b.id, _uid, 'staff', NULL, p.email, p.full_name, _st FROM profiles p WHERE p.id = _uid
  ON CONFLICT (business_id, user_id) WHERE user_id IS NOT NULL DO NOTHING;
  RETURN QUERY SELECT bm.business_id, _b.name, bm.status FROM business_members bm
   WHERE bm.business_id = _b.id AND bm.user_id = _uid;  -- devolve estado real (inclui inativo existente)
END $$;
REVOKE EXECUTE ON FUNCTION public.join_business_with_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_business_with_code(text) TO authenticated;

-- c) INSERT: remove o ramo de auto-inclusão de staff
DROP POLICY "Owners and managers can insert members" ON public.business_members;
CREATE POLICY "Owners and managers can insert members" ON public.business_members
  FOR INSERT TO authenticated WITH CHECK (
    (has_business_permission(auth.uid(), business_id, 'manage_staff') AND member_role <> 'owner')
    OR (user_id = auth.uid() AND member_role = 'owner'
        AND EXISTS (SELECT 1 FROM businesses b WHERE b.id = business_id AND b.user_id = auth.uid())));

-- d) UPDATE: ninguém além do dono real promove a owner
DROP POLICY "Owners and managers can update members" ON public.business_members;
CREATE POLICY "Owners and managers can update members" ON public.business_members
  FOR UPDATE TO authenticated
  USING (has_business_permission(auth.uid(), business_id, 'manage_staff'))
  WITH CHECK (has_business_permission(auth.uid(), business_id, 'manage_staff')
    AND (member_role <> 'owner'
         OR EXISTS (SELECT 1 FROM businesses b WHERE b.id = business_id AND b.user_id = auth.uid())));
```
Antes: gravar snapshot das duas policies (`pg_policies`) em `.lovable/snapshots/`. Rollback = recriar as policies do snapshot, `DROP FUNCTION`, `DROP INDEX`.

## 3. Frontend (edições localizadas)
- `src/routes/auth.tsx`
  - Cadastro staff com sessão: trocar o `insert` direto por `rpc('join_business_with_code')`; mensagem diferente para `ativo` / `pendente`.
  - Login staff: trocar o `select` de membership por `rpc('join_business_with_code', código)` — conclui o vínculo de quem confirmou e-mail depois (T14) e devolve status; `inativo` → sair com mensagem.
- `src/routes/_authenticated/funcionarios.tsx:99`: só chamar `ensureOwnerBusiness` se `profiles.account_type = 'owner'`; senão, mensagem "acesso restrito ao proprietário" (T05).
- `src/routes/_authenticated/route.tsx` `beforeLoad`: ler `profiles.account_type`; se `staff` e nenhum vínculo `ativo` → redirecionar para tela simples "Aguardando aprovação / sem acesso" (rota `/aguardando`, pública mas exigindo sessão) (T06).
- Cadastro de dono (`auth.tsx` 136) continua válido pela nova policy (dono real).

## 4. Desabilitar temporariamente para a demo
- Perfil "Cliente" no cadastro: ocultar a opção (não há área de cliente; evita contas que caem no painel).
- Aprovação de pendentes: se a tela de Funcionários já muda status (UPDATE por manage_staff), mantém; senão o dono demonstra com `require_staff_approval = false`.

## 5. Sequência
1. Snapshot das policies → 2. migration → 3. auth.tsx → 4. funcionarios.tsx + route.tsx + tela aguardando → 5. testes → 6. commit.
Fazer migration e frontend no mesmo Build: entre os passos, o cadastro direto de staff falha (preview e publicado usam o mesmo banco), por isso não deixar intervalo.

## 6. Riscos de regressão
- Convite manual em `funcionarios.tsx` (insert com `manage_staff`) continua permitido, exceto como owner.
- Funcionários já vinculados não são afetados (índice sem duplicatas).
- `has_business_permission` aceita UID arbitrário (pendência conhecida, fora do bloco).
- Staff ativo verá telas vazias (RLS por dono) — T02, fora do bloco.

## 7. Testes
1. Conta autenticada sem código: `insert` em `business_members` como staff → negado (RLS).
2. Insert/update com `member_role = 'owner'` por staff ou gerente → negado.
3. Cadastro staff sem sessão → confirmar e-mail → login com código → vínculo criado uma vez; repetir login não duplica.
4. Pendente faz login → vai para "Aguardando aprovação", não vê o painel.
5. Staff abrindo `/funcionarios` → nenhuma empresa nova (`count(businesses)` igual).
6. Owner entra, vê empresa, código e equipe.
7. Pós-checagem `d3b3573`: anon sem escrita; EXECUTE do validate = true.
Testes 1–2 via SQL com `set local role authenticated` + `request.jwt.claims`; 3–6 no navegador com contas de teste reais (preciso que você crie/confirme uma conta de funcionário ou autorize usar confirmação de e-mail real).

## 8. Estimativa (< 10 créditos)
- Plan adicional: 0.
- Build (migration + 3 arquivos + tela): 4–6.
- Testes e correções: 2–3.
- Versão reduzida (se faltar saldo): só migration (itens a–d) + troca do insert em `auth.tsx` + guard de `ensureOwnerBusiness` ≈ 3–4; T06 fica por último.

## 9. Declaração
Nada foi alterado no banco, código ou Git nesta etapa.
