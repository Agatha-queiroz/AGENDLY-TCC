# AGENDLy — Desbloqueio seguro do E3 (convites pendentes)

## Estado confirmado (leitura de 08/12/2026)
Convites sem conta (`user_id` nulo), todos `member_role = staff`, com cargo e com 1 `staff_members.member_id` cada:
| Empresa | E-mail | Status | Criado |
|---|---|---|---|
| 2b7df131 | marialuizasima9@ | pendente | 12:09 |
| 2b7df131 | marialuizasilma9@ | pendente | 12:11 |
| 2b7df131 | marialuizasilma9@ | inativo | 12:13 |
| 7f421524 | agatha.queiroz111@ | ativo | 14:11 |
- O duplicado é o par `marialuizasilma9@` na empresa 2b7df131 (pendente + inativo). Essa conta já é dona dessa empresa, então o vínculo existente faz a função sair sem reivindicar nada.

## Existe alternativa sem mexer no guard?
Não, nenhuma segura:
- Inserir uma linha nova e apagar o convite: perde `staff_members.member_id`, apaga um convite (proibido) e o guard barra cargo privilegiado.
- Flag de sessão (`set_config`) lida pelo guard: também altera o guard e confia num sinal, não nos dados. É mais fraca que verificar e-mail e conta dentro do próprio guard.
A proposta é uma exceção estreita no guard, verificada com dados do banco.

## Proposta (uma migration nova, 0007)
1. Guard (`CREATE OR REPLACE`, mesmo nome, `SECURITY DEFINER`, `search_path ''`, ACL preservada): no UPDATE, antes de `user_id_immutable`, aceita só se TODAS as condições valerem:
   - `OLD.user_id IS NULL` e `NEW.user_id = auth.uid()`;
   - `OLD.member_role <> 'owner'`;
   - e-mail de `auth.users` da sessão confirmado e igual (sem maiúsculas/espaços) a `OLD.email`;
   - todas as demais colunas iguais (`business_id`, `member_role`, `custom_role_id`, `status`, `email`, `full_name`, `phone`, `avatar_url`); só `updated_at` pode mudar.
   Fora disso, comportamento atual idêntico.
2. `join_business_with_code`: depois de validar código e perfil:
   - se já existe vínculo da conta nessa empresa → só retorna o status (nada muda);
   - senão busca convites com a mesma empresa, `user_id IS NULL`, mesmo e-mail confirmado da sessão e não-owner, com `FOR UPDATE`;
   - vários → escolhe o mais restritivo (inativo > pendente > ativo; empate: o mais antigo), preenche só `user_id`, e os outros ficam intocados sem conta, portanto sem acesso;
   - nenhum → INSERT atual.
   - `member_role`, `status`, cargo e `staff_members.member_id` ficam preservados (é a mesma linha). O índice único impede segundo vínculo da conta.

## SQL exato proposto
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
      -- Única exceção: a própria conta reivindica um convite não-owner com o seu e-mail confirmado.
      SELECT pg_catalog.lower(pg_catalog.btrim(u.email)) INTO _mail
        FROM auth.users u WHERE u.id = _uid AND u.email_confirmed_at IS NOT NULL;
      IF OLD.user_id IS NULL AND NEW.user_id = _uid AND OLD.member_role <> 'owner'
         AND _mail IS NOT NULL AND _mail = pg_catalog.lower(pg_catalog.btrim(OLD.email))
         AND NEW.member_role = OLD.member_role AND NEW.status = OLD.status
         AND NEW.custom_role_id IS NOT DISTINCT FROM OLD.custom_role_id
         AND NEW.email = OLD.email AND NEW.full_name = OLD.full_name
         AND NEW.phone = OLD.phone AND NEW.avatar_url = OLD.avatar_url THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'user_id_immutable';
    END IF;
    _ref := OLD.business_id;
  ELSE
    _ref := NEW.business_id;
  END IF;
  -- restante idêntico à versão atual (owner real, cargo da empresa, owner protegido, cargos privilegiados)
  SELECT EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = _ref AND b.user_id = _uid) INTO _is_real_owner;
  IF NEW.custom_role_id IS NOT NULL THEN
    SELECT COALESCE((cr.permissions->>'manage_staff')::boolean, false)
        OR COALESCE((cr.permissions->>'manage_settings')::boolean, false)
      INTO _priv FROM public.custom_roles cr WHERE cr.id = NEW.custom_role_id AND cr.business_id = _ref;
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

