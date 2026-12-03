# Bloco 1 — Preparação de C5 e C7 (03/12/2026, 07:39 UTC)

**Nenhuma alteração foi realizada.** Só houve leitura no banco e no código. Nenhuma migration, nenhum grant e nenhum dado foi alterado, e o Git ficou intacto. O único arquivo gravado foi este plano.

## 1. Snapshot do estado atual
| Item | Fato observado |
|---|---|
| Projeto / ambiente | AGENDLy; branch de edição `edit/ast-RHNDGBCP`, commit `534ecd2` (03/12 07:32); app **não publicado** |
| Banco | uma única instância do Lovable Cloud atende o preview e a futura versão publicada |
| Funções em `public` | 6, todas SECURITY DEFINER com `search_path=public`, ACL `{=X, anon=X, authenticated=X, service_role=X}` (PUBLIC e anon podem executar) |
| `my_is_owner` | **não existe**; existe só `is_business_owner(_user_id, _business_id)`, que aceita qualquer UID |
| `regenerate_access_code` | **não existe** (nem parcial) |
| Tabelas (14) | ACL `anon=arwdDxtm` e `authenticated=arwdDxtm` em todas; RLS ativo; 0 ACL por coluna; 0 views/sequências |
| Privilégios padrão | `postgres` e `supabase_admin` com **escopo no schema `public`**: tabelas `arwdDxtm`, sequências `rwU` e funções `X` para anon/authenticated/service_role |
| Códigos | 3 empresas, 3 códigos distintos, 0 nulos; índice UNIQUE `businesses_access_code_idx` |

Chamadas do frontend ligadas a códigos:
| Arquivo:linha | Chamada | Contexto |
|---|---|---|
| `auth.tsx:116` | `rpc generate_business_code` | depois do cadastro do Owner com sessão; tem fallback `Math.random` no cliente (inseguro) |
| `auth.tsx:166` | `rpc validate_business_access_code` | **antes do cadastro do funcionário, ainda sem sessão (anon)** |
| `auth.tsx:238` | `rpc validate_business_access_code` | login do funcionário |
| `funcionarios.tsx:163-167` | `generate_business_code` + `update businesses.access_code` | botão de regenerar o código (C5) |
| `permissions.ts:121-125, 137-149` | `generate_business_code` + update/insert | criação ou preenchimento da empresa |

## 2. Diferenças em relação à auditoria consolidada das 07:30
- **C7 corrigido:** os privilégios padrão estão definidos **no schema `public`**, não globalmente. Por isso, `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE …` **funciona** para objetos criados por `postgres`, mas não para os de `supabase_admin` (o executor não é esse papel). A recomendação D6 muda: aplicar o ALTER para `postgres` **e** manter o REVOKE explícito por objeto.
- **Nova dependência de C1:** `validate_business_access_code` é chamada como **anon** (`auth.tsx:166`). Revogar o EXECUTE de anon antes de F quebra o cadastro de funcionários.
- **`my_is_owner` não existe.** Ele só nasceria em M2, então C5 precisa criar um helper próprio.
- Fora isso, o banco segue igual à auditoria das 07:30: mesmas funções, ACLs e códigos.

## 3. SQL proposto — C5 (migration `b1_regenerate_access_code`)
```sql
-- Pré-checagens
DO $$ BEGIN
  IF to_regprocedure('public.regenerate_access_code(uuid)') IS NOT NULL THEN RAISE EXCEPTION 'já existe'; END IF;
  IF to_regprocedure('public.generate_business_code()') IS NULL THEN RAISE EXCEPTION 'generate_business_code ausente'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='businesses_access_code_idx') THEN RAISE EXCEPTION 'índice UNIQUE ausente'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.my_is_owner(_biz uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.businesses WHERE id=_biz AND user_id=auth.uid())
    OR EXISTS (SELECT 1 FROM public.business_members WHERE business_id=_biz AND user_id=auth.uid()
               AND member_role='owner' AND status='ativo'));
$$;

CREATE FUNCTION public.regenerate_access_code(_biz uuid)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE _code text; _try int := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.my_is_owner(_biz) THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.businesses WHERE id=_biz FOR UPDATE;
  LOOP
    _try := _try + 1;
    _code := public.generate_business_code();
    BEGIN
      UPDATE public.businesses SET access_code=_code, updated_at=now() WHERE id=_biz;
      RETURN _code;
    EXCEPTION WHEN unique_violation THEN
      IF _try >= 5 THEN RAISE EXCEPTION 'code_generation_failed' USING ERRCODE='P0001'; END IF;
    END;
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.my_is_owner(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.regenerate_access_code(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_is_owner(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.regenerate_access_code(uuid) TO authenticated, service_role;

-- Pós-checagem
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['public.my_is_owner(uuid)','public.regenerate_access_code(uuid)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('public', f, 'EXECUTE') THEN RAISE EXCEPTION '% exposta', f; END IF;
    IF NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN RAISE EXCEPTION '% sem grant', f; END IF;
    IF (SELECT proconfig FROM pg_proc WHERE oid=f::regprocedure) IS DISTINCT FROM ARRAY['search_path=public, pg_temp'] THEN RAISE EXCEPTION '% search_path', f; END IF;
  END LOOP;
END $$;
```
Justificativa dos privilégios:
- `authenticated` precisa chamar as funções.
- `service_role` serve para administração.
- PUBLIC e anon ficam sem acesso.
- A autorização real está dentro da função, via `auth.uid()`.
- `FOR UPDATE` serializa duas regenerações simultâneas.
- São no máximo 5 tentativas; com 32^6 ≈ 1 bilhão de combinações, colisão é improvável.

## 4. SQL proposto — C7 (migration `b1_default_privileges`), somente o que é seguro agora
```sql
-- Pré-checagem: executor é postgres (dono dos objetos)
DO $$ BEGIN IF current_user <> 'postgres' THEN RAISE EXCEPTION 'executor inesperado: %', current_user; END IF; END $$;

-- Objetos futuros criados por postgres deixam de nascer abertos
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;

-- Funções existentes sem uso anônimo
REVOKE EXECUTE ON FUNCTION public.has_business_permission(uuid,uuid,text), public.is_business_member(uuid,uuid),
  public.is_business_owner(uuid,uuid), public.handle_new_user_profile(), public.generate_business_code() FROM PUBLIC, anon;
-- validate_business_access_code: anon MANTIDO até F (auth.tsx:166)

-- Tabelas: anon não tem nenhuma policy → remover privilégios de escrita/estrutura
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM authenticated;

-- Pós-checagem
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT c.oid::regclass t FROM pg_class c WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p','v','m') LOOP
    IF has_table_privilege('anon', r.t, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN RAISE EXCEPTION 'anon escreve em %', r.t; END IF;
    IF has_table_privilege('authenticated', r.t, 'TRUNCATE') THEN RAISE EXCEPTION 'truncate em %', r.t; END IF;
  END LOOP;
  IF has_function_privilege('anon','public.generate_business_code()','EXECUTE') THEN RAISE EXCEPTION 'generate exposta'; END IF;
  IF NOT has_function_privilege('anon','public.validate_business_access_code(text)','EXECUTE') THEN RAISE EXCEPTION 'validate quebrada'; END IF;
  IF EXISTS (SELECT 1 FROM pg_default_acl d, aclexplode(d.defaclacl) a
             WHERE d.defaclrole='postgres'::regrole AND d.defaclnamespace='public'::regnamespace
               AND a.grantee IN (0,'anon'::regrole) AND (d.defaclobjtype='f' OR a.privilege_type<>'')) THEN
    RAISE EXCEPTION 'default acl de postgres ainda concede a anon/PUBLIC'; END IF;
END $$;
```
Justificativa das escolhas:
- `SELECT` de anon nas tabelas fica para M3: RLS já devolve 0 linhas, porque nenhuma policy cobre anon.
- `authenticated` mantém `SELECT/INSERT/UPDATE/DELETE` até M3, porque o frontend atual escreve direto nas tabelas.
- `generate_business_code` é chamada só por usuários já autenticados (`auth.tsx:116` tem sessão), então revogar o acesso de anon é seguro.
- `supabase_admin` mantém seus privilégios padrão; isso fica documentado como risco residual.

## 5. Testes
| # | Tipo | Caso | Esperado |
|---|---|---|---|
| T1 | SQL com `request.jwt.claims` do dono A | `regenerate_access_code(empresa A)` | novo código, diferente do anterior, UNIQUE mantido |
| T2 | SQL, dono B | `regenerate_access_code(empresa A)` | `42501`, código de A inalterado |
| T3 | SQL, `SET ROLE anon` | chamar a RPC | permission denied |
| T4 | SQL, sem claims | chamar a RPC | `not_authorized` |
| T5 | navegador | cadastro de funcionário com código válido, sem sessão | continua funcionando |
| T6 | navegador | Owner cria a empresa, loga, acessa Funcionários | funcionando |
| T7 | SQL, anon | `INSERT` em clients | permission denied |

Os testes T1, T2 e T4 rodam dentro de uma transação com ROLLBACK e não deixam rastro. T3 depende de o executor poder assumir `anon`; isso precisa ser confirmado na execução e, se não puder, fica como pendente.

## 6. Rollback e limitações
- C5: `DROP FUNCTION regenerate_access_code(uuid), my_is_owner(uuid)`. Um código já regenerado não volta ao anterior; isso é aceitável.
- C7: `GRANT` dos mesmos privilégios de volta e `ALTER DEFAULT PRIVILEGES … GRANT`. O rollback é completo, porque o estado anterior está registrado neste snapshot.

## 7. Frontend a ajustar depois (fase F), sem mexer agora
- `funcionarios.tsx:163-167`: passa a usar `rpc("regenerate_access_code", {_biz})`.
- `auth.tsx:116-119`: remover o fallback `Math.random` (o código passa a vir só do banco).
- `permissions.ts:121-149`: criação da empresa via RPC (M2/F).

## 8. Riscos e critérios de aprovação
- **Risco:** algum fluxo anônimo desconhecido que escreva em tabelas. Pela busca, não há nenhum (a página inicial não consulta o banco). Mesmo assim, o teste T5 precisa passar.
- **Risco:** a pós-checagem do privilégio padrão pode falhar se o Lovable Cloud recriar ACLs. Nesse caso, a migration aborta e nada é aplicado.
- **Critério de aprovação:** pós-checagens verdes e T1–T7 aprovados (ou T3 registrado como pendente).

## 9. Créditos estimados (não é garantia)
| Item | Mín | Provável | Máx |
|---|---:|---:|---:|
| Migration C5 + testes T1–T4 | 2 | 3 | 4 |
| Migration C7 + T7 | 2 | 2 | 3 |
| Navegador T5–T6 | 1 | 2 | 3 |
| **Total** | **5** | **7** | **10** |

Isso cabe no orçamento de 65 créditos; corresponde a parte de M2/M3a, que no total sobe +1 com o C7 antecipado.

---

# Auditoria consolidada da Etapa 1 — v7 (03/12/2026, 07:30 UTC)

**Escopo da inspeção:** banco do projeto (schema, policies, funções, ACLs, privilégios padrão e dados relevantes), lidos com o usuário somente leitura do banco (`supabase_read_only_user`); código em `src/` (rotas, `lib`), na versão do commit `e2c417e`; plano v7 completo (abaixo) e auditoria das 07:16 (logo abaixo desta), tratada como histórica e revalidada aqui.

**Confirmação: nenhuma alteração.** Não houve alteração no projeto, no banco, nos dados, nas policies, nos privilégios nem no Git. Só foram feitas consultas de leitura. O único arquivo gravado foi este plano.

## A. Resumo executivo
- **Estado:** a estrutura da v7 está correta, mas a ordem atual quebraria o app em funcionamento antes de F, e há decisões pendentes.
- **Parecer: pronta após correções documentadas** (seção I). Não está pronta para aprovar a execução.
- **Riscos impeditivos:**
  - Revogações e restrições aplicadas antes de F (C1–C4).
  - Ausência de RPC para trocar o código de acesso (C5).
  - Upsert de empresa incompatível com M3 (C6).
  - Privilégios padrão globais que concedem acesso automático a `anon` (C7).
  - Testes de convite e de profissional sem contas reais (C8).

## B. O que está correto (evidência atual)
| Item | Evidência (fato observado em 07:30) |
|---|---|
| Órfãos preservados e identificáveis | hashes idênticos ao plano: `3b44880b…`, `dc7d3f06…`, `5ce7dea3…`; o agendamento órfão referencia o cliente e o serviço órfãos |
| Banco igual ao pressuposto de M0 | 25 policies; 6 funções (`generate_business_code`, `handle_new_user_profile`, `has_business_permission`, `is_business_member`, `is_business_owner`, `validate_business_access_code`); 0 triggers em `public`; colunas novas de M1 ainda inexistentes; 14 agendamentos sem `business_id` |
| Vínculos atuais | `business_members`: 4 `staff` (3 `pendente` sem conta: `144fbde7`, `c3a06dde`, `5eb0d81a`; 1 `ativo` sem conta: `b3529e8d`) e 2 `owner` ativos. `staff_members`: 4, cada um com `member_id` distinto |
| Duplicidade conhecida | apenas `c3a06dde`/`5eb0d81a` (mesmo e-mail e empresa) |
| Sem cruzamento entre empresas | 0 agendamentos com cliente, serviço ou profissional de outro dono; 0 `staff_services` cruzados |
| Checagens de privilégio válidas no PostgreSQL 17.12 | `has_any_column_privilege(...,'SELECT,INSERT')` executou; `has_table_privilege('public',…)` e `has_function_privilege('public',…)` executaram |
| Sem herança oculta | `pg_auth_members` vazio para `anon`, `authenticated` e `service_role` |
| Objetos além de tabelas | 0 tabelas particionadas, 0 views/matviews, 0 sequências, 0 ACL por coluna em `public` |
| Owner dos objetos | todas as tabelas e funções pertencem a `postgres` |
| Executor pode assumir os papéis | `postgres` é membro de `authenticated` (fato); o papel efetivo da ferramenta de migração não foi confirmado (E1) |
| Preenchimento de `business_id` determinístico | `businesses.user_id` UNIQUE (`businesses_user_id_key`) |
| Semântica proposta de `staff_members.user_id` | os únicos usos de `staff_members.user_id` como dono são `funcionarios.tsx:121` (`.eq("user_id", user.id)`), `configuracoes.tsx:96` (INSERT com `user_id: user.id`) e a policy `Users manage own staff`; os três são substituídos em F/M3. `DROP NOT NULL` é necessário porque convites existem sem conta; os 4 registros atuais têm todos `user_id` = dono e nenhuma conta de funcionário, e M3 os zera de forma determinística |

## C. Erros, riscos e contradições
| # | Nível | Evidência | Problema |
|---|---|---|---|
| C1 | Crítico | `auth.tsx:116,166,238`; `funcionarios.tsx:163`; `permissions.ts:121,137` chamam `generate_business_code`/`validate_business_access_code` | M2 revoga o EXECUTE delas, e o cadastro e a geração de código param antes de F |
| C2 | Alto | `permissions.ts:3` (8 chaves) e `parsePermissions` descartam `view_all_agenda` | o trigger `custom_roles_guard` em M2 exige 9 chaves, e a tela de cargos falha antes de F |
| C3 | Alto | `funcionarios.tsx:262-269` grava `status='inativo'`; `auth.tsx:265` lê `inativo` | as CHECKs de M1 não aceitam `inativo` |
| C4 | Alto | `business_members.status` atual `ativo` sem conta (`b3529e8d`) | `business_members_account_chk` em M1 depende do saneamento da mesma migração; correto, mas o frontend antigo pode recriar o caso até F (`funcionarios.tsx` salva vínculo) |
| C5 | Crítico | `funcionarios.tsx:163-167` grava `businesses.access_code` direto | M3 retira o UPDATE dessa coluna e não há RPC substituta na v7 |
| C6 | Alto | `configuracoes.tsx:83` usa `upsert(…, {onConflict:'user_id'})` | o upsert exige INSERT, que M3 revoga, então salvar a empresa falha |
| C7 | Crítico | `pg_default_acl`: `postgres` e `supabase_admin` concedem `arwdDxtm` (tabelas), `rwU` (sequências) e `X` (funções) a `anon`/`authenticated` em escopo global | o `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE…` da v7 não anula esses defaults globais, então todo objeto novo nasce acessível a `anon` |
| C8 | Alto | 0 contas de funcionário; `claim` exige `email_confirmed_at` | os testes de convite, concorrência, agenda de profissional e folgas não são executáveis sem contas reais confirmadas |
| C9 | Médio | pós-checagem com `LIKE 'search_path=public%'` | aceitaria schemas adicionais |
| C10 | Médio | empresa `2b7df131` sem vínculo `owner` | o acesso funciona por `businesses.user_id`, mas `team_directory` e a lista da equipe omitem o Owner |
| C11 | Médio | `funcionarios.tsx:183` grava `require_staff_approval` | pela policy mantida, só o Owner consegue; um Gerente recebe 0 linhas sem erro |
| C12 | Médio | dashboard e agenda embutem `clients(name, phone)` (`dashboard.tsx:37`, `agenda.tsx:147`) | depois de M3, o Profissional recebe `null` nesse embed; é preciso trocar por `agenda_client_names` |
| C13 | Médio | checagem de WITH CHECK com condição redundante | não detecta UPDATE/ALL sem WITH CHECK, mas o comportamento padrão (usar USING) é aceitável e precisa ficar documentado |
| C14 | Baixo | pós-checagem limitada a `relkind='r'` | hoje não há outros tipos, mas objetos futuros ficariam de fora |
| C15 | Baixo | sem tela que use `availability_requests` | as RPCs só podem ser testadas por SQL; a tela pode ficar fora de F sem afetar a segurança |
| C16 | Médio | rate limit por UID | adequado para a Etapa 1; tentativas distribuídas entre várias contas ficam como risco residual (alerta global é etapa posterior) |

## D. Correções necessárias no plano (antes do Build)
| # | Onde | Mudança | Motivo |
|---|---|---|---|
| D1 | M2 → M3a | mover `REVOKE` de `generate_business_code` e `validate_business_access_code` | C1 |
| D2 | M2 → M3 | mover `CREATE TRIGGER custom_roles_guard` | C2 |
| D3 | M1 → M3 | mover `business_members_status_chk`, `business_members_account_chk`, `staff_members_status_chk` e os novos defaults de status; em M3, antes das CHECKs, refazer o saneamento de "ativo sem conta" e mapear `inativo` conforme H2 | C3, C4 |
| D4 | M2 | nova RPC `regenerate_access_code(_biz uuid) RETURNS text`: exige `my_is_owner`, chama `generate_business_code()` dentro da função, trata `unique_violation` com nova tentativa, faz REVOKE de PUBLIC/anon, GRANT a `authenticated` e entra em `_expf`. Testes T-BIZ-4 (Owner ok) e T-BIZ-5 (Gerente/Owner B negados) | C5 |
| D5 | F | `configuracoes.tsx` passa de upsert para `update().eq('id', businessId)` com as colunas liberadas | C6 |
| D6 | M2 | remover a linha `ALTER DEFAULT PRIVILEGES…` e manter REVOKE explícito para cada função e tabela criada (incluindo `access_code_attempts`); a pós-checagem via `aclexplode` confirma | C7 |
| D7 | V2 | separar os testes em: (a) SQL controlado com `request.jwt.claims` usando as contas reais dos donos; (b) contas de teste reais confirmadas (H3); (c) navegador | C8 |
| D8 | pós-checagens M2/M3 | `search_path` em comparação exata com `{'search_path=public, pg_temp'}` para as funções novas e `{'search_path=public'}` para as 6 antigas | C9 |
| D9 | M1 (se H1 aprovada) | inserir o vínculo `owner` faltante a partir de `businesses`/`profiles`, com pré-checagem que espera exatamente 1 empresa sem owner | C10 |
| D10 | M3.0 | abortar se `pg_has_role(current_user,'authenticated','MEMBER')` ou `pg_has_role(current_user,'anon','MEMBER')` for falso | E1 |
| D11 | pós-checagem M3 | cobrir `relkind IN ('r','p','v','m','S')`, incluindo `USAGE/SELECT/UPDATE` em sequências | C14 |
| D12 | F | agenda e dashboard usam `agenda_client_names`; `parsePermissions` e `PERMISSION_DEFINITIONS` com 9 chaves | C2, C12 |
| D13 | pós-checagem M3 | WITH CHECK obrigatório em INSERT; em UPDATE/ALL, documentar o uso de USING como fallback | C13 |

