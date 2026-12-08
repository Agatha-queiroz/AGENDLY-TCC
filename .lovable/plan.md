# AGENDLy — Revisão final do E3 (somente leitura, 08/12/2026)

Verificado no banco: `guard_business_member_change()` não recebe argumentos, é SECURITY DEFINER, tem `search_path=""` e pode ser executada por {postgres, service_role}. `join_business_with_code(_code text)` é SECURITY DEFINER, tem `search_path=""` e pode ser executada por {postgres, authenticated, service_role}. Os convites e o duplicado são os mesmos da leitura anterior.

## 1. Versão atual completa do guard
```sql
CREATE OR REPLACE FUNCTION public.guard_business_member_change()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _ref uuid; _is_real_owner boolean; _priv boolean := false;
BEGIN
  IF _uid IS NULL THEN RETURN NEW; END IF;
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
END $function$
```

## 2. Versão proposta completa do guard (revisada: sem RETURN antecipado)
A versão anterior do plano tinha um `RETURN NEW` antecipado. Ela foi trocada: a exceção agora só deixa de lançar `user_id_immutable`, e todas as verificações seguintes continuam rodando.
```sql
CREATE OR REPLACE FUNCTION public.guard_business_member_change()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _ref uuid; _is_real_owner boolean; _priv boolean := false; _mail text;
BEGIN
  IF _uid IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.business_id IS DISTINCT FROM OLD.business_id THEN RAISE EXCEPTION 'business_id_immutable'; END IF;
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      SELECT pg_catalog.lower(pg_catalog.btrim(u.email)) INTO _mail
        FROM auth.users u WHERE u.id = _uid AND u.email_confirmed_at IS NOT NULL;
      IF NOT (OLD.user_id IS NULL
              AND NEW.user_id = _uid
              AND OLD.member_role <> 'owner'
              AND _mail IS NOT NULL
              AND _mail = pg_catalog.lower(pg_catalog.btrim(OLD.email))
              AND NEW.member_role = OLD.member_role
              AND NEW.status = OLD.status
              AND NEW.custom_role_id IS NOT DISTINCT FROM OLD.custom_role_id
              AND NEW.email = OLD.email
              AND NEW.full_name = OLD.full_name
              AND NEW.phone = OLD.phone
              AND NEW.avatar_url = OLD.avatar_url) THEN
        RAISE EXCEPTION 'user_id_immutable';
      END IF;
    END IF;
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
END $function$;
```

## 2b. Versão proposta completa da RPC (com trava contra corrida)
```sql
CREATE OR REPLACE FUNCTION public.join_business_with_code(_code text)
 RETURNS TABLE(business_id uuid, business_name text, member_status text)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _b record; _email text; _name text; _mail text; _inv uuid;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000'; END IF;
  SELECT b.id, b.name, b.require_staff_approval INTO _b FROM public.businesses b
   WHERE pg_catalog.upper(pg_catalog.btrim(b.access_code)) = pg_catalog.upper(pg_catalog.btrim(_code))
   LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_code' USING ERRCODE = 'P0002'; END IF;
  SELECT p.email, p.full_name INTO _email, _name FROM public.profiles p WHERE p.id = _uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile_missing' USING ERRCODE = 'P0002'; END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(_b.id::text || ':' || _uid::text, 0));

  IF NOT EXISTS (SELECT 1 FROM public.business_members bm WHERE bm.business_id = _b.id AND bm.user_id = _uid) THEN
    SELECT pg_catalog.lower(pg_catalog.btrim(u.email)) INTO _mail
      FROM auth.users u WHERE u.id = _uid AND u.email_confirmed_at IS NOT NULL;
    IF _mail IS NOT NULL THEN
      SELECT bm.id INTO _inv FROM public.business_members bm
       WHERE bm.business_id = _b.id AND bm.user_id IS NULL AND bm.member_role <> 'owner'
         AND pg_catalog.lower(pg_catalog.btrim(bm.email)) = _mail
       ORDER BY CASE bm.status WHEN 'inativo' THEN 0 WHEN 'pendente' THEN 1 ELSE 2 END, bm.created_at, bm.id
       LIMIT 1
       FOR UPDATE;
    END IF;
    IF _inv IS NOT NULL THEN
      UPDATE public.business_members SET user_id = _uid WHERE id = _inv AND user_id IS NULL;
    ELSE
      INSERT INTO public.business_members (business_id, user_id, member_role, custom_role_id, email, full_name, status)
      VALUES (_b.id, _uid, 'staff', NULL, _email, _name,
              CASE WHEN _b.require_staff_approval THEN 'pendente' ELSE 'ativo' END)
      ON CONFLICT (business_id, user_id) WHERE user_id IS NOT NULL DO NOTHING;
    END IF;
  END IF;

  RETURN QUERY SELECT bm.business_id, _b.name::text, bm.status
    FROM public.business_members bm WHERE bm.business_id = _b.id AND bm.user_id = _uid;
END $function$;
```
- O `UPDATE` não mexe em `updated_at`, então todas as colunas exceto `user_id` ficam exatamente como estavam.
- A migration termina com uma verificação de ACL. Ela falha se `anon` ou PUBLIC ganharem EXECUTE, ou se `authenticated` perder EXECUTE na RPC.