CREATE OR REPLACE FUNCTION public.join_business_with_code(_code text)
 RETURNS TABLE(business_id uuid, business_name text, member_status text)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _b record; _email text; _name text; _mail text; _inv uuid;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000'; END IF;
  SELECT b.id, b.name, b.require_staff_approval INTO _b FROM public.businesses b
   WHERE pg_catalog.upper(pg_catalog.btrim(b.access_code)) = pg_catalog.upper(pg_catalog.btrim(_code)) LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_code' USING ERRCODE = 'P0002'; END IF;
  SELECT p.email, p.full_name INTO _email, _name FROM public.profiles p WHERE p.id = _uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile_missing' USING ERRCODE = 'P0002'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.business_members bm WHERE bm.business_id = _b.id AND bm.user_id = _uid) THEN
    SELECT pg_catalog.lower(pg_catalog.btrim(u.email)) INTO _mail
      FROM auth.users u WHERE u.id = _uid AND u.email_confirmed_at IS NOT NULL;
    IF _mail IS NOT NULL THEN
      SELECT bm.id INTO _inv FROM public.business_members bm
       WHERE bm.business_id = _b.id AND bm.user_id IS NULL AND bm.member_role <> 'owner'
         AND pg_catalog.lower(pg_catalog.btrim(bm.email)) = _mail
       ORDER BY CASE bm.status WHEN 'inativo' THEN 0 WHEN 'pendente' THEN 1 ELSE 2 END, bm.created_at
       LIMIT 1 FOR UPDATE;
    END IF;
    IF _inv IS NOT NULL THEN
      UPDATE public.business_members SET user_id = _uid, updated_at = pg_catalog.now() WHERE id = _inv;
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
`CREATE OR REPLACE` mantém as ACLs atuais: guard só postgres/service_role; RPC só authenticated/service_role. A migration confere isso no final.

## Objetos afetados
Somente `guard_business_member_change()` e `join_business_with_code(text)`. Sem RLS, sem `resolveAccess`, sem `custom_roles_guard`, sem migrations antigas, sem excluir convites, sem frontend.

## Riscos
- Um gerente (manage_staff) poderia, por UPDATE direto, reivindicar um convite com o próprio e-mail na própria empresa. É o mesmo efeito do código e não muda cargo nem status.
- Convite com e-mail digitado errado (ex.: `marialuizasima9@`) nunca é reivindicado; a conta entra como vínculo novo. Fica como está.
- Convite `ativo` reivindicado dá acesso imediato, porque o dono já definiu esse status. Isso preserva a decisão dele.

## Rollback
Reaplicar as duas funções do snapshot (o guard vem da 0003, a RPC está em `.lovable/snapshots/2026-12-08-pre-0005-0007.sql`). Linhas reivindicadas podem voltar a `user_id = NULL` com a lista de IDs que a verificação registrar.

## Testes
Os testes SQL rodam dentro de transação com `ROLLBACK`, simulando a sessão com `set_config('request.jwt.claims', ...)` e `SET LOCAL ROLE authenticated`. Se o ambiente não permitir, ficam NÃO VALIDADOS.
- Positivos: convite da agatha (7f421524) reivindicado com o mesmo id, status `ativo`, cargo e `staff_members.member_id` iguais; segunda chamada não cria linha.
- Negativos: e-mail diferente → `user_id_immutable`; convite owner; `user_id` para outra conta; trocar `user_id` já preenchido; mudar status/cargo junto com a reivindicação; outra empresa; e-mail não confirmado → INSERT normal, convite intocado.
- Duplicado: escolhe o inativo; o pendente fica sem conta; continua 1 vínculo da conta por empresa.
- Regressão: Vitest e build.
- Testes de navegador com conta logada: NÃO VALIDADOS.

## Estimativa
Implementação 1–2 créditos; testes e verificação 1–2. Total 2–4 (acumulado ~5–7 de 15).