## E. Verificações que ainda faltam
| # | O que falta | Por quê | Como verificar |
|---|---|---|---|
| E1 | papel efetivo da ferramenta de migração | não pode ser lido sem executar uma migração | primeiro comando de M3 (D10), que aborta sem alterar nada |
| E2 | comportamento real das policies novas | elas ainda não existem | checagem funcional de M3 + V2 |
| E3 | concorrência de claim e de rate limit | exige conexões paralelas com COMMIT | V2 com contas de teste (H3) |
| E4 | fluxo de e-mail confirmado | exige caixas de e-mail reais | V2 (H3) |
| E5 | publicação | o app não está publicado; se for publicado antes de F, M3a quebra a versão publicada | conferir antes de M3a |

## F. Sequência segura revisada
| Fase | Pré-requisitos / entrada | Conteúdo | Saída |
|---|---|---|---|
| S0 | sua aprovação | snapshot por leitura (policies, ACLs, linhas de vínculo, hashes) | hashes iguais aos do plano |
| M0/M1 | S0 | estrutura aditiva, deduplicação, backfill, `view_all_agenda`, vínculo owner (D9); **sem CHECKs de status** | pós-checagem M1 verde; app atual funcionando |
| M2 | M1 | helpers, RPCs (+ D4), sem trigger de cargos, sem as 2 revogações | pós-checagem M2 verde; app atual funcionando |
| F | M2 | frontend completo (seção E da auditoria das 07:16 + D5, D12), uma única entrega | build OK |
| V1 | F | navegador com as policies ainda antigas: Owner cria empresa, convida, edita, troca o código, salva configurações | todos os fluxos ok |
| M3a | V1 verde | DROP das escritas em `business_members` + D1 | pós-checagem M3a verde |
| M3 | M3a | D10 → CHECKs (D3) → trigger (D2) → conta do funcionário → policies → grants → pós-checagens estruturais e funcionais | tudo verde, senão desfaz |
| V2 | M3 + contas de teste | script SQL + navegador | critérios de aceite |
| M4 | decisão sobre os órfãos | bloqueada | — |

## G. Créditos estimados (não são garantia; nada foi consumido ainda nesta etapa)
| Fase | Atividades | Mín | Provável | Máx | Dependências | Risco de retrabalho |
|---|---|---:|---:|---:|---|---|
| S0+M0/M1 | snapshot, M1 | 4 | 5 | 6 | aprovação | baixo |
| M2 | 16 RPCs + `regenerate_access_code` + grants | 13 | 15 | 18 | M1 | médio (ajuste de assinatura) |
| F | 9 arquivos | 12 | 14 | 17 | M2 | médio |
| V1 | navegador | 2 | 3 | 4 | F | baixo |
| M3a | DROPs/REVOKEs | 1 | 1 | 2 | V1 | baixo |
| M3 | CHECKs, trigger, policies, grants, pós-checagens | 9 | 11 | 13 | M3a | **alto** (a pós-checagem pode abortar e exigir ajuste) |
| V2 | script SQL + navegador | 9 | 11 | 14 | M3, contas de teste | médio |
| **Total** | | **50** | **60** | **74** | | |
| M4 (futuro) | NOT NULL | 1 | 1 | 2 | decisão sobre os órfãos | baixo |

**Orçamento de 65 + 5 de reserva:** a estimativa provável (~60) cabe, mas a máxima (~74) ultrapassa o total de 70. O maior risco é M3 abortar na pós-checagem e precisar de nova rodada. Para reduzir esse risco:
- Incorporar D1–D13 ao plano antes do Build, sem gerar o plano inteiro de novo.
- Fazer F numa única entrega.
- Manter a tela de pedidos de folga fora do escopo.
- Ter as contas de teste prontas antes de V2.

## H. Decisões que dependem de você
1. Criar o vínculo `owner` que falta na empresa `2b7df131` (D9).
2. `inativo`: mapear para `removido` (só volta por reconvite) ou criar `suspenso`, reversível pelo responsável.
3. Contas de teste reais e confirmadas (3–4 e-mails) para V2, ou aceitar formalmente os testes reduzidos.
4. Owner com perfil de profissional: continua proibido nesta etapa?
5. `require_staff_approval` e dados da empresa: só Owner ou também `manage_settings`.
6. Os 3 órfãos: preservados; o tratamento individual fica para depois, com M4 bloqueada.

## I. Parecer final
**2 — Pronta após correções documentadas.** Antes da aprovação, é preciso incorporar D1–D13 e registrar as decisões H1–H5 (H6 já está decidida). Em seguida, o plano pode ser aprovado para execução, começando por S0. Nada foi iniciado.

---

# Auditoria técnica final da versão 7 (somente leitura)

Nenhum arquivo do projeto, dado, tabela, política, função ou privilégio foi alterado. Todas as consultas foram de leitura, feitas com o usuário somente leitura do banco (`supabase_read_only_user`). A versão 7 do plano continua abaixo desta auditoria, sem alterações.

## A. Diagnóstico geral
**Pronta após correções.** A estrutura está correta: as regras de acesso por empresa, as RPCs, a conta do funcionário e a preservação dos órfãos se sustentam. Mas há problemas de **ordem de aplicação** e **dependências do frontend atual** que quebrariam o app entre M1/M2 e F, além de uma suposição sobre privilégios padrão que não se confirma no banco real.

## B. Problemas críticos
1. **M2 quebra o frontend atual antes de F.** M2 revoga EXECUTE de `generate_business_code` e `validate_business_access_code`, mas o código atual os chama: `auth.tsx:116,166,238`, `funcionarios.tsx:163` e `permissions.ts:121,137`. O cadastro de Owner, o cadastro de funcionário e a geração de código parariam até F. **Correção:** mover essas duas revogações para M3a.
2. **O trigger `custom_roles_guard` em M2 quebra a tela de cargos até F.** O frontend envia 8 permissões (`parsePermissions` descarta `view_all_agenda`) e o trigger exige 9. **Correção:** criar o trigger em M3, depois de F.
3. **A CHECK de status em M1 conflita com o frontend atual.** `funcionarios.tsx:263` grava `status='inativo'` em `business_members`, e esse valor não está entre os previstos. **Correção:** criar as CHECKs de `business_members` e `staff_members` (incluindo `business_members_account_chk`) em M3, e não em M1. Também é preciso definir o que acontece com "inativo" (ver item I.2).
4. **Faltava uma RPC para trocar o código de acesso.** `funcionarios.tsx:163-167` gera o código por RPC e grava com UPDATE direto em `businesses.access_code`, coluna que M3 deixa de liberar. **Correção:** criar a RPC `regenerate_access_code(_biz)` em M2, só para o Owner, gerando o código dentro da função.
5. **`configuracoes.tsx:83` usa `upsert` em `businesses`.** O upsert exige privilégio de INSERT, que M3 revoga, então salvar os dados da empresa falharia. **Correção em F:** trocar por `update().eq('id', businessId)` com as colunas liberadas.
6. **Os privilégios padrão do banco anulam o `ALTER DEFAULT PRIVILEGES` do plano.** O banco tem defaults globais para `postgres` e `supabase_admin` que concedem EXECUTE (funções) e `arwdDxtm` (tabelas) diretamente a `anon` e `authenticated`. Um REVOKE limitado ao schema não remove defaults globais. Ou seja, toda função e tabela nova nasce acessível a `anon`. **Correção:** retirar essa linha, que não tem efeito, e manter a revogação explícita para cada objeto criado. Essa revogação já existe para as funções; para `access_code_attempts`, o REVOKE explícito já está no plano. A pós-checagem via `aclexplode` detecta qualquer esquecimento.
7. **Os testes que exigem e-mail confirmado e profissionais reais não podem ser feitos só com SQL.** Não existe nenhuma conta de funcionário (os 4 profissionais estão sem conta). Os testes de convite (T-INV-*), concorrência (T-INV-4, T-SEC-4/5), agenda por profissional (T-AG-3/4/6) e pedidos de folga dependem de contas de teste confirmadas, e o plano proíbe mexer em `auth.users`. Hoje existe um único banco, compartilhado pela pré-visualização e pela versão publicada. **Correção:** usar contas de teste reais (ver I.3). Os testes SQL podem simular identidades com `request.jwt.claims` usando contas existentes.

## C. Problemas importantes
1. **Comparação de `search_path`:** `LIKE 'search_path=public%'` aceitaria `public, outro_schema`. **Correção:** comparar com exatidão contra `{'search_path=public, pg_temp','search_path=public'}`. O segundo valor fica só para as 6 funções antigas.
2. **Empresa sem vínculo de Owner:** a empresa `2b7df131…` não tem linha `owner` em `business_members` (as outras duas têm). O acesso funciona por `businesses.user_id`, mas o Owner não aparece na equipe. **Proposta (decisão I.1):** M1 insere o vínculo `owner` a partir de `businesses.user_id` e `profiles`, de forma determinística.
3. **Os órfãos pertencem a uma conta existente sem empresa:** o agendamento órfão referencia o cliente e o serviço órfãos (os três são coerentes entre si), e o dono deles é uma conta que existe mas não tem empresa. Isso não muda o plano (os três ficam preservados), mas serve de base para a sua decisão.
4. **`SET LOCAL ROLE authenticated` na pós-checagem funcional:** confirmei que `postgres` é membro de `authenticated`. Não consegui confirmar qual papel a ferramenta de migração usa. **Correção:** o primeiro comando de M3 confirma `pg_has_role(current_user,'authenticated','MEMBER')` e `pg_has_role(current_user,'anon','MEMBER')` e aborta com mensagem clara se o papel não for membro, em vez de falhar no meio do bloco.
5. **Pedidos de folga sem tela:** não existe interface que use `availability_requests` (só aparecem nos tipos gerados). As RPCs ficam, mas a tela sai do escopo de F, com testes só em SQL.
6. **`require_staff_approval`:** `funcionarios.tsx:183` grava esse campo direto. Pela política mantida, só o Owner consegue; um Gerente receberia 0 linhas. Ver decisão I.5.
7. **Escopo da checagem de privilégios:** não existem tabelas particionadas, sequências, views ou ACL por coluna em `public` (verificado). Mesmo assim, a pós-checagem passa a cobrir `relkind IN ('r','p','v','m','S')` para valer também no futuro.
8. **Checagem de WITH CHECK** com condição redundante (`AND r.cmd='INSERT'`): simplificar para exigir WITH CHECK em INSERT e, em UPDATE/ALL, aceitar USING como fallback, documentando esse comportamento.

## D. Pontos já corretos (com evidência)
- `has_any_column_privilege(role, tabela, 'SELECT,INSERT')` com lista separada por vírgulas **é válido** (executado: `true`).
- `has_table_privilege('public', …)` e `has_function_privilege('public', …)` são aceitos no PostgreSQL 17.12 (executados).
- `anon` e `authenticated` não herdam outros papéis (`pg_auth_members` vazio para eles), então `has_*_privilege` já reflete o acesso efetivo.
- Não há cruzamento entre empresas hoje: 0 agendamentos com cliente, serviço ou profissional de outro dono, e 0 relações profissional-serviço cruzadas.
- Todas as tabelas e funções pertencem a `postgres`, e os triggers SECURITY DEFINER executam como esse dono.
- Preenchimento de `business_id` determinístico: `businesses.user_id` é UNIQUE e cada dono tem no máximo uma empresa.
- Órfãos: o hash `to_jsonb - 'business_id'` não é afetado pelas novas colunas. A pós-checagem funcional não grava nada neles. M4 aborta pela existência dos 3 ids.
- Repetição de migração: cada uma roda em transação única, e M0/M2.0/M3.0 detectam uma aplicação anterior e abortam. Não existe execução parcial.
- Ordem S0 → M1 → M2 → F → M3a → M3 mantida, com as transferências de B.1–B.3.
- Ações de exclusão hoje: `staff_schedules`, `staff_services`, `time_blocks`, `availability_requests`, `custom_roles`, `business_members` e `staff_members` apagam em cascata quando a empresa é excluída; `appointments.client_id` também é CASCADE. As novas chaves usam RESTRICT, como planejado.

## E. Arquivos do frontend que mudam
| Arquivo | Motivo |
|---|---|
| `src/routes/auth.tsx` | INSERT direto em `businesses`, `business_members` e `custom_roles` (123–146, 192); RPCs `generate_business_code`/`validate_business_access_code` (116, 166, 238); leitura do vínculo após o login (254) |
| `src/lib/permissions.ts` | `ensureOwnerBusiness` (114–170) com INSERT/UPDATE direto → `create_owner_business`; 9 permissões; `parsePermissions` |
| `src/routes/_authenticated/route.tsx` | claim no primeiro acesso, mensagens por status, bloqueio para conta sem vínculo ativo |
| `src/routes/_authenticated/funcionarios.tsx` | escritas diretas em `business_members` (201, 225, 263) e `staff_members` (214, 239, 268, 324); leitura por `user_id` (121, 144); troca de código (163–167) → `regenerate_access_code`; cargos com 9 chaves (286–310) |
| `src/routes/_authenticated/configuracoes.tsx` | upsert de `businesses` (83) → update; INSERT/DELETE de profissionais (96, 123) removidos; `is_available` (115) → `set_my_availability` para o próprio ou UPDATE para quem tem `manage_staff` |
| `src/routes/_authenticated/agenda.tsx` | INSERT sem `business_id` (193, 233); leituras sem filtro de empresa (118–161); `clients(name, phone)` embutido (147) → `agenda_client_names` |
| `src/routes/_authenticated/clientes.tsx` | INSERT sem `business_id` (81); leituras sem filtro (47, 59) |
| `src/routes/_authenticated/servicos.tsx` | INSERT sem `business_id` (68); leitura sem filtro (45) |
| `src/routes/_authenticated/dashboard.tsx` | `appointments` com `clients(name, phone)` (36–37) sem filtro de empresa |

Não mudam: `tarefas.tsx` (tarefas pessoais por `user_id`, política mantida), `index.tsx` e `reset-password.tsx`. Nenhum arquivo duplicado foi encontrado.

## F. Correções no SQL (não executadas)
1. M2: remover `ALTER DEFAULT PRIVILEGES … REVOKE … FROM PUBLIC, anon` (sem efeito diante dos defaults globais) e manter o REVOKE explícito por objeto.
2. M2 → M3a: mover `REVOKE … generate_business_code` e `REVOKE … validate_business_access_code`.
3. M2 → M3: mover `CREATE TRIGGER custom_roles_guard` e as CHECKs de status/conta de `business_members` e `staff_members`.
4. M2: nova RPC `regenerate_access_code(_biz uuid) RETURNS text`, que exige `my_is_owner(_biz)`, faz `UPDATE businesses SET access_code = generate_business_code()` e trata `unique_violation` com nova tentativa. Recebe grant para `authenticated`, entra em `_expf` e ganha os testes T-BIZ-4/5.
5. Pós-checagens M2/M3: `search_path` em comparação exata; `relkind` ampliado; WITH CHECK simplificado.
6. M3.0: checar se o papel da migração é membro de `authenticated` e `anon` antes da checagem funcional.
7. M1 (se aprovado em I.1): `INSERT INTO business_members (business_id,user_id,member_role,email,full_name,status) SELECT b.id,b.user_id,'owner',COALESCE(p.email,''),COALESCE(p.full_name,''),'ativo' FROM businesses b JOIN profiles p ON p.id=b.user_id WHERE NOT EXISTS (owner)`. A pré-checagem espera exatamente 1 empresa sem owner.
8. M3: mapear `status='inativo'` de `business_members` (criado pelo frontend antigo entre M1 e F) para o estado decidido em I.2, antes de criar a CHECK.

## G. Sequência recomendada
```text
S0  snapshot (já feito em grande parte por leitura; refazer só os hashes e as políticas no dia)
M1  estrutura aditiva + saneamento (sem CHECKs de status)
M2  helpers, RPCs (+ regenerate_access_code), sem trigger de cargos, sem revogar as 2 funções usadas pelo frontend atual
F   frontend completo, em uma única entrega
V1  testes no navegador com as políticas ainda antigas
M3a fecha escritas em business_members + revoga generate/validate
M3  CHECKs, trigger de cargos, conta do funcionário, políticas, grants e pós-checagens
V2  testes de aceitação (SQL + navegador com contas de teste)
M4  fora do orçamento (bloqueada)
```
Em todas as etapas: transação única, então não existe execução parcial. Quem não passar na checagem é desfeito inteiro. Avance só com a pós-checagem verde e os testes da etapa aprovados.

## H. Estimativa revisada de créditos
São estimativas, não garantias; o consumo real ainda não foi observado.

| Etapa | v7 | Revisada | Justificativa |
|---|---:|---:|---|
| S0 + M0 + M1 | 6–8 | 4–6 | grande parte do snapshot já foi levantada por leitura |
| M2 | 17–22 | 14–18 | o SQL já está escrito; entra só a RPC de código e saem alguns itens |
| Testes de RPC | 7–9 | 0 (unificados) | passam para V2, num único script SQL reaproveitável |
| Frontend F | 15–21 | 12–16 | sem tela de folgas; 9 arquivos identificados com precisão |
| M3a | 1–2 | 1 | só DROPs e REVOKEs |
| M3 | 12–15 | 10–13 | absorve trigger e CHECKs, mas o SQL já está pronto |
| Testes de aceitação | 14–18 | 10–14 | um script SQL automatizado com ROLLBACK + roteiro de navegador com contas de teste |
| M4 | 1–2 | fora | bloqueada |
| **Total** | **73–97** | **~51–68** | |

Para economizar sem reduzir a segurança:
- Fazer F inteiro numa entrega só.
- Reaproveitar o mesmo script de testes em V1 e V2.
- Fazer as verificações estruturais por consulta de leitura.
- Deixar a tela de pedidos de folga para depois.
- Não regerar o plano completo a cada rodada: aplicar só as correções.

Principais causas de retrabalho: aplicar M2 antes de F com as revogações atuais (B.1–B.3), e não ter contas de teste prontas no início de V2.

## I. Pendências que dependem da sua decisão
1. Criar em M1 o vínculo `owner` que falta na empresa `2b7df131…` (recomendado) ou manter como está.
2. O que significa "Inativo" na tela Funcionários: virar `removido` (sai da equipe e só volta por novo convite) ou criar um estado `suspenso` reversível pelo responsável.
3. Contas de teste para V2: você cria 3 a 4 contas de e-mail de teste e confirma os e-mails (funcionários P1/P2, Gerente, solicitante), ou os testes de convite, concorrência e agenda por profissional ficam restritos ao que dá para simular em SQL.
4. Owner com perfil de profissional próprio: continua proibido nesta etapa (como na v7)?
5. `require_staff_approval` e os dados da empresa: só o Owner (como hoje) ou também quem tem `manage_settings`.
6. Os 3 órfãos: continuam preservados, com M4 bloqueada (decisão mantida).