## 3. Comparação das regras do guard
| Regra | Situação |
|---|---|
| Sem sessão (`auth.uid()` nulo) passa | Preservada |
| `business_id_immutable` | Preservada |
| `user_id_immutable` | Alterada: deixa de lançar só no caso estreito da reivindicação; nos demais casos, idêntica |
| Owner real reconhecido por `businesses.user_id` | Preservada |
| `role_not_in_business` | Preservada (agora também roda na reivindicação) |
| `owner_member_protected` / `owner_demotion_forbidden` | Preservadas |
| `owner_role_forbidden` | Preservada |
| `privileged_role_forbidden` | Preservada |
| Regras ignoradas | Nenhuma |

## 4. RETURN antecipado
A versão anterior do plano o tinha; na prática ele pularia `role_not_in_business`. Na versão revisada ele não existe, e todas as regras de cargo rodam. Na reivindicação, `custom_role_id` não muda, então `privileged_role_forbidden` não dispara por cargo já definido pelo dono. É o mesmo comportamento de qualquer UPDATE que não troca o cargo.

## 5. Campos preservados
É a mesma linha (`id` igual). O guard exige `business_id`, `member_role`, `custom_role_id`, `status`, `email`, `full_name`, `phone` e `avatar_url` iguais. A RPC altera só `user_id`, e `staff_members.member_id` continua apontando para o mesmo `id`.

## 6. Concorrência
- **Mesma conta, duas chamadas simultâneas:** a trava por (empresa, conta) faz a segunda esperar. Depois o `NOT EXISTS` da segunda enxerga o vínculo já gravado (no modo padrão do Postgres, READ COMMITTED, cada comando lê uma foto nova) e ela só devolve o status. Resultado: 1 vínculo, sem erro.
- **Contas diferentes, mesmo convite:** só a conta com o e-mail confirmado do convite pode reivindicá-lo. Se outra tentar por UPDATE direto, o guard recusa. O `FOR UPDATE` e a condição `AND user_id IS NULL` impedem reivindicar o mesmo convite duas vezes.
- **Sem convite, duas chamadas simultâneas:** a trava serializa as duas, e `ON CONFLICT` com o índice único é a segunda barreira. Resultado: 1 vínculo.

## 7. Convite duplicado
A ordenação coloca `inativo` antes de `pendente` (empate pelo mais antigo, depois pelo id). Só a linha escolhida recebe `user_id`; a outra fica intocada e sem conta. No caso real (`marialuizasilma9@`, empresa 2b7df131), essa conta já é dona da empresa, então a RPC não reivindica nada: o `NOT EXISTS` encontra o vínculo de owner.

