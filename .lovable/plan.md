# AGENDLy — Revisão final do E3 (somente leitura, 08/12/2026)

Verificado no banco: `guard_business_member_change()` não recebe argumentos, é SECURITY DEFINER, tem `search_path=""` e pode ser executada por {postgres, service_role}. `join_business_with_code(_code text)` é SECURITY DEFINER, tem `search_path=""` e pode ser executada por {postgres, authenticated, service_role}. Os convites e o duplicado são os mesmos da leitura anterior.

## Ajustes finais (revisão de 08/12/2026, 16:48)
Colunas reais de `business_members` (information_schema): id, business_id, user_id, member_role, custom_role_id, email, full_name, phone, avatar_url, status, created_at, updated_at. Único trigger da tabela: `business_members_guard`.

### Como todas as colunas ficam protegidas
A comparação coluna a coluna foi trocada por uma comparação da linha inteira: `(to_jsonb(NEW) - 'user_id' - 'updated_at') = (to_jsonb(OLD) - 'user_id' - 'updated_at')`.
- Cobre id, created_at, business_id, member_role, custom_role_id, status, email, full_name, phone e avatar_url, e também qualquer coluna adicionada no futuro. Nenhuma fica de fora.
- `updated_at` pode mudar só porque a RPC o preenche com `now()`, para marcar a reivindicação e ajudar a identificá-la depois.
- Depois da exceção, todas as regras atuais do guard continuam rodando (não há RETURN antecipado).

## 1. Versão atual completa do guard (é o rollback do guard)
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

## 2. Migration 0007 completa (SQL proposto)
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
      IF (OLD.user_id IS NULL
          AND NEW.user_id IS NOT NULL AND NEW.user_id = _uid
          AND OLD.member_role IS NOT NULL AND OLD.member_role <> 'owner'
          AND OLD.email IS NOT NULL AND pg_catalog.btrim(OLD.email) <> ''
          AND _mail IS NOT NULL AND _mail <> ''
          AND _mail = pg_catalog.lower(pg_catalog.btrim(OLD.email))
          AND (pg_catalog.to_jsonb(NEW) - 'user_id' - 'updated_at')
            = (pg_catalog.to_jsonb(OLD) - 'user_id' - 'updated_at')) IS NOT TRUE THEN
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
      UPDATE public.business_members SET user_id = _uid, updated_at = pg_catalog.now()
       WHERE id = _inv AND user_id IS NULL;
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

DO $$
DECLARE
  _g oid := 'public.guard_business_member_change()'::regprocedure;
  _j oid := 'public.join_business_with_code(text)'::regprocedure;
  _bad text := '';
BEGIN
  -- Efetivo (inclui herança de PUBLIC e de papéis-membro)
  IF NOT has_function_privilege('postgres', _g, 'EXECUTE')      THEN _bad := _bad || ' guard:postgres-ausente'; END IF;
  IF NOT has_function_privilege('service_role', _g, 'EXECUTE')  THEN _bad := _bad || ' guard:service_role-ausente'; END IF;
  IF has_function_privilege('anon', _g, 'EXECUTE')              THEN _bad := _bad || ' guard:anon'; END IF;
  IF has_function_privilege('authenticated', _g, 'EXECUTE')     THEN _bad := _bad || ' guard:authenticated'; END IF;
  IF NOT has_function_privilege('postgres', _j, 'EXECUTE')      THEN _bad := _bad || ' rpc:postgres-ausente'; END IF;
  IF NOT has_function_privilege('authenticated', _j, 'EXECUTE') THEN _bad := _bad || ' rpc:authenticated-ausente'; END IF;
  IF NOT has_function_privilege('service_role', _j, 'EXECUTE')  THEN _bad := _bad || ' rpc:service_role-ausente'; END IF;
  IF has_function_privilege('anon', _j, 'EXECUTE')              THEN _bad := _bad || ' rpc:anon'; END IF;
  -- PUBLIC explícito: proacl NULL significa default (PUBLIC tem EXECUTE); grantee 0 = PUBLIC
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid IN (_g, _j) AND p.proacl IS NULL)
     OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
                WHERE p.oid IN (_g, _j) AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    _bad := _bad || ' PUBLIC';
  END IF;
  -- Propriedades de segurança
  IF NOT (SELECT bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""'])
            FROM pg_proc p WHERE p.oid IN (_g, _j)) THEN
    _bad := _bad || ' secdef/search_path';
  END IF;
  IF _bad <> '' THEN RAISE EXCEPTION '0007 abortada, ACL/propriedades divergentes:%', _bad; END IF;