## J. Critérios para liberar o Build
- [ ] Correções F.1–F.6 aplicadas ao plano (e F.7/F.8 conforme I.1/I.2).
- [ ] Decisões I.1–I.5 registradas.
- [ ] Contas de teste disponíveis, ou aceite formal de testes reduzidos.
- [ ] Hashes dos órfãos recalculados no dia e idênticos aos do plano.
- [ ] Papel da ferramenta de migração confirmado como membro de `authenticated`/`anon` (verificado na M3.0).
- [ ] App ainda não publicado, ou publicação já contendo F antes de M3a.
- [ ] Sua autorização explícita para o Build.

---

# Etapa 1 — Segurança e vínculo de funcionários (versão 7)

Somente planejamento. **Nenhum código ou banco foi alterado e nenhuma migração foi executada.** As únicas operações feitas foram consultas de leitura.

## 0. Correções da versão 7 (revisão M2.12–M4)
| # | Ponto | Correção |
|---|---|---|
| 1 | `businesses`: a política mantida "Users manage own business" (ALL), somada ao grant amplo, permitia ao dono alterar `id`, `user_id`, `slug`, `access_code` e excluir ou inserir empresas diretamente | M3 revoga INSERT/DELETE/UPDATE de tabela; UPDATE só por coluna (nome, endereço, telefone, horário, descrição, categoria, intervalo, antecedência de cancelamento, exigir aprovação); criação só por `create_owner_business`. Troca de código fica para uma RPC futura |
| 2 | `_guard_staff_members` não verificava se `member_id` existia; ambiguidade sobre vínculo de owner | `FOUND` obrigatório; vínculo de outra empresa recusado; `user_id` sempre igual ao do vínculo. **Decisão: nesta etapa nenhum profissional pode estar ligado ao vínculo `owner` nem à conta do dono.** Um perfil profissional do Owner fica para decisão futura. As pós-checagens seguem a mesma regra |
| 3 | `is_available` exigia `manage_staff` | RPC `set_my_availability` (só o próprio profissional ativo, só esse campo); `manage_staff` continua podendo alterar pela coluna liberada |
| 4 | Checagens com `'public'` | **verificado no ambiente real (PostgreSQL 17.12):** `has_table_privilege('public', ...)` e `has_function_privilege('public', ...)` são aceitos e responderam `false`/`true` corretamente. Também há conferência direta do ACL com `aclexplode` (grantee 0 = PUBLIC), para tabela, coluna e função. As funções `has_*_privilege` já consideram privilégios herdados por membership |
| 5 | Lista de permissões (8 vs 9) | fonte única `_permission_keys()` com 9 chaves (as 8 originais + `view_all_agenda`), usada por `my_has_perm`, pelo trigger e pelas checagens. M1 completa todos os cargos com as 9 chaves (as ausentes como `false`). O trigger recusa cargo incompleto e `name`/`description`/`permissions` nulos (NOT NULL confirmado no M0). O frontend passa a usar as mesmas 9 |
| 6 | Pedidos de folga | criação exige e-mail confirmado e profissional ativo; tipo validado; listagem com colunas explícitas por perfil e `effective_status` calculado (vencido aparece como expirado mesmo antes de o banco gravar) |
| 7 | Pós-checagem M3 | funções comparadas por assinatura completa; ACL de tabela, coluna e função conferido para PUBLIC, anon, authenticated e service_role; chamadas de função nas políticas limitadas a uma lista permitida; **checagem funcional dentro da própria migração** com `SET LOCAL ROLE authenticated` e as contas reais dos donos (sem alterar `auth.users`) |

**Achado adicional desta revisão:** hoje `anon` tem todos os privilégios de tabela em `businesses` (ACL `anon=arwdDxtm`), e provavelmente nas demais tabelas. Isso é contido apenas pela RLS. M3 revoga esses privilégios e a pós-checagem confirma.


## 1. Estado real verificado (leitura, 03/12/2026)
- `staff_members` (4 linhas): todas com `user_id` = dono da empresa; nenhum membro ligado tem conta. 3 estão `pendente`, e 1 (`d5e78b76…`) está `ativo` ligado a um membro `ativo` **sem conta**, um estado inconsistente.
- `staff_members.user_id` é NOT NULL e, no código atual, é usado como "dono": política legada `auth.uid() = user_id`, `funcionarios.tsx:121` (`.eq("user_id", user.id)`) e `configuracoes.tsx` (INSERT/DELETE direto).
- Defaults:
  - `business_members.status = 'ativo'`, `member_role = 'staff'`
  - `staff_members.status = 'ativo'`, `role = 'Profissional'`
  - `availability_requests.status = 'pendente'`, `expires_at = now() + 7 dias`
  - `custom_roles.permissions = '{}'`, `is_system = false`
- Triggers: apenas `on_auth_user_created_profile` (auth.users); nenhum em `public`.
- Funções em `public`: 6, todas SECURITY DEFINER com `search_path=public` e EXECUTE para PUBLIC, anon, authenticated e service_role.
- Códigos: 3, únicos, todos em `^AGD-[A-HJ-NP-Z2-9]{6}$` (32 caracteres, igual a `generate_business_code`); índice único `businesses_access_code_idx`.
- Duplicidade: membros `c3a06dde…` e `5eb0d81a…` (mesmo e-mail e empresa, ambos `pendente` e sem conta), cada um com 1 registro de profissional.
- Órfãos, com hash `md5((to_jsonb(linha) - 'business_id')::text)`:
  - appointment `894c16ad-c9db-42c1-8f8a-1d17dc371e93` → `3b44880bf128dc4dca291ed192b1476b`
  - client `8b719dff-7553-492d-aa36-14bd31e5c112` → `dc7d3f065bbb8fbdb9388f7f610221eb`
  - service `e0775298-f852-4269-98eb-87cb3cb42ecf` → `5ce7dea35944de816a20a4af4a197971`
- App ainda não publicado: só existe a pré-visualização, ligada ao mesmo banco.

## 2. Correções em relação à v5
| # | Ponto | Correção |
|---|---|---|
| 1 | `staff_members.user_id` = dono (T-INV-1 errado) | passa a ser a **conta do funcionário**; nulo até o convite ser reivindicado. Owner identificado só por `businesses.user_id` e pelo membro `owner`. Trigger impede gravar a conta do dono num profissional que não é owner |
| 2 | Tentativas | identificador = conta autenticada; resultados `falha`/`ok`/`bloqueado`; trava consultiva por conta; respostas uniformes que não revelam se o código existe |
| 3 | Agenda | helper único na RLS e nas RPCs; `agenda_client_names` devolve só os clientes de agendamentos visíveis |
| 4 | Estados | máquina de estados explícita, com `reinvite_business_member` como única porta de reentrada |
| 5 | Cargos | `_can_manage_member`: ninguém altera a si mesmo, o Owner ou alguém com permissões acima das suas; trigger de cargos bloqueia autopromoção editando o próprio cargo |
| 6 | Folgas | expiração aplicada pelo banco em toda RPC; segunda análise falha sem alterar a primeira |
| 7 | Órfãos | hash conferido antes e depois de cada migração; M4 bloqueada |
| 8 | Implantação | o frontend (F) entra **antes** de fechar as escritas diretas; M3a e M3 só depois de F verificado, então nada antigo depende do que for bloqueado |
| 9 | Checagens | M0 cobre colunas, defaults, constraints, índices, funções, triggers, dados e hashes; pós-checagens com privilégios por coluna e PUBLIC/anon/authenticated/service_role |

## 3. Matriz de permissões
| Ação | Owner | Gerente | Recepcionista | Profissional | Pendente/aguardando/solicitado | Recusado/removido | Outra empresa |
|---|---|---|---|---|---|---|---|
| Ver agenda inteira (inclui sem profissional) | ✔ | ✔ `view_all_agenda` | ✔ `view_all_agenda` | ✘ | ✘ | ✘ | ✘ |
| Ver próprios agendamentos | ✔ | ✔ | ✔ | ✔ `view_agenda` | ✘ | ✘ | ✘ |
| Criar/editar agendamento | ✔ | ✔ `edit_agenda` | ✔ `edit_agenda` | ✘ | ✘ | ✘ | ✘ |
| Nomes de clientes da agenda | ✔ | ✔ | ✔ | só dos próprios agendamentos | ✘ | ✘ | ✘ |
| Dados completos de clientes | ✔ | ✔ `manage_clients` | ✔ `manage_clients` | ✘ | ✘ | ✘ | ✘ |
| Serviços: ver / gerir | ✔/✔ | ✔/✔ | ✔/✘ | ✔/✘ | ✘ | ✘ | ✘ |
| Convidar, aprovar, editar, remover membros | ✔ | ✔ abaixo dele, nunca a si nem ao Owner | ✘ | ✘ | ✘ | ✘ | ✘ |
| Criar/editar cargos personalizados | ✔ | ✔ até as próprias permissões, nunca o próprio cargo | ✘ | ✘ | ✘ | ✘ | ✘ |
| Editar cargos de sistema | ✔ | ✘ | ✘ | ✘ | ✘ | ✘ | ✘ |
| Bloqueio corporativo | ✔ | ✘ (sem `manage_settings`) | ✘ | ✘ | ✘ | ✘ | ✘ |
| Bloqueio individual | ✔ todos | ✔ todos `manage_staff` | só o próprio* | só o próprio | ✘ | ✘ | ✘ |
| Pedido de folga: criar / cancelar | próprio | próprio | próprio | próprio | ✘ | ✘ | ✘ |
| Pedido de folga: analisar | ✔ | ✔ exceto o próprio | ✘ | ✘ | ✘ | ✘ | ✘ |

\*quando o membro tem um registro de profissional ativo.

## 4. Estados de vínculo
```text
                    invite (manage_staff)
                          │
                          ▼
                     ┌─────────┐   claim (e-mail confirmado e igual)
                     │pendente │──────────────┬───────────────────┐
                     └─────────┘              │                   │
                          ▲          sem aprovação            com aprovação
       reinvite           │                   ▼                   ▼
  (recusado/removido)     │              ┌───────┐ review ok ┌────────────────────┐
                          │              │ ativo │◄──────────│aguardando_aprovacao│
                          │              └───────┘           └────────────────────┘
                          │                   │ remove               │ review recusa
  request (código válido, │                   ▼                      ▼
  sem convite)            │             ┌─────────┐            ┌──────────┐
     ┌──────────┐ ok      │             │removido │            │ recusado │
     │solicitado│─────────┼──► ativo    └─────────┘            └──────────┘
     └──────────┘ recusa ─┴──► recusado
```
| Estado (`business_members`) | `user_id` | `staff_members` | Acesso | Como sai |
|---|---|---|---|---|
| pendente | NULL | `pendente`, `user_id` NULL | nenhum | claim do destinatário |
| aguardando_aprovacao | conta | `pendente`, `user_id` = conta | nenhum | review |
| solicitado | conta | não existe | nenhum | review |
| ativo | conta | `ativo`, `user_id` = conta | conforme cargo | remove |
| recusado | conta (mantida para auditoria) | `inativo`, se existir | nenhum | só `reinvite` |
| removido | conta (mantida) | `inativo`, `is_available=false` | nenhum | só `reinvite` |

- `claim_staff_invite` e `request_business_join` respondem `nao_encontrado`/`enviado` para recusados e removidos e não mudam nada.
- `reinvite_business_member` (manage_staff, sujeito a `_can_manage_member`) volta o mesmo registro a `pendente` com `user_id` NULL, e o profissional a `pendente` com `user_id` NULL. Não cria um segundo registro. O destinatário precisa reivindicar de novo, com o e-mail do convite confirmado.

## 5. Tentativas de código
- **Identificador:** apenas a conta autenticada (`auth.uid()`). O IP não é usado, porque o banco só recebe cabeçalhos repassados que podem ser forjados. Também não há limite por empresa, porque um código errado não aponta para nenhuma empresa.
- **Atomicidade:** `_check_code` chama `pg_advisory_xact_lock` sobre a conta. A trava dura até o fim da transação da RPC. Em READ COMMITTED, cada comando da função lê os dados confirmados mais recentes, então a chamada seguinte da mesma conta só conta depois que a anterior gravou sua tentativa.
- **Limites:** 5 `falha` em 15 minutos ou 20 `falha` em 24 horas → `bloqueado_temporariamente`. As tentativas durante o bloqueio são gravadas como `bloqueado` e não entram na contagem, então não prolongam o bloqueio. O bloqueio acaba sozinho quando a falha mais antiga sai da janela (janela deslizante). Um acerto não zera falhas anteriores.
- **Sem enumeração:** `claim_staff_invite` responde `nao_encontrado` tanto para código inexistente quanto para código válido sem convite, recusado ou removido. `request_business_join` responde `enviado` tanto para código válido (cria o pedido) quanto inválido (não cria nada; a tela diz "Se o código estiver correto, o responsável receberá seu pedido"). Nome e id da empresa só ficam visíveis depois do vínculo `ativo`.
- **Limitação residual:** tentativas espalhadas por muitas contas confirmadas somam-se. Por exemplo, 100 contas ≈ 2.000 tentativas/dia; com 32⁶ ≈ 1,07 bilhão de códigos, o acerto esperado leva cerca de 500 mil dias. E mesmo acertando, o atacante só consegue um pedido `solicitado`, sem acesso.

## 6. Sequência de implantação e recuperação
```text
S0  Snapshot (somente leitura): pg_policies, grants de tabela/coluna/função, linhas de business_members,
    staff_members, custom_roles, hashes dos órfãos → anexado ao relatório
M1  M0 + estrutura aditiva + saneamento (não muda nenhuma regra de acesso)
M2  Tabela de tentativas, helpers, RPCs, triggers de cargos, constraints de folgas, grants
    → testes T-RPC-* em transação com ROLLBACK
F   Frontend inteiro passa a usar RPCs e business_id; nenhuma escrita direta em business_members,
    nenhuma escrita direta de staff_members (INSERT/DELETE), sem validação anônima de código
    → verificação no navegador com as políticas ainda antigas (F é compatível com M2 e com M3)
M3a Fecha as escritas diretas em business_members
M3  Troca de todas as políticas, staff_members.user_id = conta do funcionário, grants por coluna,
    pós-checagem completa  → testes de aceitação
M4  BLOQUEADA (3 órfãos mantidos por decisão sua)
```
- **Por que F vem antes de M3a:** a pré-visualização (único ambiente, porque o app não está publicado) passa a usar só RPCs antes de qualquer bloqueio. Quando M3a entra, nenhum código depende das operações bloqueadas, e não há período de indisponibilidade. A brecha atual continua aberta apenas durante F, dentro da mesma sessão.
- **Ambiente publicado:** se o app for publicado antes de M3, a versão publicada precisa já conter F. Publicar uma versão anterior a F depois de M3a deixaria a tela Funcionários sem funcionar; isso está documentado como regra de publicação.
- **O que fica indisponível:** nada além do que F já substitui. Entre M1 e F, a criação de clientes, serviços e bloqueios pelo frontend antigo grava `business_id` nulo; M3 refaz o preenchimento determinístico dessas linhas, excluindo os 3 órfãos pelos ids.

| Etapa | Se falhar ao aplicar | Recuperação depois de aplicada |
|---|---|---|
| M1 | transação desfeita, nada muda | colunas/índices ficam (aditivos, sem efeito no código antigo); estados restaurados pelo snapshot; `UPDATE custom_roles SET permissions = permissions - 'view_all_agenda'` |
| M2 | nada muda | `DROP TRIGGER custom_roles_guard`; `DROP FUNCTION` das funções novas; `DROP TABLE access_code_attempts`; `DROP CONSTRAINT` de availability_requests. Só permitido antes de M3 ou após R3 |
| F | publicação não sobe → não aplicar M3a; o banco em M2 continua compatível com o frontend antigo | restaurar o código pelo histórico; não aplicar M3a |
| M3a | nada muda | R3a: `CREATE POLICY bm_insert_admin ON business_members FOR INSERT TO authenticated WITH CHECK (public.my_has_perm(business_id,'manage_staff'))` + `GRANT INSERT`; **nunca** restaura a política original com auto-inclusão |
| M3 | pós-checagem aborta → nada muda | R3: recria apenas as políticas legadas de dono para appointments, clients, services, time_blocks e as da Etapa 2 a partir do snapshot; para staff_members recria a variante segura `EXISTS (SELECT 1 FROM businesses b WHERE b.id = business_id AND b.user_id = auth.uid())` (a original `auth.uid() = user_id` passaria a valer para funcionários); não recria nenhuma política de escrita em business_members; grants de `authenticated` voltam pelo snapshot, mas **nenhum** grant volta para PUBLIC/anon nem UPDATE de `businesses.id/user_id/access_code` |
| M4 | aborta enquanto existirem órfãos | `DROP NOT NULL` |

## 7. SQL