## 8. Assinaturas, SECURITY DEFINER, search_path e ACLs
`CREATE OR REPLACE` com as mesmas assinaturas e tipos de retorno mantém as ACLs. As duas funções continuam SECURITY DEFINER com `search_path ''`, e a verificação no fim da migration confirma isso.

## 9. Testes SQL
Os testes rodam como `authenticated`, com `set_config('request.jwt.claims', '{"sub":"<uid>","role":"authenticated"}', true)`, dentro de `BEGIN ... ROLLBACK`. Eles provam a lógica, não a persistência.
- **P1:** a agatha (6b693965) chama a RPC com AGD-UFYKF4. Esperado: o mesmo `id` b3529e8d recebe `user_id`; status `ativo`, cargo e `staff_members.member_id` iguais.
- **P2:** chamar P1 de novo. Esperado: continua 1 linha, sem erro.
- **P3:** conta sem convite. Esperado: INSERT staff com status conforme a aprovação exigida pela empresa.
- **N1:** UPDATE direto `user_id = <uid de outra conta>`. Esperado: `user_id_immutable`.
- **N2:** reivindicar mudando o status junto. Esperado: `user_id_immutable`.
- **N3:** reivindicar mudando o cargo junto. Esperado: `user_id_immutable`.
- **N4:** trocar um `user_id` já preenchido. Esperado: `user_id_immutable`.
- **N5:** e-mail da sessão diferente do convite. Esperado: `user_id_immutable`.
- **N6:** convite owner com `user_id` nulo (criado na transação de teste). Esperado: `user_id_immutable`.
- **N7:** alterar `business_id` na reivindicação. Esperado: `business_id_immutable`.
- **D1:** duplicado sintético (inativo + pendente, mesmo e-mail) criado na transação de teste. Esperado: o inativo é escolhido e o pendente fica com `user_id` nulo.
- **C1 a C3 (concorrência):** precisam de duas sessões abertas ao mesmo tempo. A ferramenta de leitura não abre duas, então ficam NÃO COMPROVADOS. Só daria para executá-los com duas conexões, e se o ambiente não permitir assumir `authenticated` (já aconteceu antes), P1 a D1 também ficam NÃO COMPROVADOS.
- **Regressão:** Vitest e build.

## 10. Escopo
Uma migration nova (0007). Sem alterar RLS, `resolveAccess`, `custom_roles_guard`, migrations antigas ou frontend.

## 11. Rollback
1. Restaurar o guard executando o bloco da seção 1 deste plano (idêntico à 0003); salvar também em snapshot antes do Build.
2. Restaurar a RPC executando o bloco de `.lovable/snapshots/2026-12-08-pre-0005-0007.sql`.
3. Linhas reivindicadas: antes da 0007, gravar no snapshot os 4 ids com `user_id` nulo (c3a06dde, 5eb0d81a, 144fbde7, b3529e8d). Para reverter, `UPDATE business_members SET user_id = NULL WHERE id IN (esses ids) AND user_id IS NOT NULL`. Vínculos criados por INSERT depois da 0007 não são afetados.

## Classificação
| Item | Classificação |
|---|---|
| 1 Corpo atual | APROVADO |
| 2 Versão proposta | APROVADO (revisada) |
| 3 Comparação | APROVADO |
| 4 RETURN antecipado | REPROVADO na versão anterior; APROVADO na revisada |
| 5 Campos preservados | APROVADO (estático) |
| 6 Concorrência | APROVADO (estático); NÃO COMPROVADO por execução |
| 7 Duplicado | APROVADO (estático); NÃO COMPROVADO por execução |
| 8 Assinaturas, SECURITY DEFINER, search_path e ACLs | APROVADO (estático; verificação na migration) |
| 9 Testes | NÃO COMPROVADO (não executados) |
| 10 Escopo | APROVADO |
| 11 Rollback | APROVADO |

## Estimativa
Implementação 1–2 créditos e testes 1–2, total 2–4. Acumulado previsto: ~5–7 de 15.