END $$;
```
`has_function_privilege` mede o privilégio efetivo, incluindo o herdado de PUBLIC. A checagem de `proacl` pega o PUBLIC explícito e o padrão (ACL nula). A migration não concede nem revoga nada: se houver divergência, ela falha por inteiro e as duas funções voltam ao que eram.

## 3. Rollback (só das funções, sem tocar em dados)
1. **Antes do Build:** gravar `.lovable/snapshots/2026-12-08-pre-0007.sql` com:
   - o corpo atual do guard (seção 1 acima);
   - a RPC atual (já está em `.lovable/snapshots/2026-12-08-pre-0005-0007.sql`);
   - o horário da implantação.
2. **Rollback:** uma migration nova que só reaplica, com `CREATE OR REPLACE`, as duas funções do snapshot, mais a mesma verificação de ACL. Não executa UPDATE, INSERT nem DELETE, então nenhuma linha muda. Vínculos reivindicados ou criados depois continuam válidos, porque a versão antiga do guard só bloqueia trocas futuras de `user_id`.
3. **Identificar candidatas a reivindicação (só consulta, executável).** Os 4 IDs são os convites reais com `user_id` nulo lidos em 08/12/2026, todos criados em 02/12/2026. O marco `2026-12-08 20:00 UTC` é anterior a qualquer Build da 0007; no Build ele será trocado pelo horário real de aplicação, gravado no snapshot pré-0007.
   ```sql
   SELECT bm.id, bm.business_id, bm.email, bm.status, bm.member_role, bm.custom_role_id,
          bm.user_id, bm.created_at, bm.updated_at
     FROM public.business_members bm
    WHERE bm.id IN ('c3a06dde-9ecf-4312-9246-575c80161833',
                    '5eb0d81a-6c90-4d39-acae-84d342525ac4',
                    '144fbde7-9e86-4728-9af8-d7d1f3243be2',
                    'b3529e8d-96e5-4789-9df6-51a29a896aa2')
      AND bm.user_id IS NOT NULL
      AND bm.created_at < '2026-12-08 20:00:00+00'::timestamptz
      AND bm.updated_at >= '2026-12-08 20:00:00+00'::timestamptz
    ORDER BY bm.updated_at;
   ```
   Hoje essa consulta retorna 0 linhas, porque os 4 IDs ainda estão com `user_id` nulo. Cada linha que ela retornar depois é só uma candidata, nunca uma reivindicação confirmada.
4. **Confirmação individual:** para cada candidata, conferir se a conta em `user_id` tem e-mail confirmado igual ao do convite, se a empresa é a mesma e se `member_role`, `status` e `custom_role_id` continuam iguais ao snapshot. Só depois decidir se era legítima.
5. **Reversão de dados:** quando necessária, é uma operação separada, por id, com autorização explícita. Ela fica fora da migration de rollback.

## Correção de NULL (10/12/2026)
- **Falha da versão anterior:** `IF NOT (...)` com qualquer termo NULL resulta em NULL, o IF não dispara e a troca de `user_id` passaria sem ser bloqueada.
- **Agora:** `IF (...) IS NOT TRUE THEN RAISE 'user_id_immutable'`. FALSE e NULL são rejeitados; só TRUE explícito libera a troca.
- O restante da migration 0007 (RPC, verificação de ACL e regras do guard depois da exceção) fica igual ao apresentado antes.

### Nulabilidade verificada (information_schema, 10/12/2026)
| Coluna | Nula? | Default |
|---|---|---|
| business_members.email | NO (NOT NULL) | `''` |
| business_members.member_role | NO (NOT NULL) | `'staff'` |
- Por isso, `email` vazio é possível e é rejeitado pela condição `btrim(OLD.email) <> ''`.
- `member_role` NULL é impossível pela estrutura; a checagem fica como defesa extra.

### Testes negativos adicionais (todos esperam `user_id_immutable`)
- **N10:** convite com `email = ''`.
- **N11:** convite com `email = '   '`.
- **N12:** `email` NULL não pode ser testado (a coluna é NOT NULL); a própria estrutura bloqueia.
- **N13:** `member_role` NULL não pode ser testado (a coluna é NOT NULL).
- **N14:** e-mail da sessão diferente do convite.
- **N15:** conta com e-mail não confirmado: `_mail` é NULL, então o guard rejeita, e a RPC nem tenta reivindicar e cai no INSERT normal.
- **N16:** conta sem e-mail em `auth.users`: `_mail` é NULL, rejeitado.
- **N17:** `NEW.user_id` NULL: não há troca de `user_id`, então a exceção não se aplica e as regras normais seguem.

## 4. Reconfirmação
- **Assinaturas e retornos:** `guard_business_member_change()` retorna trigger. `join_business_with_code(_code text)` retorna TABLE(business_id uuid, business_name text, member_status text). Ambas ficam iguais.
- **SECURITY DEFINER e `search_path ''`:** mantidos e conferidos pela verificação no fim da migration.
- **ACLs originais:** guard executável por {postgres, service_role}; RPC por {postgres, authenticated, service_role}. `CREATE OR REPLACE` não as altera, e a verificação confirma.
- **Escopo:** sem mudanças em RLS, `resolveAccess`, `custom_roles_guard`, migrations antigas ou frontend.
- **`staff_members.member_id`:** preservado, porque é a mesma linha e o `id` não muda (garantido pela comparação de JSON).
- **Convite duplicado:** inativo antes de pendente; o outro fica intocado. No caso real a conta já é dona da empresa, então não há reivindicação.

## 5. Testes
Mesmos casos P1–P3, N1–N7 e D1 da versão anterior, mais:
- **N8:** reivindicar mudando `phone`. Esperado: `user_id_immutable`.
- **N9:** reivindicar mudando `created_at`. Esperado: `user_id_immutable`.

Limitações:
- Os testes rodam dentro de transação com ROLLBACK: provam a lógica, não a persistência.
- A concorrência (C1–C3) precisa de duas sessões simultâneas e fica NÃO COMPROVADA nesta ferramenta.
- Se o ambiente não permitir assumir `authenticated`, todos esses testes ficam NÃO COMPROVADOS.

## Classificação
| Item | Classificação |
|---|---|
| Proteção integral das colunas (comparação JSON) | APROVADO (estático) |
| Regras atuais do guard executadas | APROVADO (estático) |
| Rollback só das funções, sem alterar dados | APROVADO |
| Identificação individual de reivindicações | APROVADO |
| Assinaturas, SECURITY DEFINER, search_path e ACLs | APROVADO (estático; verificação na migration) |
| RLS, resolveAccess, custom_roles_guard e migrations antigas intactos | APROVADO |
| staff_members.member_id | APROVADO (estático) |
| Convite duplicado | APROVADO (estático); NÃO COMPROVADO por execução |
| Concorrência | NÃO COMPROVADO por execução |
| Testes positivos e negativos | NÃO COMPROVADO (não executados) |

## Estimativa
Implementação 1–2 créditos, testes 1–2, total 2–4. Acumulado previsto: ~5–7 de 15 (sem mudança).