### M1 — pré-checagem, estrutura e saneamento
```sql
-- ===== M0: pré-checagem (aborta a migração inteira se o banco divergir do snapshot) =====
DO $$ DECLARE r record; v text[]; BEGIN
  -- 0.1 colunas: tabela, coluna, tipo, nulo, default
  FOR r IN SELECT * FROM (VALUES
    ('businesses','user_id','uuid','NO',NULL),('businesses','access_code','text','YES',NULL),
    ('businesses','require_staff_approval','boolean','NO','false'),('businesses','name','text','NO','''''::text'),
    ('business_members','business_id','uuid','NO',NULL),('business_members','user_id','uuid','YES',NULL),
    ('business_members','member_role','text','NO','''staff''::text'),('business_members','custom_role_id','uuid','YES',NULL),
    ('business_members','email','text','NO','''''::text'),('business_members','full_name','text','NO','''''::text'),
    ('business_members','phone','text','NO','''''::text'),('business_members','avatar_url','text','NO','''''::text'),
    ('business_members','status','text','NO','''ativo''::text'),
    ('staff_members','user_id','uuid','NO',NULL),('staff_members','business_id','uuid','YES',NULL),
    ('staff_members','member_id','uuid','YES',NULL),('staff_members','name','text','NO',NULL),
    ('staff_members','role','text','NO','''Profissional''::text'),('staff_members','email','text','NO','''''::text'),
    ('staff_members','phone','text','NO','''''::text'),('staff_members','avatar_url','text','NO','''''::text'),
    ('staff_members','status','text','NO','''ativo''::text'),('staff_members','is_available','boolean','NO','true'),
    ('custom_roles','business_id','uuid','NO',NULL),('custom_roles','name','text','NO',NULL),
    ('custom_roles','description','text','NO','''''::text'),('custom_roles','permissions','jsonb','NO','''{}''::jsonb'),
    ('custom_roles','is_system','boolean','NO','false'),
    ('appointments','business_id','uuid','YES',NULL),('appointments','staff_id','uuid','YES',NULL),
    ('appointments','client_id','uuid','NO',NULL),('appointments','service_id','uuid','YES',NULL),
    ('appointments','user_id','uuid','NO',NULL),
    ('time_blocks','staff_id','uuid','YES',NULL),('time_blocks','user_id','uuid','NO',NULL),
    ('clients','user_id','uuid','NO',NULL),('clients','name','text','NO',NULL),('services','user_id','uuid','NO',NULL),
    ('availability_requests','business_id','uuid','NO',NULL),('availability_requests','requester_user_id','uuid','NO',NULL),
    ('availability_requests','staff_id','uuid','NO',NULL),('availability_requests','request_type','text','NO','''folga''::text'),
    ('availability_requests','start_date','date','NO',NULL),('availability_requests','end_date','date','NO',NULL),
    ('availability_requests','reason','text','NO','''''::text'),('availability_requests','status','text','NO','''pendente''::text'),
    ('availability_requests','reviewed_by','uuid','YES',NULL),
    ('availability_requests','reviewed_at','timestamp with time zone','YES',NULL),
    ('availability_requests','expires_at','timestamp with time zone','NO','(now() + ''7 days''::interval)'),
    ('profiles','full_name','text','NO','''''::text')) x(t,c,ty,nl,df)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
       AND table_name=r.t AND column_name=r.c AND data_type=r.ty AND is_nullable=r.nl
       AND column_default IS NOT DISTINCT FROM r.df)
    THEN RAISE EXCEPTION 'M0: coluna divergente %.%', r.t, r.c; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
     AND ((table_name IN ('clients','services','time_blocks') AND column_name='business_id')
       OR (table_name='time_blocks' AND column_name='scope')))
  THEN RAISE EXCEPTION 'M0: coluna de M1 já existe'; END IF;

  -- 0.2 constraints atuais das tabelas tocadas (conjunto exato)
  SELECT array_agg(conrelid::regclass::text||':'||conname ORDER BY 1) INTO v FROM pg_constraint
   WHERE connamespace='public'::regnamespace AND conrelid::regclass::text IN
     ('business_members','staff_members','custom_roles','availability_requests','clients','services','time_blocks','appointments');
  IF NOT (v @> ARRAY['appointments:appointments_business_id_fkey','appointments:appointments_client_id_fkey',
    'appointments:appointments_pkey','appointments:appointments_service_id_fkey','appointments:appointments_staff_id_fkey',
    'appointments:appointments_status_check','availability_requests:availability_requests_business_id_fkey',
    'availability_requests:availability_requests_pkey','availability_requests:availability_requests_staff_id_fkey',
    'business_members:business_members_business_id_fkey','business_members:business_members_custom_role_id_fkey',
    'business_members:business_members_pkey','business_members:business_members_user_id_fkey',
    'clients:clients_pkey','custom_roles:custom_roles_business_id_fkey','custom_roles:custom_roles_pkey',
    'services:services_pkey','staff_members:staff_members_business_id_fkey','staff_members:staff_members_member_id_fkey',
    'staff_members:staff_members_pkey','time_blocks:time_blocks_block_type_check','time_blocks:time_blocks_pkey',
    'time_blocks:time_blocks_staff_id_fkey'] AND cardinality(v)=23)
  THEN RAISE EXCEPTION 'M0: constraints divergentes: %', v; END IF;

  -- 0.3 índices que M1 cria não podem existir; índices de código existentes
  IF EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname IN
     ('bm_biz_user_uq','bm_biz_email_uq','sm_member_uq','sm_user_biz_uq','clients_business_idx','services_business_idx',
      'time_blocks_business_idx','appointments_business_idx','appointments_staff_idx'))
  OR NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='businesses_access_code_idx')
  OR NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='businesses_user_id_key')
  THEN RAISE EXCEPTION 'M0: índices divergentes'; END IF;

  -- 0.4 funções e triggers
  SELECT array_agg(proname::text) INTO v FROM pg_proc WHERE pronamespace='public'::regnamespace;
  IF NOT (v @> ARRAY['generate_business_code','handle_new_user_profile','has_business_permission',
                'is_business_member','is_business_owner','validate_business_access_code'] AND cardinality(v)=6)
  THEN RAISE EXCEPTION 'M0: funções divergentes: %', v; END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
             WHERE NOT t.tgisinternal AND c.relnamespace='public'::regnamespace)
  OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='on_auth_user_created_profile' AND tgrelid='auth.users'::regclass)
  THEN RAISE EXCEPTION 'M0: triggers divergentes'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND NOT relrowsecurity)
  THEN RAISE EXCEPTION 'M0: tabela sem RLS'; END IF;

  -- 0.5 dados
  IF EXISTS (SELECT 1 FROM public.custom_roles WHERE jsonb_typeof(permissions)<>'object'
     OR EXISTS (SELECT 1 FROM jsonb_each(permissions) e WHERE jsonb_typeof(e.value)<>'boolean'
        OR e.key NOT IN ('view_agenda','edit_agenda','manage_staff','manage_clients','manage_services',
                         'view_reports','manage_settings','view_finances')))
  THEN RAISE EXCEPTION 'M0: permissions com formato inesperado'; END IF;
  IF EXISTS (SELECT 1 FROM public.custom_roles WHERE COALESCE((permissions->>'edit_agenda')::boolean,false)
             AND NOT (is_system AND name IN ('Gerente','Recepcionista')))
  THEN RAISE EXCEPTION 'M0: cargo inesperado com edit_agenda'; END IF;
  IF EXISTS (SELECT 1 FROM public.businesses WHERE access_code IS NOT NULL AND access_code !~ '^AGD-[A-HJ-NP-Z2-9]{6}$')
  OR EXISTS (SELECT 1 FROM public.businesses WHERE access_code IS NOT NULL GROUP BY upper(access_code) HAVING count(*)>1)
  THEN RAISE EXCEPTION 'M0: códigos fora do padrão ou repetidos'; END IF;
  IF EXISTS (SELECT 1 FROM public.business_members WHERE status NOT IN ('ativo','pendente') OR member_role NOT IN ('owner','staff'))
  OR EXISTS (SELECT 1 FROM public.staff_members WHERE status NOT IN ('ativo','pendente'))
  OR EXISTS (SELECT 1 FROM public.availability_requests)
  THEN RAISE EXCEPTION 'M0: estados divergentes'; END IF;
  IF EXISTS (SELECT 1 FROM public.business_members WHERE user_id IS NOT NULL GROUP BY business_id,user_id HAVING count(*)>1)
  OR EXISTS (SELECT 1 FROM public.staff_members WHERE member_id IS NOT NULL GROUP BY member_id HAVING count(*)>1)
  OR (SELECT count(*) FROM (SELECT 1 FROM public.business_members GROUP BY business_id,lower(email) HAVING count(*)>1) d) <> 1
  OR EXISTS (SELECT 1 FROM public.business_members WHERE id IN
     ('c3a06dde-9ecf-4312-9246-575c80161833','5eb0d81a-6c90-4d39-acae-84d342525ac4') AND (user_id IS NOT NULL OR status<>'pendente'))
  THEN RAISE EXCEPTION 'M0: duplicidades divergentes'; END IF;
  IF (SELECT count(*) FROM public.business_members WHERE status='ativo' AND user_id IS NULL AND member_role='staff') <> 1
  THEN RAISE EXCEPTION 'M0: membros ativos sem conta divergentes'; END IF;
  IF EXISTS (SELECT 1 FROM public.staff_members s JOIN public.businesses b ON b.id=s.business_id WHERE s.user_id<>b.user_id)
  OR EXISTS (SELECT 1 FROM public.staff_members s JOIN public.business_members m ON m.id=s.member_id WHERE m.user_id IS NOT NULL)
  THEN RAISE EXCEPTION 'M0: staff_members.user_id divergente do snapshot'; END IF;

  -- 0.6 órfãos idênticos ao snapshot
  IF (SELECT md5((to_jsonb(a)-'business_id')::text) FROM public.appointments a WHERE id='894c16ad-c9db-42c1-8f8a-1d17dc371e93') IS DISTINCT FROM '3b44880bf128dc4dca291ed192b1476b'
  OR (SELECT md5((to_jsonb(c)-'business_id')::text) FROM public.clients c WHERE id='8b719dff-7553-492d-aa36-14bd31e5c112') IS DISTINCT FROM 'dc7d3f065bbb8fbdb9388f7f610221eb'
  OR (SELECT md5((to_jsonb(s)-'business_id')::text) FROM public.services s WHERE id='e0775298-f852-4269-98eb-87cb3cb42ecf') IS DISTINCT FROM '5ce7dea35944de816a20a4af4a197971'
  OR EXISTS (SELECT 1 FROM public.appointments WHERE id='894c16ad-c9db-42c1-8f8a-1d17dc371e93' AND business_id IS NOT NULL)
  THEN RAISE EXCEPTION 'M0: órfãos divergentes do snapshot'; END IF;
END $$;

-- ===== 1. duplicidade: mantém o vínculo mais antigo; o outro e seu profissional são desativados =====
CREATE TEMP TABLE _dup ON COMMIT DROP AS
  SELECT id, row_number() OVER (ORDER BY created_at, id) AS rn FROM public.business_members
  WHERE id IN ('c3a06dde-9ecf-4312-9246-575c80161833','5eb0d81a-6c90-4d39-acae-84d342525ac4');
UPDATE public.business_members SET status='removido', updated_at=now() WHERE id IN (SELECT id FROM _dup WHERE rn>1);
UPDATE public.staff_members SET status='inativo', is_available=false WHERE member_id IN (SELECT id FROM _dup WHERE rn>1);

-- ===== 2. membro "ativo" sem conta vira convite pendente (ativo exige conta) =====
UPDATE public.staff_members SET status='pendente'
 WHERE member_id IN (SELECT id FROM public.business_members WHERE status='ativo' AND user_id IS NULL AND member_role='staff');
UPDATE public.business_members SET status='pendente', updated_at=now()
 WHERE status='ativo' AND user_id IS NULL AND member_role='staff';

-- ===== 3. estados válidos e defaults seguros =====
ALTER TABLE public.business_members
  ADD CONSTRAINT business_members_status_chk
    CHECK (status IN ('pendente','aguardando_aprovacao','solicitado','ativo','recusado','removido')),
  ADD CONSTRAINT business_members_role_chk CHECK (member_role IN ('owner','staff')),
  ADD CONSTRAINT business_members_account_chk
    CHECK (status NOT IN ('ativo','aguardando_aprovacao','solicitado') OR user_id IS NOT NULL);
ALTER TABLE public.business_members ALTER COLUMN status SET DEFAULT 'pendente';
ALTER TABLE public.staff_members
  ADD CONSTRAINT staff_members_status_chk CHECK (status IN ('pendente','ativo','inativo'));
ALTER TABLE public.staff_members ALTER COLUMN status SET DEFAULT 'pendente';

-- ===== 4. unicidade =====
CREATE UNIQUE INDEX bm_biz_user_uq  ON public.business_members(business_id,user_id) WHERE user_id IS NOT NULL AND status<>'removido';
CREATE UNIQUE INDEX bm_biz_email_uq ON public.business_members(business_id,lower(email)) WHERE status<>'removido';
CREATE UNIQUE INDEX sm_member_uq    ON public.staff_members(member_id) WHERE member_id IS NOT NULL;

-- ===== 5. business_id nas tabelas operacionais (RESTRICT: nada é apagado em cascata) =====
ALTER TABLE public.clients     ADD COLUMN business_id uuid REFERENCES public.businesses(id) ON DELETE RESTRICT;
ALTER TABLE public.services    ADD COLUMN business_id uuid REFERENCES public.businesses(id) ON DELETE RESTRICT;
ALTER TABLE public.time_blocks ADD COLUMN business_id uuid REFERENCES public.businesses(id) ON DELETE RESTRICT,
                               ADD COLUMN scope text NOT NULL DEFAULT 'individual'
                                 CONSTRAINT time_blocks_scope_chk CHECK (scope IN ('empresa','individual'));
CREATE INDEX clients_business_idx      ON public.clients(business_id);
CREATE INDEX services_business_idx     ON public.services(business_id);
CREATE INDEX time_blocks_business_idx  ON public.time_blocks(business_id);
CREATE INDEX appointments_business_idx ON public.appointments(business_id);
CREATE INDEX appointments_staff_idx    ON public.appointments(staff_id);

-- ===== 6. preenchimento determinístico (businesses.user_id é UNIQUE); órfãos excluídos pelos ids =====
UPDATE public.clients c SET business_id=b.id FROM public.businesses b
 WHERE b.user_id=c.user_id AND c.business_id IS NULL AND c.id<>'8b719dff-7553-492d-aa36-14bd31e5c112';
UPDATE public.services s SET business_id=b.id FROM public.businesses b
 WHERE b.user_id=s.user_id AND s.business_id IS NULL AND s.id<>'e0775298-f852-4269-98eb-87cb3cb42ecf';
UPDATE public.appointments a SET business_id=b.id FROM public.businesses b
 WHERE b.user_id=a.user_id AND a.business_id IS NULL AND a.id<>'894c16ad-c9db-42c1-8f8a-1d17dc371e93';
UPDATE public.time_blocks t SET business_id=s.business_id, scope='individual' FROM public.staff_members s
 WHERE t.staff_id=s.id AND t.business_id IS NULL AND s.business_id IS NOT NULL;
UPDATE public.time_blocks t SET business_id=b.id, scope='empresa' FROM public.businesses b
 WHERE t.staff_id IS NULL AND t.business_id IS NULL AND b.user_id=t.user_id;

-- ===== 7. view_all_agenda somente para Gerente e Recepcionista de sistema =====
UPDATE public.custom_roles
   SET permissions = jsonb_build_object('view_agenda',false,'edit_agenda',false,'manage_staff',false,'manage_clients',false,
                       'manage_services',false,'view_reports',false,'manage_settings',false,'view_finances',false)
                     || permissions
                     || jsonb_build_object('view_all_agenda', is_system AND name IN ('Gerente','Recepcionista'));

-- ===== 8. pós-checagem de M1 =====
DO $$ BEGIN
  IF (SELECT md5((to_jsonb(a)-'business_id')::text) FROM public.appointments a WHERE id='894c16ad-c9db-42c1-8f8a-1d17dc371e93') IS DISTINCT FROM '3b44880bf128dc4dca291ed192b1476b'
  OR (SELECT md5((to_jsonb(c)-'business_id')::text) FROM public.clients c WHERE id='8b719dff-7553-492d-aa36-14bd31e5c112') IS DISTINCT FROM 'dc7d3f065bbb8fbdb9388f7f610221eb'
  OR (SELECT md5((to_jsonb(s)-'business_id')::text) FROM public.services s WHERE id='e0775298-f852-4269-98eb-87cb3cb42ecf') IS DISTINCT FROM '5ce7dea35944de816a20a4af4a197971'
  OR EXISTS (SELECT 1 FROM public.appointments WHERE id='894c16ad-c9db-42c1-8f8a-1d17dc371e93' AND business_id IS NOT NULL)
  OR EXISTS (SELECT 1 FROM public.clients  WHERE id='8b719dff-7553-492d-aa36-14bd31e5c112' AND business_id IS NOT NULL)
  OR EXISTS (SELECT 1 FROM public.services WHERE id='e0775298-f852-4269-98eb-87cb3cb42ecf' AND business_id IS NOT NULL)
  THEN RAISE EXCEPTION 'M1: órfão alterado'; END IF;
  IF EXISTS (SELECT 1 FROM public.staff_members s JOIN public.business_members m ON m.id=s.member_id
             WHERE m.status IN ('removido','recusado','pendente') AND s.status='ativo')
  THEN RAISE EXCEPTION 'M1: profissional ativo com vínculo não ativo'; END IF;
  IF EXISTS (SELECT 1 FROM public.clients  WHERE business_id IS NULL AND id<>'8b719dff-7553-492d-aa36-14bd31e5c112')
  OR EXISTS (SELECT 1 FROM public.services WHERE business_id IS NULL AND id<>'e0775298-f852-4269-98eb-87cb3cb42ecf')
  OR EXISTS (SELECT 1 FROM public.appointments WHERE business_id IS NULL AND id<>'894c16ad-c9db-42c1-8f8a-1d17dc371e93')
  OR EXISTS (SELECT 1 FROM public.time_blocks WHERE business_id IS NULL)
  THEN RAISE EXCEPTION 'M1: preenchimento incompleto fora dos órfãos'; END IF;
  IF EXISTS (SELECT 1 FROM public.custom_roles WHERE (SELECT count(*) FROM jsonb_object_keys(permissions)) <> 9
             OR NOT permissions ?& ARRAY['view_agenda','view_all_agenda','edit_agenda','manage_staff','manage_clients',
                                         'manage_services','view_reports','manage_settings','view_finances'])
  THEN RAISE EXCEPTION 'M1: cargo sem as 9 permissões'; END IF;
  IF (SELECT count(*) FROM public.custom_roles WHERE (permissions->>'view_all_agenda')::boolean
        AND NOT (is_system AND name IN ('Gerente','Recepcionista'))) > 0
  THEN RAISE EXCEPTION 'M1: view_all_agenda em cargo indevido'; END IF;
END $$;
```
M1 não altera nenhuma política nem `staff_members.user_id`. O frontend antigo continua funcionando.

