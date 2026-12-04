# Intervenção mínima: retirar escrita de `anon` no schema `public`

## 1. Estado atual revalidado (consultas de leitura em 04/12/2026)
- Ambiente: Lovable Cloud do projeto; preview e app publicado usam o **mesmo banco** (uma instância).
- Consultas feitas como `supabase_read_only_user`; migrations rodam como `postgres` (dono das 14 tabelas).
- Objetos em `public`: 14 tabelas (`r`). Nenhuma view, materialized view, partição, tabela estrangeira ou sequência.
- `anon` possui **`arwdDxtm`** (INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN) concedido diretamente por `postgres` em todas as 14 tabelas.
- Sem ACLs de coluna (0), sem privilégios a PUBLIC em tabelas, `anon` não herda de nenhuma role.
- Default privileges em `public` para `anon`: `arwdDxtm` em tabelas, `rwU` em sequências, `X` em funções — criadores `postgres` e `supabase_admin`.
- EXECUTE de `anon` (registro, não alterar): `generate_business_code()`, `handle_new_user_profile()`, `has_business_permission(uuid,uuid,text)`, `is_business_member(uuid,uuid)`, `is_business_owner(uuid,uuid)`, `validate_business_access_code(text)`.
- Policies: 25, todas `TO authenticated`; hash `0bc3537840473df6f9a9236027ce0f40`. Funções: hash `0d3d8615ca8ed34f1044aa60af96f90c`.
- Diferença vs auditorias anteriores: nenhuma nova; confirmado também MAINTAIN (`m`, PG17).

## 2. Snapshot
Antes do Build, gravar `.lovable/snapshots/anon-acl-<data>.sql` com a saída de:
```sql
SELECT c.relname, c.relacl, (SELECT array_agg(a.attname||'='||a.attacl::text) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attacl IS NOT NULL) col_acl
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' ORDER BY 1;
SELECT pg_get_userbyid(defaclrole), defaclnamespace::regnamespace, defaclobjtype, defaclacl FROM pg_default_acl;
SELECT p.oid::regprocedure, p.proacl FROM pg_proc p WHERE pronamespace='public'::regnamespace;
SELECT md5(string_agg(tablename||policyname||coalesce(qual,'')||coalesce(with_check,''),'' ORDER BY tablename,policyname)) FROM pg_policies WHERE schemaname='public';
SELECT relname, n_live_tup FROM pg_stat_user_tables WHERE schemaname='public';
```

## 3. SQL mínimo proposto (uma migration)
```sql
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON public.appointments, public.availability_requests, public.business_holidays,
     public.business_members, public.businesses, public.clients, public.custom_roles,
     public.profiles, public.services, public.staff_members, public.staff_schedules,
     public.staff_services, public.tasks, public.time_blocks
  FROM anon;
```
- SELECT de `anon` mantido (nenhuma policy concede leitura a anon, então já retorna 0 linhas; remoção fica para a etapa F/reserva pública).
- Default privileges **não alterados** nesta etapa (registrado como pendência: novas tabelas voltariam a dar escrita a `anon`; regra AGENTS.md exigirá REVOKE explícito em cada CREATE TABLE).
- Sem mudança em `authenticated`, policies, funções ou EXECUTE.

## 4. Pós-checagens (independentes)
```sql
-- a) anon sem escrita (esperado 0)
SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema='public' AND grantee='anon' AND privilege_type<>'SELECT';
SELECT count(*) FROM pg_class c WHERE relnamespace='public'::regnamespace AND relkind='r' AND has_table_privilege('anon',c.oid,'MAINTAIN');
-- b) authenticated inalterado: comparar com snapshot
SELECT table_name, string_agg(privilege_type,',' ORDER BY privilege_type) FROM information_schema.role_table_grants WHERE table_schema='public' AND grantee='authenticated' GROUP BY 1;
-- c) policies: hash = 0bc3537840473df6f9a9236027ce0f40 e count = 25
-- d) funções: hash = 0d3d8615ca8ed34f1044aa60af96f90c
-- e) SELECT has_function_privilege('anon','public.validate_business_access_code(text)','EXECUTE');  -- true
-- f) dados: n_live_tup igual ao snapshot
-- g) SELECT * FROM pg_default_acl;  -- idêntico ao snapshot
```
Teste funcional: cadastro de Owner e de funcionário com código no preview.

## 5. Rollback
```sql
GRANT INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON <mesmas 14 tabelas> TO anon;
```
Só reconceder o que o snapshot mostra (todos `arwdDxtm` sem grant option, grantor `postgres`); nunca usar `GRANT ALL` nem `WITH GRANT OPTION`; conferir com a consulta (a) contra o snapshot.

## 6. Riscos e dependências
- Fluxos afetados: nenhum que funcione hoje. Os inserts de `business_members`/`custom_roles` em `auth.tsx` (linhas 136, 146, 192) rodam sem sessão quando há confirmação de e-mail, mas já falham hoje porque as policies são só `authenticated`.
- `validate_business_access_code` e `generate_business_code` continuam acessíveis.
- Corrige: escrita/TRUNCATE/TRIGGER direto por chave pública (TRUNCATE ignora RLS — risco real hoje).
- Continua vulnerável: auto-inclusão em `business_members` por usuário autenticado (C1), EXECUTE amplo dos helpers, default privileges, enumeração de códigos, RLS das tabelas operacionais.
- M1/M2/M3a/M3/F: independente; não conflita; M3 tratará EXECUTE e default privileges; F tratará SELECT de anon e reserva pública.
- App publicado é afetado ao mesmo tempo (mesmo banco) — sem impacto esperado.

## 7. Estimativa (não garantida)
- Esta análise: ~2–3 créditos. Build: ~2–4 (snapshot, migration, pós-checagens, teste no preview).
- Pode subir se o teste de cadastro revelar falha preexistente. Já é o menor bloco possível; dá para separar só o TRUNCATE se quiser algo ainda menor.

## 8. Objetos afetados
14 tabelas acima (somente ACL de `anon`). Arquivos: novo snapshot em `.lovable/snapshots/`, nova migration, regra em AGENTS.md. Nenhuma função, policy, trigger ou código de tela.

## 9. Declaração
Nenhuma alteração foi executada no banco, código ou Git nesta análise (o plano anterior da Etapa 1 foi arquivado em `.lovable/plan/`).