### M2 — tentativas, helpers, RPCs, triggers e grants
```sql
-- ===== 2.0 pré-checagem: M1 aplicada e nada de M2 existe =====
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='bm_biz_email_uq')
  OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='time_blocks' AND column_name='scope')
  THEN RAISE EXCEPTION 'M2: M1 não aplicada'; END IF;
  IF to_regclass('public.access_code_attempts') IS NOT NULL
  OR (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace) <> 6
  THEN RAISE EXCEPTION 'M2: objetos já existem'; END IF;
END $$;

-- novas funções nunca recebem EXECUTE automático para PUBLIC/anon
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon;

-- ===== 2.1 registro de tentativas (sem acesso para usuários) =====
CREATE TABLE public.access_code_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  result text NOT NULL CHECK (result IN ('ok','falha','bloqueado')),
  attempted_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.access_code_attempts TO service_role;
REVOKE ALL ON public.access_code_attempts FROM PUBLIC, anon, authenticated;
ALTER TABLE public.access_code_attempts ENABLE ROW LEVEL SECURITY;   -- sem políticas: bloqueado
CREATE INDEX access_code_attempts_user_idx ON public.access_code_attempts(user_id, attempted_at DESC);

-- ===== 2.2 helpers (sempre auth.uid(); nenhum recebe UID) =====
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
CREATE FUNCTION public._permission_keys() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
  SELECT ARRAY['view_agenda','view_all_agenda','edit_agenda','manage_staff','manage_clients',
               'manage_services','view_reports','manage_settings','view_finances']
$$;
CREATE FUNCTION public.my_has_perm(_biz uuid, _perm text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT _perm = ANY (public._permission_keys())
  AND (public.my_is_owner(_biz) OR EXISTS (
    SELECT 1 FROM public.business_members bm
    JOIN public.custom_roles cr ON cr.id=bm.custom_role_id AND cr.business_id=bm.business_id
    WHERE bm.business_id=_biz AND bm.user_id=auth.uid() AND bm.status='ativo'
      AND COALESCE((cr.permissions->>_perm)::boolean,false)))
$$;
-- profissional da conta: staff.user_id e member.user_id precisam ser a conta, ambos ativos
CREATE FUNCTION public.my_staff_id(_biz uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT s.id FROM public.staff_members s JOIN public.business_members bm ON bm.id=s.member_id
  WHERE s.business_id=_biz AND bm.business_id=_biz AND s.user_id=auth.uid() AND bm.user_id=auth.uid()
    AND bm.status='ativo' AND s.status='ativo'
  LIMIT 1
$$;
-- regra única de visibilidade da agenda (usada pela RLS e pelas RPCs)
CREATE FUNCTION public.my_can_see_staff_agenda(_biz uuid, _staff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT public.my_has_perm(_biz,'view_all_agenda')
      OR (_staff IS NOT NULL AND public.my_has_perm(_biz,'view_agenda') AND _staff = public.my_staff_id(_biz))
$$;
CREATE FUNCTION public.my_client_in_business(_client uuid, _biz uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT public.my_is_member(_biz) AND EXISTS (SELECT 1 FROM public.clients WHERE id=_client AND business_id=_biz)
$$;

-- ===== 2.3 helpers internos (sem EXECUTE para usuários) =====
-- cargo concede alguma permissão que a conta não tem nesta empresa?
CREATE FUNCTION public._role_exceeds_mine(_role uuid, _biz uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.custom_roles r, jsonb_each_text(r.permissions) e
                 WHERE r.id=_role AND r.business_id=_biz AND e.value='true' AND NOT public.my_has_perm(_biz, e.key))
$$;
-- a conta pode administrar este membro? (nunca a si, nunca o Owner, nunca alguém acima)
CREATE FUNCTION public._can_manage_member(_member public.business_members) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT public.my_has_perm(_member.business_id,'manage_staff')
     AND _member.member_role <> 'owner'
     AND _member.user_id IS DISTINCT FROM auth.uid()
     AND (public.my_is_owner(_member.business_id)
          OR _member.custom_role_id IS NULL
          OR NOT public._role_exceeds_mine(_member.custom_role_id, _member.business_id))
$$;
CREATE FUNCTION public._require_confirmed() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_email text; v_conf timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'não autenticado' USING ERRCODE='42501'; END IF;
  SELECT lower(email), email_confirmed_at INTO v_email, v_conf FROM auth.users WHERE id=auth.uid();
  IF v_conf IS NULL OR v_email IS NULL THEN RETURN NULL; END IF;
  RETURN v_email;
END $$;
-- retorna: business_id | NULL (código não confere) | sentinela de bloqueio
CREATE FUNCTION public._check_code(_code text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_biz uuid; v_f15 int; v_f24 int;
        v_code text := upper(trim(COALESCE(_code,'')));
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'não autenticado' USING ERRCODE='42501'; END IF;
  -- serializa as chamadas da mesma conta até o COMMIT/ROLLBACK da RPC
  PERFORM pg_advisory_xact_lock(hashtextextended('agd_code:'||v_uid::text, 0));
  SELECT count(*) FILTER (WHERE attempted_at > now()-interval '15 minutes'),
         count(*) FILTER (WHERE attempted_at > now()-interval '24 hours')
    INTO v_f15, v_f24
    FROM public.access_code_attempts WHERE user_id=v_uid AND result='falha';
  IF v_f15 >= 5 OR v_f24 >= 20 THEN
    INSERT INTO public.access_code_attempts(user_id,result) VALUES (v_uid,'bloqueado');
    RETURN '00000000-0000-0000-0000-000000000000';
  END IF;
  IF length(v_code) <= 20 AND v_code ~ '^AGD-[A-HJ-NP-Z2-9]{6}$' THEN   -- mesmo alfabeto de generate_business_code
    SELECT id INTO v_biz FROM public.businesses WHERE upper(access_code)=v_code;
  END IF;
  INSERT INTO public.access_code_attempts(user_id,result) VALUES (v_uid, CASE WHEN v_biz IS NULL THEN 'falha' ELSE 'ok' END);
  RETURN v_biz;
END $$;

-- ===== 2.4 Owner =====
CREATE FUNCTION public.create_owner_business(_name text, _phone text, _category text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_email text; v_full text; v_biz uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'não autenticado' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('agd_owner:'||v_uid::text, 0));
  SELECT id INTO v_biz FROM public.businesses WHERE user_id=v_uid;
  IF v_biz IS NOT NULL THEN RETURN v_biz; END IF;
  IF length(trim(COALESCE(_name,''))) NOT BETWEEN 1 AND 120 OR length(COALESCE(_phone,''))>30
     OR length(COALESCE(_category,''))>60 THEN RAISE EXCEPTION 'dados inválidos'; END IF;
  SELECT email INTO v_email FROM auth.users WHERE id=v_uid;
  SELECT full_name INTO v_full FROM public.profiles WHERE id=v_uid;
  INSERT INTO public.businesses(user_id,name,phone,category,slug,access_code)
  VALUES (v_uid, trim(_name), COALESCE(trim(_phone),''), COALESCE(trim(_category),''),
          COALESCE(NULLIF(trim(both '-' from lower(regexp_replace(trim(_name),'[^a-zA-Z0-9]+','-','g'))),''),'empresa')
            ||'-'||substr(md5(gen_random_uuid()::text),1,6),
          public.generate_business_code())
  RETURNING id INTO v_biz;
  INSERT INTO public.business_members(business_id,user_id,member_role,email,full_name,status)
  VALUES (v_biz, v_uid, 'owner', COALESCE(lower(v_email),''), COALESCE(v_full,''), 'ativo');
  INSERT INTO public.custom_roles(business_id,name,description,permissions,is_system) VALUES
   (v_biz,'Gerente','Acesso amplo à operação, equipe e relatórios.',
    '{"view_agenda":true,"view_all_agenda":true,"edit_agenda":true,"manage_staff":true,"manage_clients":true,"manage_services":true,"view_reports":true,"manage_settings":false,"view_finances":true}',true),
   (v_biz,'Recepcionista','Gerencia agendamentos e cadastro de clientes.',
    '{"view_agenda":true,"view_all_agenda":true,"edit_agenda":true,"manage_staff":false,"manage_clients":true,"manage_services":false,"view_reports":false,"manage_settings":false,"view_finances":false}',true),
   (v_biz,'Profissional','Acompanha a própria agenda e conclui atendimentos.',
    '{"view_agenda":true,"view_all_agenda":false,"edit_agenda":false,"manage_staff":false,"manage_clients":false,"manage_services":false,"view_reports":false,"manage_settings":false,"view_finances":false}',true);
  RETURN v_biz;
END $$;

-- ===== 2.5 convite pelo Owner/Gerente =====
CREATE FUNCTION public.invite_business_member(_biz uuid, _email text, _name text, _phone text, _role uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_email text := lower(trim(COALESCE(_email,''))); v_m uuid;
BEGIN
  IF NOT public.my_has_perm(_biz,'manage_staff') THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(v_email)>255 THEN RAISE EXCEPTION 'e-mail inválido'; END IF;
  IF length(trim(COALESCE(_name,''))) NOT BETWEEN 1 AND 120 OR length(COALESCE(_phone,''))>30
  THEN RAISE EXCEPTION 'dados inválidos'; END IF;
  IF _role IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.custom_roles WHERE id=_role AND business_id=_biz)
  THEN RAISE EXCEPTION 'cargo inválido'; END IF;
  IF _role IS NOT NULL AND NOT public.my_is_owner(_biz) AND public._role_exceeds_mine(_role,_biz)
  THEN RAISE EXCEPTION 'cargo acima das suas permissões' USING ERRCODE='42501'; END IF;
  INSERT INTO public.business_members(business_id,email,full_name,phone,custom_role_id,member_role,status,user_id)
  VALUES (_biz, v_email, trim(_name), COALESCE(trim(_phone),''), _role, 'staff', 'pendente', NULL)
  RETURNING id INTO v_m;
  -- profissional sem conta até a reivindicação
  INSERT INTO public.staff_members(user_id,business_id,member_id,name,email,phone,status)
  VALUES (NULL, _biz, v_m, trim(_name), v_email, COALESCE(trim(_phone),''), 'pendente');
  RETURN v_m;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'já existe convite ou vínculo para este e-mail';
END $$;

-- ===== 2.6 staff_members.user_id passa a aceitar NULL (convite sem conta) =====
-- os valores atuais (dono) só são corrigidos em M3, junto com a troca das políticas
ALTER TABLE public.staff_members ALTER COLUMN user_id DROP NOT NULL;
-- política temporária e segura para o Owner enxergar convites sem conta até M3
CREATE POLICY stf_owner_tmp ON public.staff_members FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = staff_members.business_id AND b.user_id = auth.uid()));

-- ===== 2.7 reivindicação do convite =====
-- retorna {"status": ativo | aguardando_aprovacao | nao_encontrado | bloqueado_temporariamente | email_nao_confirmado}
CREATE FUNCTION public.claim_staff_invite(_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_email text; v_biz uuid; b public.businesses;
        m public.business_members; v_status text; v_staff uuid;
BEGIN
  v_email := public._require_confirmed();
  IF v_email IS NULL THEN RETURN jsonb_build_object('status','email_nao_confirmado'); END IF;
  v_biz := public._check_code(_code);
  IF v_biz = '00000000-0000-0000-0000-000000000000' THEN RETURN jsonb_build_object('status','bloqueado_temporariamente'); END IF;
  IF v_biz IS NULL THEN RETURN jsonb_build_object('status','nao_encontrado'); END IF;
  SELECT * INTO b FROM public.businesses WHERE id=v_biz;
  IF b.user_id = v_uid THEN RETURN jsonb_build_object('status','nao_encontrado'); END IF;   -- dono não vira funcionário

  -- recusado/removido: só volta por reinvite
  IF EXISTS (SELECT 1 FROM public.business_members WHERE business_id=v_biz
             AND (user_id=v_uid OR lower(email)=v_email) AND status IN ('removido','recusado'))
  THEN RETURN jsonb_build_object('status','nao_encontrado'); END IF;

  -- já vinculado: idempotente
  SELECT * INTO m FROM public.business_members
   WHERE business_id=v_biz AND user_id=v_uid AND status IN ('ativo','aguardando_aprovacao');
  IF FOUND THEN RETURN jsonb_build_object('status',m.status); END IF;

  -- convite do destinatário; a trava faz a segunda conta simultânea esperar e não encontrá-lo
  SELECT * INTO m FROM public.business_members
   WHERE business_id=v_biz AND lower(email)=v_email AND user_id IS NULL AND status='pendente' AND member_role='staff'
   FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','nao_encontrado'); END IF;

  v_status := CASE WHEN b.require_staff_approval THEN 'aguardando_aprovacao' ELSE 'ativo' END;
  UPDATE public.business_members SET user_id=v_uid, status=v_status, updated_at=now() WHERE id=m.id;

  -- profissional: o do convite; senão um sem vínculo com o mesmo e-mail; senão cria
  SELECT id INTO v_staff FROM public.staff_members
   WHERE business_id=v_biz AND (member_id=m.id OR (member_id IS NULL AND user_id IS NULL AND lower(email)=v_email))
   ORDER BY (member_id IS NOT DISTINCT FROM m.id) DESC, created_at LIMIT 1 FOR UPDATE;
  IF v_staff IS NULL THEN
    INSERT INTO public.staff_members(user_id,business_id,member_id,name,email,phone,status)
    VALUES (v_uid, v_biz, m.id, m.full_name, v_email, m.phone, CASE WHEN v_status='ativo' THEN 'ativo' ELSE 'pendente' END);
  ELSE
    UPDATE public.staff_members SET member_id=m.id, user_id=v_uid,
           status=CASE WHEN v_status='ativo' THEN 'ativo' ELSE 'pendente' END
     WHERE id=v_staff;
  END IF;
  RETURN jsonb_build_object('status',v_status);
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('status','nao_encontrado');
END $$;

-- ===== 2.8 pedido de entrada (código válido sem convite) =====
-- retorna {"status": enviado | bloqueado_temporariamente | email_nao_confirmado}; "enviado" também para código inválido
CREATE FUNCTION public.request_business_join(_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_email text; v_biz uuid; v_name text;
BEGIN
  v_email := public._require_confirmed();
  IF v_email IS NULL THEN RETURN jsonb_build_object('status','email_nao_confirmado'); END IF;
  v_biz := public._check_code(_code);
  IF v_biz = '00000000-0000-0000-0000-000000000000' THEN RETURN jsonb_build_object('status','bloqueado_temporariamente'); END IF;
  IF v_biz IS NULL THEN RETURN jsonb_build_object('status','enviado'); END IF;
  IF EXISTS (SELECT 1 FROM public.businesses WHERE id=v_biz AND user_id=v_uid)
  OR EXISTS (SELECT 1 FROM public.business_members WHERE business_id=v_biz AND (user_id=v_uid OR lower(email)=v_email))
  THEN RETURN jsonb_build_object('status','enviado'); END IF;   -- nada muda; resposta uniforme
  SELECT full_name INTO v_name FROM public.profiles WHERE id=v_uid;
  INSERT INTO public.business_members(business_id,user_id,email,full_name,member_role,status)
  VALUES (v_biz, v_uid, v_email, COALESCE(v_name,''), 'staff', 'solicitado');
  RETURN jsonb_build_object('status','enviado');
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('status','enviado');
END $$;

-- ===== 2.9 análise de pedido / aprovação pendente =====
CREATE FUNCTION public.review_business_member(_member uuid, _approve boolean, _role uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE m public.business_members; v_staff uuid;
BEGIN
  SELECT * INTO m FROM public.business_members WHERE id=_member FOR UPDATE;
  IF NOT FOUND OR NOT public._can_manage_member(m) THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  IF m.status NOT IN ('solicitado','aguardando_aprovacao') THEN RAISE EXCEPTION 'pedido já analisado'; END IF;
  IF NOT _approve THEN
    UPDATE public.business_members SET status='recusado', updated_at=now() WHERE id=_member;
    UPDATE public.staff_members SET status='inativo', is_available=false WHERE member_id=_member;
    RETURN 'recusado';
  END IF;
  IF _role IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.custom_roles WHERE id=_role AND business_id=m.business_id)
  THEN RAISE EXCEPTION 'cargo inválido'; END IF;
  IF COALESCE(_role, m.custom_role_id) IS NOT NULL AND NOT public.my_is_owner(m.business_id)
     AND public._role_exceeds_mine(COALESCE(_role, m.custom_role_id), m.business_id)
  THEN RAISE EXCEPTION 'cargo acima das suas permissões' USING ERRCODE='42501'; END IF;
  UPDATE public.business_members SET status='ativo', custom_role_id=COALESCE(_role,custom_role_id), updated_at=now()
   WHERE id=_member;
  SELECT id INTO v_staff FROM public.staff_members WHERE member_id=_member FOR UPDATE;
  IF v_staff IS NULL THEN
    INSERT INTO public.staff_members(user_id,business_id,member_id,name,email,phone,status)
    VALUES (m.user_id, m.business_id, _member, m.full_name, m.email, m.phone, 'ativo');
  ELSE
    UPDATE public.staff_members SET user_id=m.user_id, status='ativo' WHERE id=v_staff;
  END IF;
  RETURN 'ativo';
END $$;

-- ===== 2.10 edição de membro (só nome, telefone, cargo) =====
CREATE FUNCTION public.update_business_member(_member uuid, _name text, _phone text, _role uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE m public.business_members;
BEGIN
  SELECT * INTO m FROM public.business_members WHERE id=_member FOR UPDATE;
  IF NOT FOUND OR NOT public._can_manage_member(m) OR m.status IN ('removido','recusado')
  THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  IF length(trim(COALESCE(_name,''))) NOT BETWEEN 1 AND 120 OR length(COALESCE(_phone,''))>30
  THEN RAISE EXCEPTION 'dados inválidos'; END IF;
  IF _role IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.custom_roles WHERE id=_role AND business_id=m.business_id)
  THEN RAISE EXCEPTION 'cargo inválido'; END IF;
  IF _role IS NOT NULL AND NOT public.my_is_owner(m.business_id) AND public._role_exceeds_mine(_role, m.business_id)
  THEN RAISE EXCEPTION 'cargo acima das suas permissões' USING ERRCODE='42501'; END IF;
  UPDATE public.business_members SET full_name=trim(_name), phone=COALESCE(trim(_phone),''),
         custom_role_id=_role, updated_at=now() WHERE id=_member;
  UPDATE public.staff_members SET name=trim(_name), phone=COALESCE(trim(_phone),'') WHERE member_id=_member;
END $$;

-- ===== 2.11 remoção e novo convite =====
CREATE FUNCTION public.remove_business_member(_member uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE m public.business_members;
BEGIN
  SELECT * INTO m FROM public.business_members WHERE id=_member FOR UPDATE;
  IF NOT FOUND OR NOT public._can_manage_member(m) THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  IF m.status='removido' THEN RETURN; END IF;
  UPDATE public.business_members SET status='removido', updated_at=now() WHERE id=_member;
  UPDATE public.staff_members SET status='inativo', is_available=false WHERE member_id=_member;
END $$;

CREATE FUNCTION public.reinvite_business_member(_member uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE m public.business_members;
BEGIN
  SELECT * INTO m FROM public.business_members WHERE id=_member FOR UPDATE;
  IF NOT FOUND OR NOT public._can_manage_member(m) THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  IF m.status NOT IN ('removido','recusado') THEN RAISE EXCEPTION 'vínculo não está encerrado'; END IF;
  IF EXISTS (SELECT 1 FROM public.business_members WHERE business_id=m.business_id AND lower(email)=lower(m.email)
             AND id<>m.id AND status<>'removido')
  THEN RAISE EXCEPTION 'já existe outro vínculo para este e-mail'; END IF;
  UPDATE public.business_members SET status='pendente', user_id=NULL, updated_at=now() WHERE id=_member;
  UPDATE public.staff_members SET status='pendente', user_id=NULL, is_available=true WHERE member_id=_member;
END $$;

-- ===== 2.12 leitura mínima =====
-- clientes exatamente dos agendamentos visíveis pela conta; só id e nome
CREATE FUNCTION public.agenda_client_names(_biz uuid) RETURNS TABLE(id uuid, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT c.id, c.name FROM public.clients c
  WHERE c.business_id=_biz
    AND EXISTS (SELECT 1 FROM public.appointments a
                WHERE a.client_id=c.id AND a.business_id=_biz AND public.my_can_see_staff_agenda(_biz, a.staff_id))
$$;
CREATE FUNCTION public.team_directory(_biz uuid)
RETURNS TABLE(member_id uuid, staff_id uuid, full_name text, avatar_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT bm.id, s.id, bm.full_name, bm.avatar_url
  FROM public.business_members bm LEFT JOIN public.staff_members s ON s.member_id=bm.id AND s.status='ativo'
  WHERE bm.business_id=_biz AND bm.status='ativo' AND public.my_is_member(_biz)
$$;

-- ===== 2.13 cargos: trigger de proteção =====
CREATE FUNCTION public._guard_custom_roles() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE k text; v_biz uuid := COALESCE(NEW.business_id, OLD.business_id); v_owner boolean;
BEGIN
  v_owner := public.my_is_owner(v_biz);
  IF TG_OP IN ('INSERT','UPDATE') THEN
    IF jsonb_typeof(NEW.permissions)<>'object' THEN RAISE EXCEPTION 'permissions inválido'; END IF;
    FOR k IN SELECT key FROM jsonb_each(NEW.permissions) LOOP
      IF NOT (k = ANY (public._permission_keys())) OR jsonb_typeof(NEW.permissions->k)<>'boolean'
      THEN RAISE EXCEPTION 'permissão inválida: %', k; END IF;
      IF NOT v_owner AND (NEW.permissions->>k)::boolean AND NOT public.my_has_perm(v_biz,k)
      THEN RAISE EXCEPTION 'não é possível conceder %', k USING ERRCODE='42501'; END IF;
    END LOOP;
    IF NEW.name IS NULL OR NEW.description IS NULL OR NEW.permissions IS NULL
       OR length(trim(NEW.name)) NOT BETWEEN 1 AND 60 OR length(NEW.description) > 300
    THEN RAISE EXCEPTION 'dados inválidos'; END IF;
    -- todas as chaves devem estar presentes (cargo sempre completo)
    IF EXISTS (SELECT 1 FROM unnest(public._permission_keys()) k WHERE NOT NEW.permissions ? k)
    THEN RAISE EXCEPTION 'permissions incompleto'; END IF;
  END IF;
  IF TG_OP='INSERT' AND NEW.is_system AND NOT v_owner THEN
    RAISE EXCEPTION 'cargo de sistema só é criado com a empresa' USING ERRCODE='42501'; END IF;
  IF TG_OP IN ('UPDATE','DELETE') AND NOT v_owner THEN
    IF OLD.is_system THEN RAISE EXCEPTION 'só o proprietário altera cargos de sistema' USING ERRCODE='42501'; END IF;
    -- autopromoção: não pode alterar o cargo que ocupa
    IF EXISTS (SELECT 1 FROM public.business_members WHERE custom_role_id=OLD.id AND user_id=auth.uid() AND status='ativo')
    THEN RAISE EXCEPTION 'não é possível alterar o próprio cargo' USING ERRCODE='42501'; END IF;
    -- não pode mexer em cargo acima das próprias permissões
    IF public._role_exceeds_mine(OLD.id, OLD.business_id)
    THEN RAISE EXCEPTION 'cargo acima das suas permissões' USING ERRCODE='42501'; END IF;
  END IF;
  IF TG_OP='UPDATE' AND (NEW.business_id<>OLD.business_id OR NEW.is_system<>OLD.is_system
                         OR NEW.id<>OLD.id OR NEW.created_at<>OLD.created_at)
  THEN RAISE EXCEPTION 'campos estruturais não podem ser alterados'; END IF;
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

-- ===== 2.14 pedidos de disponibilidade =====
ALTER TABLE public.availability_requests
  ADD CONSTRAINT availability_requests_status_chk CHECK (status IN ('pendente','aprovado','recusado','cancelado','expirado')),
  ADD CONSTRAINT availability_requests_type_chk   CHECK (request_type IN ('folga','ferias','ausencia')),
  ADD CONSTRAINT availability_requests_dates_chk  CHECK (end_date >= start_date),
  ADD CONSTRAINT availability_requests_reason_chk CHECK (length(reason) <= 500),
  ADD CONSTRAINT availability_requests_review_chk CHECK ((status IN ('aprovado','recusado')) = (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL));

-- expira pedidos vencidos da empresa (chamado no início de toda RPC de pedidos)
CREATE FUNCTION public._expire_availability(_biz uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
  UPDATE public.availability_requests SET status='expirado'
   WHERE business_id=_biz AND status='pendente' AND expires_at < now()
$$;

CREATE FUNCTION public.create_availability_request(_biz uuid, _type text, _start date, _end date, _reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_staff uuid; v_id uuid;
BEGIN
  IF public._require_confirmed() IS NULL THEN RAISE EXCEPTION 'confirme seu e-mail' USING ERRCODE='42501'; END IF;
  v_staff := public.my_staff_id(_biz);                       -- exige vínculo e profissional ativos da própria conta
  IF v_staff IS NULL THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  IF _type IS NULL OR _type NOT IN ('folga','ferias','ausencia') THEN RAISE EXCEPTION 'tipo inválido'; END IF;
  IF _start IS NULL OR _end IS NULL OR _end < _start OR _start < current_date OR _end > current_date + 365
  THEN RAISE EXCEPTION 'datas inválidas'; END IF;
  IF length(COALESCE(_reason,'')) > 500 THEN RAISE EXCEPTION 'motivo muito longo'; END IF;
  INSERT INTO public.availability_requests(business_id,staff_id,requester_user_id,request_type,start_date,end_date,reason,status)
  VALUES (_biz, v_staff, auth.uid(), _type, _start, _end, COALESCE(trim(_reason),''), 'pendente')
  RETURNING id INTO v_id;                                   -- expires_at vem do default (now() + 7 dias)
  RETURN v_id;
END $$;

CREATE FUNCTION public.review_availability_request(_id uuid, _approve boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public.availability_requests; v text;
BEGIN
  SELECT * INTO r FROM public.availability_requests WHERE id=_id FOR UPDATE;
  IF NOT FOUND OR NOT public.my_has_perm(r.business_id,'manage_staff') THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  IF r.requester_user_id=auth.uid() AND NOT public.my_is_owner(r.business_id)
  THEN RAISE EXCEPTION 'não é possível analisar o próprio pedido' USING ERRCODE='42501'; END IF;
  IF r.status='pendente' AND r.expires_at < now() THEN
    UPDATE public.availability_requests SET status='expirado' WHERE id=_id;
    RETURN 'expirado';
  END IF;
  IF r.status<>'pendente' THEN RAISE EXCEPTION 'pedido já analisado'; END IF;   -- exceção: nada é alterado
  v := CASE WHEN _approve THEN 'aprovado' ELSE 'recusado' END;
  UPDATE public.availability_requests SET status=v, reviewed_by=auth.uid(), reviewed_at=now() WHERE id=_id;
  RETURN v;
END $$;

CREATE FUNCTION public.cancel_availability_request(_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public.availability_requests;
BEGIN
  SELECT * INTO r FROM public.availability_requests WHERE id=_id FOR UPDATE;
  IF NOT FOUND OR r.requester_user_id<>auth.uid() OR NOT public.my_is_member(r.business_id)
  THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  IF r.status='pendente' AND r.expires_at < now() THEN
    UPDATE public.availability_requests SET status='expirado' WHERE id=_id;
    RETURN 'expirado';
  END IF;
  IF r.status<>'pendente' THEN RAISE EXCEPTION 'pedido já analisado'; END IF;
  UPDATE public.availability_requests SET status='cancelado' WHERE id=_id;
  RETURN 'cancelado';
END $$;

-- profissional: só os próprios; manage_staff: todos da empresa. reviewed_by só para quem administra.
CREATE FUNCTION public.list_availability_requests(_biz uuid)
RETURNS TABLE(id uuid, staff_id uuid, staff_name text, request_type text, start_date date, end_date date,
              reason text, status text, effective_status text, expires_at timestamptz,
              reviewed_at timestamptz, reviewed_by uuid, is_mine boolean, created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_admin boolean;
BEGIN
  IF NOT public.my_is_member(_biz) THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  v_admin := public.my_has_perm(_biz,'manage_staff');
  PERFORM public._expire_availability(_biz);
  RETURN QUERY
    SELECT r.id, r.staff_id, s.name, r.request_type, r.start_date, r.end_date, r.reason, r.status,
           CASE WHEN r.status='pendente' AND r.expires_at < now() THEN 'expirado' ELSE r.status END,
           r.expires_at, r.reviewed_at,
           CASE WHEN v_admin THEN r.reviewed_by END,
           r.requester_user_id = auth.uid(), r.created_at
      FROM public.availability_requests r JOIN public.staff_members s ON s.id=r.staff_id
     WHERE r.business_id=_biz AND (r.requester_user_id=auth.uid() OR v_admin)
     ORDER BY r.created_at DESC;
END $$;

-- disponibilidade do próprio profissional (somente is_available)
CREATE FUNCTION public.set_my_availability(_biz uuid, _available boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_staff uuid := public.my_staff_id(_biz);
BEGIN
  IF v_staff IS NULL OR _available IS NULL THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE='42501'; END IF;
  UPDATE public.staff_members SET is_available=_available WHERE id=v_staff;
END $$;

-- ===== 2.15 grants individuais =====
REVOKE ALL ON FUNCTION public._role_exceeds_mine(uuid,uuid), public._can_manage_member(public.business_members),
  public._require_confirmed(), public._check_code(text), public._guard_custom_roles(), public._expire_availability(uuid),
  public._permission_keys()
  FROM PUBLIC, anon, authenticated;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'my_is_owner(uuid)','my_is_member(uuid)','my_has_perm(uuid,text)','my_staff_id(uuid)',
    'my_can_see_staff_agenda(uuid,uuid)','my_client_in_business(uuid,uuid)',
    'create_owner_business(text,text,text)','invite_business_member(uuid,text,text,text,uuid)',
    'claim_staff_invite(text)','request_business_join(text)','review_business_member(uuid,boolean,uuid)',
    'update_business_member(uuid,text,text,uuid)','remove_business_member(uuid)','reinvite_business_member(uuid)',
    'agenda_client_names(uuid)','team_directory(uuid)',
    'create_availability_request(uuid,text,date,date,text)','review_availability_request(uuid,boolean)',
    'cancel_availability_request(uuid)','list_availability_requests(uuid)','set_my_availability(uuid,boolean)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;
-- funções antigas: trigger de perfil continua funcionando (trigger executa como dono da função)
REVOKE ALL ON FUNCTION public.handle_new_user_profile() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.generate_business_code() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_business_access_code(text) FROM PUBLIC, anon, authenticated;
-- has_business_permission / is_business_member / is_business_owner: revogados em M3 (políticas antigas ainda os usam)

-- ===== 2.16 pós-checagem de M2 =====
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT p.oid, p.prosecdef, array_to_string(p.proconfig,',') cfg,
                  p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' sig
           FROM pg_proc p WHERE p.pronamespace='public'::regnamespace LOOP
    IF has_function_privilege('anon', r.oid, 'EXECUTE') AND r.sig NOT IN
       ('has_business_permission(_user_id uuid, _business_id uuid, _perm text)',
        'is_business_member(_user_id uuid, _business_id uuid)','is_business_owner(_user_id uuid, _business_id uuid)')
    THEN RAISE EXCEPTION 'M2: anon executa %', r.sig; END IF;
    IF r.prosecdef AND COALESCE(r.cfg,'') NOT LIKE 'search_path=public%' THEN RAISE EXCEPTION 'M2: search_path em %', r.sig; END IF;
  END LOOP;
  IF has_function_privilege('authenticated','public.handle_new_user_profile()','EXECUTE')
  OR has_function_privilege('authenticated','public._check_code(text)','EXECUTE')
  OR has_function_privilege('authenticated','public.validate_business_access_code(text)','EXECUTE')
  OR has_function_privilege('authenticated','public.generate_business_code()','EXECUTE')
  OR has_table_privilege('authenticated','public.access_code_attempts','SELECT,INSERT,UPDATE,DELETE')
  THEN RAISE EXCEPTION 'M2: permissão residual'; END IF;
END $$;
```
Na janela M2→M3, os 3 helpers antigos continuam executáveis, porque as políticas atuais dependem deles. Eles recebem `_user_id` como parâmetro, mas só devolvem sim/não, sem nenhum dado. A troca acontece em M3.

### M3a — fechamento das escritas diretas em business_members (após F verificado)
```sql
DO $$ BEGIN
  IF to_regprocedure('public.claim_staff_invite(text)') IS NULL
  OR to_regprocedure('public.invite_business_member(uuid,text,text,text,uuid)') IS NULL
  THEN RAISE EXCEPTION 'M3a: RPCs substitutas ausentes'; END IF;
END $$;
DROP POLICY "Owners and managers can insert members" ON public.business_members;
DROP POLICY "Owners and managers can update members" ON public.business_members;
DROP POLICY "Owners and managers can delete members" ON public.business_members;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.business_members FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='business_members' AND cmd<>'SELECT')
  OR has_table_privilege('authenticated','public.business_members','INSERT,UPDATE,DELETE')
  OR has_table_privilege('anon','public.business_members','INSERT,UPDATE,DELETE')
  OR has_table_privilege('public','public.business_members','INSERT,UPDATE,DELETE')
  THEN RAISE EXCEPTION 'M3a: escrita direta ainda possível'; END IF;
END $$;
```

### M3 — troca de todas as políticas (uma transação)
```sql
-- ===== 3.0 pré-checagem =====
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='business_members' AND cmd<>'SELECT')
  THEN RAISE EXCEPTION 'M3: M3a não aplicada'; END IF;
  IF to_regprocedure('public.list_availability_requests(uuid)') IS NULL THEN RAISE EXCEPTION 'M3: M2 não aplicada'; END IF;
END $$;

-- ===== 3.1 remoção de TODAS as políticas antigas =====
DROP POLICY "Members can view own membership or business team" ON public.business_members;
DROP POLICY "Users manage own appointments" ON public.appointments;
DROP POLICY "Users manage own clients"      ON public.clients;
DROP POLICY "Users manage own services"     ON public.services;
DROP POLICY "Users manage own staff"        ON public.staff_members;
DROP POLICY stf_owner_tmp                    ON public.staff_members;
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
-- mantidas sem alteração: businesses "Users manage own business", profiles (3), tasks "Users manage own tasks"

-- ===== 3.2 staff_members.user_id = conta do funcionário =====
-- só existe conta se o vínculo tiver conta; caso contrário NULL (nunca a conta do dono)
UPDATE public.staff_members s
   SET user_id = CASE WHEN m.user_id IS NOT NULL AND m.member_role='staff' THEN m.user_id ELSE NULL END
  FROM public.business_members m WHERE m.id = s.member_id;
UPDATE public.staff_members SET user_id = NULL WHERE member_id IS NULL;
COMMENT ON COLUMN public.staff_members.user_id IS 'Conta autenticada do funcionário (igual a business_members.user_id do vínculo); NULL até o convite ser reivindicado';

CREATE FUNCTION public._guard_staff_members() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE m public.business_members; v_owner uuid;
BEGIN
  IF NEW.business_id IS NULL THEN RAISE EXCEPTION 'profissional sem empresa'; END IF;
  SELECT user_id INTO v_owner FROM public.businesses WHERE id=NEW.business_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'empresa inexistente'; END IF;
  IF TG_OP='UPDATE' AND NEW.business_id <> OLD.business_id THEN RAISE EXCEPTION 'empresa não pode mudar'; END IF;
  IF NEW.member_id IS NOT NULL THEN
    SELECT * INTO m FROM public.business_members WHERE id=NEW.member_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'vínculo inexistente'; END IF;
    IF m.business_id <> NEW.business_id THEN RAISE EXCEPTION 'vínculo de outra empresa'; END IF;
    IF m.member_role = 'owner' THEN RAISE EXCEPTION 'vínculo de proprietário não pode ser profissional nesta etapa'; END IF;
  END IF;
  IF NEW.user_id IS NOT NULL THEN
    IF NEW.member_id IS NULL THEN RAISE EXCEPTION 'conta exige vínculo'; END IF;
    IF m.user_id IS DISTINCT FROM NEW.user_id THEN RAISE EXCEPTION 'conta diferente da do vínculo'; END IF;
    IF NEW.user_id = v_owner THEN RAISE EXCEPTION 'conta do proprietário não pode ser profissional'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._guard_staff_members() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER staff_members_guard BEFORE INSERT OR UPDATE ON public.staff_members
  FOR EACH ROW EXECUTE FUNCTION public._guard_staff_members();
CREATE UNIQUE INDEX sm_user_biz_uq ON public.staff_members(business_id, user_id) WHERE user_id IS NOT NULL;

-- ===== 3.3 refaz o preenchimento de linhas criadas entre M1 e F (órfãos excluídos) =====
UPDATE public.clients c SET business_id=b.id FROM public.businesses b
 WHERE b.user_id=c.user_id AND c.business_id IS NULL AND c.id<>'8b719dff-7553-492d-aa36-14bd31e5c112';
UPDATE public.services s SET business_id=b.id FROM public.businesses b
 WHERE b.user_id=s.user_id AND s.business_id IS NULL AND s.id<>'e0775298-f852-4269-98eb-87cb3cb42ecf';
UPDATE public.appointments a SET business_id=b.id FROM public.businesses b
 WHERE b.user_id=a.user_id AND a.business_id IS NULL AND a.id<>'894c16ad-c9db-42c1-8f8a-1d17dc371e93';
UPDATE public.time_blocks t SET business_id=s.business_id, scope='individual' FROM public.staff_members s
 WHERE t.staff_id=s.id AND t.business_id IS NULL;
UPDATE public.time_blocks t SET business_id=b.id, scope='empresa' FROM public.businesses b
 WHERE t.staff_id IS NULL AND t.business_id IS NULL AND b.user_id=t.user_id;

-- ===== 3.4 novas políticas (todas TO authenticated, PERMISSIVE) =====
-- business_members: só leitura; escrita só por RPC
CREATE POLICY bm_select ON public.business_members FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.my_has_perm(business_id,'manage_staff'));
-- businesses (política do dono mantida)
CREATE POLICY biz_member_select ON public.businesses FOR SELECT TO authenticated USING (public.my_is_member(id));
-- clients
CREATE POLICY cli_select ON public.clients FOR SELECT TO authenticated USING (public.my_has_perm(business_id,'manage_clients'));
CREATE POLICY cli_insert ON public.clients FOR INSERT TO authenticated WITH CHECK (public.my_has_perm(business_id,'manage_clients'));
CREATE POLICY cli_update ON public.clients FOR UPDATE TO authenticated
  USING (public.my_has_perm(business_id,'manage_clients')) WITH CHECK (public.my_has_perm(business_id,'manage_clients'));
CREATE POLICY cli_delete ON public.clients FOR DELETE TO authenticated USING (public.my_has_perm(business_id,'manage_clients'));
-- services
CREATE POLICY svc_select ON public.services FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY svc_insert ON public.services FOR INSERT TO authenticated WITH CHECK (public.my_has_perm(business_id,'manage_services'));
CREATE POLICY svc_update ON public.services FOR UPDATE TO authenticated
  USING (public.my_has_perm(business_id,'manage_services')) WITH CHECK (public.my_has_perm(business_id,'manage_services'));
CREATE POLICY svc_delete ON public.services FOR DELETE TO authenticated USING (public.my_has_perm(business_id,'manage_services'));
-- staff_members: leitura pela equipe; alteração de dados descritivos por manage_staff; criação/remoção só por RPC
CREATE POLICY stf_select ON public.staff_members FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY stf_update ON public.staff_members FOR UPDATE TO authenticated
  USING (public.my_has_perm(business_id,'manage_staff')) WITH CHECK (public.my_has_perm(business_id,'manage_staff'));
-- appointments
CREATE POLICY apt_select ON public.appointments FOR SELECT TO authenticated
  USING (public.my_can_see_staff_agenda(business_id, staff_id));
CREATE POLICY apt_insert ON public.appointments FOR INSERT TO authenticated
  WITH CHECK (public.my_has_perm(business_id,'edit_agenda')
    AND public.my_client_in_business(client_id, business_id)
    AND (service_id IS NULL OR EXISTS (SELECT 1 FROM public.services s WHERE s.id=service_id AND s.business_id=appointments.business_id))
    AND (staff_id IS NULL OR EXISTS (SELECT 1 FROM public.staff_members m WHERE m.id=staff_id AND m.business_id=appointments.business_id)));
CREATE POLICY apt_update ON public.appointments FOR UPDATE TO authenticated
  USING (public.my_has_perm(business_id,'edit_agenda'))
  WITH CHECK (public.my_has_perm(business_id,'edit_agenda')
    AND public.my_client_in_business(client_id, business_id)
    AND (service_id IS NULL OR EXISTS (SELECT 1 FROM public.services s WHERE s.id=service_id AND s.business_id=appointments.business_id))
    AND (staff_id IS NULL OR EXISTS (SELECT 1 FROM public.staff_members m WHERE m.id=staff_id AND m.business_id=appointments.business_id)));
CREATE POLICY apt_delete ON public.appointments FOR DELETE TO authenticated USING (public.my_has_perm(business_id,'edit_agenda'));
-- time_blocks
CREATE POLICY tb_select ON public.time_blocks FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY tb_company_write ON public.time_blocks FOR ALL TO authenticated
  USING (scope='empresa' AND public.my_has_perm(business_id,'manage_settings'))
  WITH CHECK (scope='empresa' AND staff_id IS NULL AND public.my_has_perm(business_id,'manage_settings'));
CREATE POLICY tb_individual_write ON public.time_blocks FOR ALL TO authenticated
  USING (scope='individual' AND (staff_id = public.my_staff_id(business_id) OR public.my_has_perm(business_id,'manage_staff')))
  WITH CHECK (scope='individual' AND staff_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.staff_members m WHERE m.id=staff_id AND m.business_id=time_blocks.business_id)
    AND (staff_id = public.my_staff_id(business_id) OR public.my_has_perm(business_id,'manage_staff')));
-- custom_roles (estrutura protegida pelo trigger custom_roles_guard)
CREATE POLICY cr_select ON public.custom_roles FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY cr_insert ON public.custom_roles FOR INSERT TO authenticated
  WITH CHECK (public.my_has_perm(business_id,'manage_staff') AND NOT is_system);
CREATE POLICY cr_update ON public.custom_roles FOR UPDATE TO authenticated
  USING (public.my_has_perm(business_id,'manage_staff')) WITH CHECK (public.my_has_perm(business_id,'manage_staff'));
CREATE POLICY cr_delete ON public.custom_roles FOR DELETE TO authenticated
  USING (public.my_has_perm(business_id,'manage_staff') AND NOT is_system);
-- staff_schedules
CREATE POLICY ss_select ON public.staff_schedules FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY ss_write ON public.staff_schedules FOR ALL TO authenticated
  USING (public.my_has_perm(business_id,'manage_staff'))
  WITH CHECK (public.my_has_perm(business_id,'manage_staff')
    AND EXISTS (SELECT 1 FROM public.staff_members m WHERE m.id=staff_id AND m.business_id=staff_schedules.business_id));
-- staff_services
CREATE POLICY ssv_select ON public.staff_services FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY ssv_write ON public.staff_services FOR ALL TO authenticated
  USING (public.my_has_perm(business_id,'manage_staff'))
  WITH CHECK (public.my_has_perm(business_id,'manage_staff')
    AND EXISTS (SELECT 1 FROM public.staff_members m WHERE m.id=staff_id AND m.business_id=staff_services.business_id)
    AND EXISTS (SELECT 1 FROM public.services s WHERE s.id=service_id AND s.business_id=staff_services.business_id));
-- business_holidays
CREATE POLICY bh_select ON public.business_holidays FOR SELECT TO authenticated USING (public.my_is_member(business_id));
CREATE POLICY bh_write ON public.business_holidays FOR ALL TO authenticated
  USING (public.my_has_perm(business_id,'manage_settings')) WITH CHECK (public.my_has_perm(business_id,'manage_settings'));
-- availability_requests: leitura; criação e transições só por RPC
CREATE POLICY ar_select ON public.availability_requests FOR SELECT TO authenticated
  USING (public.my_is_member(business_id)
         AND (requester_user_id = auth.uid() OR public.my_has_perm(business_id,'manage_staff')));

-- ===== 3.5 privilégios de tabela e coluna =====
REVOKE ALL ON public.business_members, public.appointments, public.clients, public.services, public.staff_members,
  public.time_blocks, public.custom_roles, public.staff_schedules, public.staff_services, public.business_holidays,
  public.availability_requests, public.businesses, public.profiles, public.tasks, public.access_code_attempts
  FROM PUBLIC, anon;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT SELECT ON public.business_members TO authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.business_members FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.appointments, public.clients, public.services, public.time_blocks,
  public.staff_schedules, public.staff_services, public.business_holidays, public.tasks TO authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.staff_members FROM authenticated;
GRANT SELECT ON public.staff_members TO authenticated;
GRANT UPDATE (name, role, is_available, phone, avatar_url) ON public.staff_members TO authenticated;
REVOKE INSERT, UPDATE, TRUNCATE ON public.custom_roles FROM authenticated;
GRANT SELECT, DELETE ON public.custom_roles TO authenticated;
GRANT INSERT (business_id, name, description, permissions) ON public.custom_roles TO authenticated;
GRANT UPDATE (name, description, permissions) ON public.custom_roles TO authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.availability_requests FROM authenticated;
GRANT SELECT ON public.availability_requests TO authenticated;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM authenticated;
-- businesses: sem INSERT/DELETE direto e sem UPDATE de campos estruturais
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.businesses FROM authenticated;
GRANT SELECT ON public.businesses TO authenticated;
GRANT UPDATE (name, address, phone, opening_hours, description, category, buffer_minutes,
              cancellation_hours, require_staff_approval, updated_at) ON public.businesses TO authenticated;
-- a política mantida "Users manage own business" (ALL) passa a valer só para SELECT e para essas colunas


-- ===== 3.6 helpers antigos fora do alcance =====
REVOKE ALL ON FUNCTION public.has_business_permission(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_business_member(uuid,uuid)          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_business_owner(uuid,uuid)           FROM PUBLIC, anon, authenticated;

-- ===== 3.7 pós-checagem completa (qualquer falha desfaz M3 inteira) =====
-- 3.7.1 políticas esperadas: tabela, nome, comando
CREATE TEMP TABLE _exp(t text, n text, cmd text) ON COMMIT DROP;
INSERT INTO _exp VALUES
 ('business_members','bm_select','SELECT'),
 ('businesses','Users manage own business','ALL'),('businesses','biz_member_select','SELECT'),
 ('profiles','Users can insert own profile','INSERT'),('profiles','Users can update own profile','UPDATE'),
 ('profiles','Users can view own profile','SELECT'),('tasks','Users manage own tasks','ALL'),
 ('clients','cli_select','SELECT'),('clients','cli_insert','INSERT'),('clients','cli_update','UPDATE'),('clients','cli_delete','DELETE'),
 ('services','svc_select','SELECT'),('services','svc_insert','INSERT'),('services','svc_update','UPDATE'),('services','svc_delete','DELETE'),
 ('staff_members','stf_select','SELECT'),('staff_members','stf_update','UPDATE'),
 ('appointments','apt_select','SELECT'),('appointments','apt_insert','INSERT'),('appointments','apt_update','UPDATE'),('appointments','apt_delete','DELETE'),
 ('time_blocks','tb_select','SELECT'),('time_blocks','tb_company_write','ALL'),('time_blocks','tb_individual_write','ALL'),
 ('custom_roles','cr_select','SELECT'),('custom_roles','cr_insert','INSERT'),('custom_roles','cr_update','UPDATE'),('custom_roles','cr_delete','DELETE'),
 ('staff_schedules','ss_select','SELECT'),('staff_schedules','ss_write','ALL'),
 ('staff_services','ssv_select','SELECT'),('staff_services','ssv_write','ALL'),
 ('business_holidays','bh_select','SELECT'),('business_holidays','bh_write','ALL'),
 ('availability_requests','ar_select','SELECT');

-- 3.7.2 funções esperadas por assinatura completa e quem pode executá-las
CREATE TEMP TABLE _expf(sig text, auth_exec boolean) ON COMMIT DROP;
INSERT INTO _expf VALUES
 ('generate_business_code()',false),('handle_new_user_profile()',false),
 ('has_business_permission(_user_id uuid, _business_id uuid, _perm text)',false),
 ('is_business_member(_user_id uuid, _business_id uuid)',false),('is_business_owner(_user_id uuid, _business_id uuid)',false),
 ('validate_business_access_code(_code text)',false),
 ('_permission_keys()',false),('_role_exceeds_mine(_role uuid, _biz uuid)',false),
 ('_can_manage_member(_member business_members)',false),('_require_confirmed()',false),('_check_code(_code text)',false),
 ('_guard_custom_roles()',false),('_guard_staff_members()',false),('_expire_availability(_biz uuid)',false),
 ('my_is_owner(_biz uuid)',true),('my_is_member(_biz uuid)',true),('my_has_perm(_biz uuid, _perm text)',true),
 ('my_staff_id(_biz uuid)',true),('my_can_see_staff_agenda(_biz uuid, _staff uuid)',true),
 ('my_client_in_business(_client uuid, _biz uuid)',true),
 ('create_owner_business(_name text, _phone text, _category text)',true),
 ('invite_business_member(_biz uuid, _email text, _name text, _phone text, _role uuid)',true),
 ('claim_staff_invite(_code text)',true),('request_business_join(_code text)',true),
 ('review_business_member(_member uuid, _approve boolean, _role uuid)',true),
 ('update_business_member(_member uuid, _name text, _phone text, _role uuid)',true),
 ('remove_business_member(_member uuid)',true),('reinvite_business_member(_member uuid)',true),
 ('agenda_client_names(_biz uuid)',true),('team_directory(_biz uuid)',true),
 ('create_availability_request(_biz uuid, _type text, _start date, _end date, _reason text)',true),
 ('review_availability_request(_id uuid, _approve boolean)',true),('cancel_availability_request(_id uuid)',true),
 ('list_availability_requests(_biz uuid)',true),('set_my_availability(_biz uuid, _available boolean)',true);

-- 3.7.3 funções que podem aparecer nas expressões das políticas
CREATE TEMP TABLE _allowfn(f text) ON COMMIT DROP;
INSERT INTO _allowfn VALUES ('auth.uid'),('uid'),('my_is_member'),('my_has_perm'),('my_is_owner'),('my_staff_id'),
 ('my_can_see_staff_agenda'),('my_client_in_business');

DO $$ DECLARE r record; e text; t text; c record; fn text; BEGIN
  -- políticas: conjunto exato nos dois sentidos
  FOR r IN SELECT tablename AS t, policyname AS n FROM pg_policies WHERE schemaname='public' EXCEPT SELECT t,n FROM _exp LOOP
    RAISE EXCEPTION 'M3: política não prevista %.%', r.t, r.n; END LOOP;
  FOR r IN SELECT t,n FROM _exp EXCEPT SELECT tablename, policyname FROM pg_policies WHERE schemaname='public' LOOP
    RAISE EXCEPTION 'M3: política ausente %.%', r.t, r.n; END LOOP;
  FOR r IN SELECT p.*, x.cmd AS ecmd FROM pg_policies p JOIN _exp x ON x.t=p.tablename AND x.n=p.policyname WHERE p.schemaname='public' LOOP
    e := concat(r.qual,' ',r.with_check);
    IF r.cmd<>r.ecmd OR r.roles<>ARRAY['authenticated']::name[] OR r.permissive<>'PERMISSIVE'
    THEN RAISE EXCEPTION 'M3: definição divergente em %', r.policyname; END IF;
    IF r.cmd IN ('SELECT','DELETE','UPDATE','ALL') AND r.qual IS NULL THEN RAISE EXCEPTION 'M3: USING ausente em %', r.policyname; END IF;
    IF r.cmd IN ('INSERT','UPDATE','ALL') AND r.with_check IS NULL AND r.cmd='INSERT' THEN RAISE EXCEPTION 'M3: WITH CHECK ausente em %', r.policyname; END IF;
    -- somente funções permitidas nas expressões
    FOR fn IN SELECT (regexp_matches(e, '([a-z_][a-z0-9_\.]*)\(', 'g'))[1] LOOP
      fn := regexp_replace(fn,'^public\.','');
      IF fn NOT IN (SELECT f FROM _allowfn) AND fn NOT IN ('EXISTS','exists','COALESCE','coalesce')
      THEN RAISE EXCEPTION 'M3: função % não permitida em %', fn, r.policyname; END IF;
    END LOOP;
    IF e ~* '(^|\s|\()true(\s|\)|$)' THEN RAISE EXCEPTION 'M3: literal true em %', r.policyname; END IF;
    IF r.tablename NOT IN ('businesses','profiles','tasks','business_members') AND e !~ 'business_id'
    THEN RAISE EXCEPTION 'M3: política sem business_id em %', r.policyname; END IF;
  END LOOP;

  -- RLS
  IF EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND NOT relrowsecurity)
  THEN RAISE EXCEPTION 'M3: tabela sem RLS'; END IF;

  -- ACL direto: nada concedido a PUBLIC (grantee 0) ou anon em tabelas, colunas e funções de public
  IF EXISTS (SELECT 1 FROM pg_class cl, aclexplode(cl.relacl) a
             WHERE cl.relnamespace='public'::regnamespace AND cl.relkind='r'
               AND (a.grantee=0 OR a.grantee='anon'::regrole))
  OR EXISTS (SELECT 1 FROM pg_attribute at JOIN pg_class cl ON cl.oid=at.attrelid, aclexplode(at.attacl) a
             WHERE cl.relnamespace='public'::regnamespace AND (a.grantee=0 OR a.grantee='anon'::regrole))
  OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
             WHERE p.pronamespace='public'::regnamespace AND (a.grantee=0 OR a.grantee='anon'::regrole))
  THEN RAISE EXCEPTION 'M3: privilégio direto para PUBLIC/anon'; END IF;

  -- privilégio efetivo (inclui herança por membership)
  FOR t IN SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' LOOP
    IF has_table_privilege('anon','public.'||quote_ident(t),'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    OR has_table_privilege('public','public.'||quote_ident(t),'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    OR has_any_column_privilege('anon','public.'||quote_ident(t),'SELECT,INSERT,UPDATE,REFERENCES')
    THEN RAISE EXCEPTION 'M3: PUBLIC/anon com acesso efetivo em %', t; END IF;
    IF NOT has_table_privilege('service_role','public.'||quote_ident(t),'SELECT,INSERT,UPDATE,DELETE')
    THEN RAISE EXCEPTION 'M3: service_role sem acesso em %', t; END IF;
    IF has_table_privilege('authenticated','public.'||quote_ident(t),'TRUNCATE')
    THEN RAISE EXCEPTION 'M3: TRUNCATE para authenticated em %', t; END IF;
  END LOOP;

  -- authenticated: matriz exata de escrita por coluna nas tabelas sensíveis
  FOR c IN SELECT * FROM (VALUES
     ('business_members',NULL::text[],NULL::text[]),
     ('availability_requests',NULL,NULL),
     ('access_code_attempts',NULL,NULL),
     ('staff_members',NULL,ARRAY['name','role','is_available','phone','avatar_url']),
     ('custom_roles',ARRAY['business_id','name','description','permissions'],ARRAY['name','description','permissions']),
     ('businesses',NULL,ARRAY['name','address','phone','opening_hours','description','category','buffer_minutes',
                              'cancellation_hours','require_staff_approval','updated_at'])) v(t, ins, upd)
  LOOP
    FOR r IN SELECT attname::text AS col FROM pg_attribute
             WHERE attrelid=('public.'||c.t)::regclass AND attnum>0 AND NOT attisdropped LOOP
      IF has_column_privilege('authenticated','public.'||c.t, r.col,'INSERT') <> (r.col = ANY (COALESCE(c.ins,'{}')))
      THEN RAISE EXCEPTION 'M3: INSERT divergente em %.%', c.t, r.col; END IF;
      IF has_column_privilege('authenticated','public.'||c.t, r.col,'UPDATE') <> (r.col = ANY (COALESCE(c.upd,'{}')))
      THEN RAISE EXCEPTION 'M3: UPDATE divergente em %.%', c.t, r.col; END IF;
    END LOOP;
    IF has_table_privilege('authenticated','public.'||c.t,'DELETE') <> (c.t='custom_roles')
    THEN RAISE EXCEPTION 'M3: DELETE divergente em %', c.t; END IF;
  END LOOP;

  -- funções: conjunto exato por assinatura e EXECUTE efetivo
  FOR r IN SELECT p.oid, p.prosecdef, array_to_string(p.proconfig,',') cfg,
                  p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' sig
           FROM pg_proc p WHERE p.pronamespace='public'::regnamespace LOOP
    IF NOT EXISTS (SELECT 1 FROM _expf WHERE sig=r.sig) THEN RAISE EXCEPTION 'M3: função não prevista %', r.sig; END IF;
    IF has_function_privilege('anon', r.oid,'EXECUTE') OR has_function_privilege('public', r.oid,'EXECUTE')
    THEN RAISE EXCEPTION 'M3: PUBLIC/anon executa %', r.sig; END IF;
    IF has_function_privilege('authenticated', r.oid,'EXECUTE') <> (SELECT auth_exec FROM _expf WHERE sig=r.sig)
    THEN RAISE EXCEPTION 'M3: EXECUTE divergente em %', r.sig; END IF;
    IF r.prosecdef AND COALESCE(r.cfg,'') NOT LIKE 'search_path=public%' THEN RAISE EXCEPTION 'M3: search_path em %', r.sig; END IF;
  END LOOP;
  IF EXISTS (SELECT sig FROM _expf EXCEPT SELECT p.proname||'('||pg_get_function_identity_arguments(p.oid)||')'
             FROM pg_proc p WHERE p.pronamespace='public'::regnamespace)
  THEN RAISE EXCEPTION 'M3: função esperada ausente'; END IF;

  -- triggers em public
  IF (SELECT array_agg(tgname::text ORDER BY tgname) FROM pg_trigger tg JOIN pg_class cl ON cl.oid=tg.tgrelid
      WHERE NOT tg.tgisinternal AND cl.relnamespace='public'::regnamespace) IS DISTINCT FROM ARRAY['custom_roles_guard','staff_members_guard']
  THEN RAISE EXCEPTION 'M3: triggers divergentes'; END IF;

  -- vínculos: nenhum profissional ligado ao dono nem a vínculo owner; conta igual à do vínculo
  IF EXISTS (SELECT 1 FROM public.staff_members s JOIN public.businesses b ON b.id=s.business_id WHERE s.user_id=b.user_id)
  OR EXISTS (SELECT 1 FROM public.staff_members s JOIN public.business_members m ON m.id=s.member_id WHERE m.member_role='owner')
  OR EXISTS (SELECT 1 FROM public.staff_members s JOIN public.business_members m ON m.id=s.member_id
             WHERE s.user_id IS NOT NULL AND s.user_id IS DISTINCT FROM m.user_id)
  OR EXISTS (SELECT 1 FROM public.staff_members s LEFT JOIN public.business_members m ON m.id=s.member_id
             WHERE s.member_id IS NOT NULL AND (m.id IS NULL OR m.business_id<>s.business_id))
  THEN RAISE EXCEPTION 'M3: vínculo funcionário/conta inconsistente'; END IF;

  -- órfãos intactos
  IF (SELECT md5((to_jsonb(a)-'business_id')::text) FROM public.appointments a WHERE id='894c16ad-c9db-42c1-8f8a-1d17dc371e93') IS DISTINCT FROM '3b44880bf128dc4dca291ed192b1476b'
  OR (SELECT md5((to_jsonb(c)-'business_id')::text) FROM public.clients c WHERE id='8b719dff-7553-492d-aa36-14bd31e5c112') IS DISTINCT FROM 'dc7d3f065bbb8fbdb9388f7f610221eb'
  OR (SELECT md5((to_jsonb(s)-'business_id')::text) FROM public.services s WHERE id='e0775298-f852-4269-98eb-87cb3cb42ecf') IS DISTINCT FROM '5ce7dea35944de816a20a4af4a197971'
  OR EXISTS (SELECT 1 FROM public.appointments WHERE id='894c16ad-c9db-42c1-8f8a-1d17dc371e93' AND business_id IS NOT NULL)
  OR EXISTS (SELECT 1 FROM public.clients  WHERE id='8b719dff-7553-492d-aa36-14bd31e5c112' AND business_id IS NOT NULL)
  OR EXISTS (SELECT 1 FROM public.services WHERE id='e0775298-f852-4269-98eb-87cb3cb42ecf' AND business_id IS NOT NULL)
  THEN RAISE EXCEPTION 'M3: órfão alterado'; END IF;
END $$;

-- 3.7.4 checagem FUNCIONAL dentro da migração: cada dono real vê exatamente a própria empresa
--       (usa as contas existentes em businesses.user_id; nada é gravado; auth.users não é tocado)
CREATE TEMP TABLE _truth ON COMMIT DROP AS
  SELECT b.id AS biz, b.user_id AS owner,
    (SELECT count(*) FROM public.appointments  WHERE business_id=b.id) AS apt,
    (SELECT count(*) FROM public.clients       WHERE business_id=b.id) AS cli,
    (SELECT count(*) FROM public.services      WHERE business_id=b.id) AS svc,
    (SELECT count(*) FROM public.staff_members WHERE business_id=b.id) AS stf,
    (SELECT count(*) FROM public.time_blocks   WHERE business_id=b.id) AS tb
  FROM public.businesses b;
CREATE TEMP TABLE _seen(owner uuid, apt bigint, cli bigint, svc bigint, stf bigint, tb bigint,
                        other_biz bigint, orphans bigint) ON COMMIT DROP;
GRANT INSERT ON _seen TO authenticated;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT * FROM _truth LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub',r.owner,'role','authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    INSERT INTO _seen VALUES (r.owner,
      (SELECT count(*) FROM public.appointments), (SELECT count(*) FROM public.clients),
      (SELECT count(*) FROM public.services),     (SELECT count(*) FROM public.staff_members),
      (SELECT count(*) FROM public.time_blocks),
      (SELECT count(*) FROM public.businesses WHERE user_id<>r.owner),
      (SELECT count(*) FROM public.appointments WHERE business_id IS NULL)
        + (SELECT count(*) FROM public.clients WHERE business_id IS NULL)
        + (SELECT count(*) FROM public.services WHERE business_id IS NULL));
    RESET ROLE;
  END LOOP;
  -- conta autenticada sem vínculo: nada visível
  PERFORM set_config('request.jwt.claims', json_build_object('sub',gen_random_uuid(),'role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  IF (SELECT count(*) FROM public.appointments)+(SELECT count(*) FROM public.clients)+(SELECT count(*) FROM public.services)
     +(SELECT count(*) FROM public.staff_members)+(SELECT count(*) FROM public.businesses)+(SELECT count(*) FROM public.business_members)
     +(SELECT count(*) FROM public.custom_roles)+(SELECT count(*) FROM public.time_blocks) <> 0
  THEN RAISE EXCEPTION 'M3: conta sem vínculo enxerga dados'; END IF;
  RESET ROLE;
  -- comparação
  IF EXISTS (SELECT 1 FROM _truth t JOIN _seen s USING (owner)
             WHERE (t.apt,t.cli,t.svc,t.stf,t.tb) IS DISTINCT FROM (s.apt,s.cli,s.svc,s.stf,s.tb)
                OR s.other_biz<>0 OR s.orphans<>0)
  OR (SELECT count(*) FROM _seen) <> (SELECT count(*) FROM _truth)
  THEN RAISE EXCEPTION 'M3: isolamento funcional falhou'; END IF;
END $$;
-- anon: acesso negado (o erro é esperado e capturado)
DO $$ BEGIN
  SET LOCAL ROLE anon;
  BEGIN PERFORM 1 FROM public.appointments LIMIT 1; RAISE EXCEPTION 'M3: anon leu appointments';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
END $$;
```
As funções esperadas estão listadas por assinatura completa em `_expf`; não há verificação por nome nem por contagem.

### M4 — obrigatoriedade de business_id (BLOQUEADA)
```sql
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.appointments  WHERE id='894c16ad-c9db-42c1-8f8a-1d17dc371e93')
  OR EXISTS (SELECT 1 FROM public.clients       WHERE id='8b719dff-7553-492d-aa36-14bd31e5c112')
  OR EXISTS (SELECT 1 FROM public.services      WHERE id='e0775298-f852-4269-98eb-87cb3cb42ecf')
  THEN RAISE EXCEPTION 'M4: órfãos ainda pendentes de decisão'; END IF;
  IF EXISTS (SELECT 1 FROM public.clients       WHERE business_id IS NULL)
  OR EXISTS (SELECT 1 FROM public.services      WHERE business_id IS NULL)
  OR EXISTS (SELECT 1 FROM public.appointments  WHERE business_id IS NULL)
  OR EXISTS (SELECT 1 FROM public.time_blocks   WHERE business_id IS NULL)
  OR EXISTS (SELECT 1 FROM public.staff_members WHERE business_id IS NULL)
  THEN RAISE EXCEPTION 'M4: há linhas sem empresa'; END IF;
END $$;
ALTER TABLE public.clients       ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE public.services      ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE public.appointments  ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE public.time_blocks   ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE public.staff_members ALTER COLUMN business_id SET NOT NULL;
```
Por decisão sua, os 3 órfãos ficam como estão. Eles só ficam visíveis para quem não é de nenhuma empresa — ou seja, para ninguém —, porque todas as políticas exigem `business_id`. M4 aborta enquanto existirem, e uma decisão individual sobre eles será um item separado, que você aprova antes.

## 8. Frontend (F)
- `src/routes/auth.tsx`:
  - Remove os INSERTs em `business_members` e a chamada anônima a `validate_business_access_code`.
  - Owner: o cadastro cria só a conta; a empresa é criada por `create_owner_business` no primeiro acesso.
  - Funcionário: o código fica guardado no navegador apenas até o primeiro acesso.
- `src/routes/_authenticated/route.tsx`:
  - Com código pendente, chama `claim_staff_invite` e mostra uma mensagem por status: ativo, aguardando aprovação, não encontrado (com "Solicitar entrada" → `request_business_join` → "Se o código estiver correto, o responsável receberá seu pedido"), bloqueado temporariamente e e-mail não confirmado.
  - Conta sem vínculo ativo não vê o painel.
- `src/lib/permissions.ts`: inclui `view_all_agenda`; `ensureOwnerBusiness` passa a chamar `create_owner_business`.
- `src/routes/_authenticated/funcionarios.tsx`:
  - Convidar, editar, aprovar/recusar, remover e convidar novamente passam a usar as RPCs.
  - Lista de pedidos; leitura por `business_id`, não por `user_id`.
- `src/routes/_authenticated/configuracoes.tsx`: remove INSERT/DELETE direto de profissionais (vai para Funcionários). Disponibilidade: o próprio profissional usa `set_my_availability`; quem tem `manage_staff` usa o UPDATE de `is_available` permitido por coluna. Dados da empresa: UPDATE só das colunas liberadas (nunca `id`, `user_id`, `slug`, `access_code`).
- Pedidos de folga: telas usam `list_availability_requests`, `create_availability_request`, `cancel_availability_request`, `review_availability_request`; a interface mostra como **Expirado** todo pedido com `effective_status='expirado'`.
- `src/lib/permissions.ts`: `PERMISSION_DEFINITIONS` passa a ter as mesmas 9 chaves de `_permission_keys()`; teste de unidade compara a lista com a do SQL documentada.
- `clientes.tsx`, `servicos.tsx`, `agenda.tsx`, `dashboard.tsx`:
  - Enviam `business_id` em toda criação.
  - Filtram por `business_id`.
  - Agenda e dashboard trocam o embed `clients(name, phone)` por `agenda_client_names`, para não depender de acesso à tabela de clientes.
- `src/test/`: testes da matriz de permissões e do mapeamento de status para mensagens.

## 9. Testes de aceitação
- **SQL:** cada teste roda em transação com `SET LOCAL role authenticated` + `set_config('request.jwt.claims', '{"sub":"<uid>","role":"authenticated"}', true)` e ROLLBACK. Os testes de concorrência usam conexões separadas (psql em paralelo) com COMMIT, sobre dados de teste criados e removidos pelo próprio script.
- **Navegador:** os fluxos principais.
- **Personas:**
  - Empresa A: Owner A, Gerente A, Recepcionista A, Profissionais P1 e P2, pendente A (convite), solicitante S.
  - Empresa B: Owner B.
  - X: membro com `manage_staff` em A e Profissional em B.
  - R: conta recusada em A. D: conta removida de A.

| ID | Cenário | Esperado |
|---|---|---|
| T-REG-1 | Novo Owner se cadastra | perfil criado pelo trigger; `create_owner_business` gera 1 empresa, 1 membro owner, 3 cargos; segunda chamada devolve a mesma empresa |
| T-REG-2 | Login e telas do Owner A após M3 | tudo funcionando; Owner vê agenda inteira |
| T-INV-1 | Convite → claim com o mesmo e-mail confirmado | `ativo` (ou `aguardando_aprovacao`); `business_members.user_id` = conta do funcionário; `staff_members.user_id` = conta do funcionário; `staff_members.member_id` = vínculo; nenhum registro com a conta do Owner |
| T-INV-2 | Claim com e-mail diferente | `nao_encontrado`; convite intacto |
| T-INV-3 | E-mail não confirmado | `email_nao_confirmado`; nada muda; nenhuma tentativa registrada |
| T-INV-4 | Duas contas reivindicam o mesmo convite ao mesmo tempo (2 conexões, COMMIT) | exatamente 1 vínculo; a outra recebe `nao_encontrado`; 1 profissional |
| T-INV-5 | Owner usa o próprio código | `nao_encontrado`; nenhum vínculo de staff criado |
| T-INV-6 | Código válido sem convite (S) | `request_business_join` → `enviado`; vínculo `solicitado`; 0 profissionais; 0 linhas operacionais visíveis |
| T-INV-7 | Código inválido em `request_business_join` | `enviado`; nada criado; tentativa `falha` registrada |
| T-INV-8 | Recusa de S | vínculo `recusado`; profissional (se houver) `inativo`; novo claim/request → `nao_encontrado`/`enviado` sem mudança |
| T-INV-9 | D (removido) tenta claim e request | sem mudança; `my_is_member` falso |
| T-INV-10 | Owner faz `reinvite` de D e D reivindica | mesmo registro volta a `pendente` (user_id NULL) e depois `ativo`; 0 duplicidades |
| T-INV-11 | Aprovação de `aguardando_aprovacao` | `ativo`; profissional reutilizado, com `user_id` = conta |
| T-INV-12 | Trigger: gravar a conta do Owner em profissional não-owner (como service_role) | erro |
| T-SEC-1 | 5 códigos errados seguidos, 6ª com código certo | 6ª → `bloqueado_temporariamente`; registrada como `bloqueado` |
| T-SEC-2 | Após 15 min (simulado com `attempted_at` retroativo nos dados de teste) | volta a aceitar; tentativas `bloqueado` não contam |
| T-SEC-3 | 20 falhas em 24 h espaçadas | bloqueio diário |
| T-SEC-4 | 10 conexões paralelas, mesma conta, código errado | exatamente 5 `falha` e 5 `bloqueado` gravados (prova de ausência de corrida) |
| T-SEC-5 | 10 conexões paralelas, contas diferentes | cada conta conta separadamente |
| T-SEC-6 | Código com I/O ou formato errado | `nao_encontrado`; conta como `falha` |
| T-SEC-7 | Respostas para código inexistente vs válido sem convite (claim) | idênticas (`nao_encontrado`) |
| T-SEC-8 | anon chama qualquer função ou tabela | negado |
| T-SEC-9 | authenticated chama `has_business_permission(uid_alheio, ...)` | negado |
| T-AG-1 | Owner lista agendamentos | todos de A, incluindo os 7 sem profissional |
| T-AG-2 | Gerente e Recepcionista | todos de A, incluindo sem profissional |
| T-AG-3 | P1 | só `staff_id` = P1; 0 sem profissional |
| T-AG-4 | P2 | só os de P2; nenhum de P1 |
| T-AG-5 | P1 tenta criar/editar/excluir agendamento | negado |
| T-AG-6 | `agenda_client_names` para Owner, Gerente, P1, P2 | exatamente os clientes dos agendamentos que cada um vê (comparação de conjuntos com T-AG-1..4) |
| T-AG-7 | Recepcionista cria agendamento com cliente/serviço/profissional de B | negado |
| T-CL-1 | P1 lê `clients` | 0 linhas; telefone e observações inacessíveis |
| T-CL-2 | Recepcionista lê/edita `clients` de A | ok; de B: 0 linhas |
| T-BM-1 | INSERT/UPDATE/DELETE direto em `business_members` (todas as personas) | negado |
| T-BM-2 | Gerente muda o próprio cargo via RPC | `sem permissão` |
| T-BM-3 | Gerente altera/remove o Owner | `sem permissão` |
| T-BM-4 | Gerente atribui cargo com `manage_settings` | `cargo acima das suas permissões` |
| T-BM-5 | Gerente altera membro cujo cargo tem permissão que ele não tem | `sem permissão` |
| T-BM-6 | X (manage_staff em A) usa RPCs sobre membros de B | `sem permissão` |
| T-CR-1 | Gerente altera `business_id`/`is_system` por UPDATE | negado (sem grant de coluna) |
| T-CR-2 | Gerente edita cargo de sistema / Owner edita | negado / ok |
| T-CR-3 | Gerente edita o cargo que ele ocupa | negado |
| T-CR-4 | Gerente cria cargo com permissão que não tem | negado |
| T-CR-5 | Excluir cargo de sistema ou em uso | negado |
| T-CR-6 | X cria cargo em B | negado |
| T-AR-1 | P1 cria pedido (RPC) | `staff_id` = P1 sempre; não há parâmetro de profissional |
| T-AR-2 | INSERT/UPDATE/DELETE direto em `availability_requests` | negado |
| T-AR-3 | Gerente aprova pedido de P1 | `aprovado`, `reviewed_by`/`reviewed_at` preenchidos na mesma transação |
| T-AR-4 | Segunda aprovação ou recusa | erro `pedido já analisado`; linha idêntica à anterior |
| T-AR-5 | Pedido vencido: revisão, cancelamento e listagem | status `expirado` gravado pelo banco |
| T-AR-6 | P2 cancela pedido de P1; P1 cancela o próprio pendente; P1 cancela aprovado | negado / `cancelado` / erro |
| T-AR-7 | Gerente analisa o próprio pedido | negado |
| T-TB-1 | P1 cria/edita bloqueio individual próprio | ok |
| T-TB-2 | P1 edita bloqueio de P2 ou corporativo | negado |
| T-TB-3 | Owner edita bloqueio corporativo | ok |
| T-ISO-1 | Owner B em todas as tabelas de A | SELECT 0 linhas; escrita negada |
| T-ISO-2 | Owner B chama todas as RPCs com ids de A | `sem permissão` ou resposta uniforme |
| T-TX-1 | Erro forçado após o 1º INSERT de `create_owner_business`, `invite`, `claim` e `review` | nenhuma linha parcial |
| T-BIZ-1 | Owner faz UPDATE de `id`, `user_id`, `slug` ou `access_code` da própria empresa | negado (sem grant de coluna) |
| T-BIZ-2 | Owner faz INSERT ou DELETE direto em `businesses` | negado |
| T-BIZ-3 | Owner atualiza nome/telefone/horário | ok; Owner B atualizando A: 0 linhas |
| T-STF-1 | Profissional com `member_id` inexistente (service_role) | erro "vínculo inexistente" |
| T-STF-2 | `member_id` de outra empresa | erro "vínculo de outra empresa" |
| T-STF-3 | `user_id` diferente do vínculo | erro "conta diferente da do vínculo" |
| T-STF-4 | `user_id` = conta do dono, ou `member_id` de vínculo owner | erro |
| T-STF-5 | P1 chama `set_my_availability` | só `is_available` de P1 muda |
| T-STF-6 | P1 faz UPDATE direto de `is_available` (próprio ou de P2) | 0 linhas (sem `manage_staff`) |
| T-STF-7 | Gerente altera `is_available` de P1 | ok; alterar `status`/`member_id`/`user_id` → negado |
| T-STF-8 | Pendente/removido chama `set_my_availability` | `sem permissão` |
| T-CR-7 | Cargo com `name`/`description` nulos ou sem alguma das 9 chaves | erro |
| T-CR-8 | `_permission_keys()` e `PERMISSION_DEFINITIONS` do frontend | mesmas 9 chaves (teste SQL + teste de unidade) |
| T-AR-8 | Conta com e-mail não confirmado ou profissional inativo cria pedido | negado |
| T-AR-9 | Tipo inválido, datas invertidas, no passado ou > 365 dias | erro |
| T-AR-10 | `list_availability_requests` como P1, P2, Gerente, Owner B | P1 só os próprios e `reviewed_by` nulo; Gerente todos com `reviewed_by`; Owner B `sem permissão` |
| T-AR-11 | Pedido com `expires_at` no passado e ainda `pendente` | listagem devolve `effective_status='expirado'` e grava `expirado` |
| T-AR-12 | CHECK de revisão: `aprovado` sem `reviewed_by` (service_role) | erro de constraint |
| T-PRV-1 | `has_table_privilege('public',...)` / `has_function_privilege('public',...)` | aceitos (verificado no PostgreSQL 17.12) |
| T-PRV-2 | Grant manual de SELECT a PUBLIC em uma tabela de teste antes da pós-checagem (cópia) | pós-checagem aborta via `aclexplode` |
| T-PRV-3 | Função extra criada com assinatura diferente de uma esperada | pós-checagem aborta |
| T-FUN-1 | Checagem funcional de M3 | cada dono real vê exatamente as contagens da própria empresa, 0 de outras, 0 órfãos; conta aleatória vê 0; anon recebe erro de permissão |
| T-MIG-1 | M0 com uma coluna/constraint/índice/função/trigger alterado (cópia de teste) | aborta |
| T-MIG-2 | Pós-checagem de M3 com uma política extra permissiva | aborta e desfaz M3 |
| T-MIG-3 | R3 aplicado em cópia | nenhuma política de escrita em business_members; staff_members sem regra `auth.uid() = user_id` |
| T-ORF-1 | Após M1, M2, M3a e M3 | os 3 órfãos com hash idêntico ao snapshot e `business_id` NULL |
| T-M4-1 | Tentar M4 | aborta com "órfãos ainda pendentes de decisão" |

**Critérios de aceite:**
- Todos os testes passam.
- O linter de segurança não aponta alertas novos.
- `bunx vitest run` passa.
- Os 3 órfãos estão intactos.
- 0 duplicidades.
- Nenhum profissional associado à conta do Owner.

## 10. Créditos estimados
| Etapa | Créditos |
|---|---|
| S0 snapshot + M1 (com M0) | 6–8 |
| M2 (helpers, 16 RPCs, triggers, constraints, grants) | 17–22 |
| Testes de RPC (antes de F) | 7–9 |
| F (frontend completo) | 15–21 |
| M3a | 1–2 |
| M3 (políticas, conta do funcionário, grants por coluna, pós-checagem estrutural e funcional) | 12–15 |
| Testes de aceitação (incluindo concorrência e privilégios) | 14–18 |
| M4 (quando liberada) | 1–2 |
| **Total** | **~73–97** |


## 11. Riscos que não puderam ser eliminados
- Tentativas de código espalhadas por muitas contas confirmadas: o limite é por conta, e o IP não é confiável no banco.
- Publicar o app antes de F, ou publicar uma versão anterior a F depois de M3a, quebra a tela Funcionários.
- `ALTER COLUMN staff_members.user_id DROP NOT NULL` é classificado como mudança que exige sua confirmação no momento de aplicar M2.
- Chaves antigas com `ON DELETE CASCADE` (appointments → clients, staff_* → businesses) continuam; ficam para uma etapa futura.
- Profissionais passam a ver só a própria agenda: é uma mudança de comportamento visível.
- Pedidos de folga vencidos só mudam para `expirado` quando alguma RPC os toca. A leitura direta pode mostrar `pendente` com `expires_at` no passado, e a tela trata como expirado.
- Conflitos de horário, feriados bloqueando a agenda e o botão Ocupado ficam fora desta etapa.

## 12. Pendente após M3
- M4, bloqueada até sua decisão individual sobre cada órfão.
- Tela de pedidos de folga usando as novas RPCs.
- Alerta para tentativas distribuídas de código.
- Revisão das chaves com CASCADE.
