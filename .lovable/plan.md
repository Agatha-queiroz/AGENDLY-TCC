# Fase A — Migration 2: contexto empresarial seguro (`0010_business_context_guard`)

## Respostas às verificações
| Pergunta | Resposta |
|---|---|
| Órfãos continuam sem associação ao serem atualizados? | Sim. Em UPDATE, `business_id` só pode permanecer igual (`business_id_immutable`); nulo continua nulo. O trigger nunca preenche em UPDATE. Só manutenção sem sessão pode corrigi-los, com sua autorização. |
| Como identifica proprietários e funcionários? | Reaproveita as funções existentes: `public.is_business_owner` (dono por `businesses.user_id` ou vínculo owner ativo), `public.is_business_member` (dono ou membro `ativo`) e `public.has_business_permission` (dono ou membro `ativo` cujo cargo tem a permissão). Sempre chamadas com `auth.uid()`, nunca com UID vindo do app. Pendentes e inativos não contam. |
| Usuário com várias empresas? | Sem `business_id` informado → erro `business_context_required`; o app deverá enviar a empresa ativa (Fase B). Com uma única empresa autorizada → preenchimento automático. Nenhuma → `business_forbidden`. |
| ID de empresa informado manualmente? | Validado contra a permissão da tabela para o `auth.uid()`; sem permissão → `business_forbidden`, mesmo que o ID exista. |
| Proteção SECURITY DEFINER? | `SET search_path = ''`, todos os objetos qualificados (`public.`, `pg_catalog.`), EXECUTE revogado de PUBLIC/anon/authenticated e mantido só para postgres/service_role; bloco final confere `prosecdef`, `proconfig` e privilégios efetivos (inclui herança de PUBLIC) e aborta a migration se divergir. |
| Manutenção sem sessão? | `auth.uid()` nulo → registro passa sem alteração, igual aos guards existentes (`business_members_guard`, `custom_roles_guard`). |

## Permissão exigida por tabela
| Tabela | Permissão para gravar |
|---|---|
| clients | `manage_clients` |
| services | `manage_services` |
| time_blocks | `edit_agenda` |
| tasks | membro ativo da empresa |
(Dono sempre autorizado.) `appointments` não recebe este trigger: segue no `appointments_guard`, que será ajustado na Fase D para a mesma regra, sem duplicar lógica.

## SQL completo
```sql
CREATE OR REPLACE FUNCTION public.enforce_business_context()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _uid  uuid := auth.uid();
  _perm text := NULLIF(TG_ARGV[0], '');
  _ids  uuid[];
BEGIN
  -- Manutenção sem sessão: comportamento igual aos guards existentes
  IF _uid IS NULL THEN RETURN NEW; END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.business_id IS DISTINCT FROM OLD.business_id THEN
      RAISE EXCEPTION 'business_id_immutable';
    END IF;
    -- Órfão permanece órfão; acesso a ele continua regido pela RLS atual
    IF NEW.business_id IS NULL THEN RETURN NEW; END IF;
  ELSIF NEW.business_id IS NULL THEN
    SELECT pg_catalog.array_agg(b.id) INTO _ids
      FROM public.businesses b
     WHERE (b.user_id = _uid
            OR EXISTS (SELECT 1 FROM public.business_members bm
                        WHERE bm.business_id = b.id AND bm.user_id = _uid AND bm.status = 'ativo'))
       AND CASE WHEN _perm IS NULL THEN public.is_business_member(_uid, b.id)
                ELSE public.has_business_permission(_uid, b.id, _perm) END;
    IF _ids IS NULL OR pg_catalog.cardinality(_ids) = 0 THEN
      RAISE EXCEPTION 'business_forbidden';
    ELSIF pg_catalog.cardinality(_ids) > 1 THEN
      RAISE EXCEPTION 'business_context_required';
    END IF;
    NEW.business_id := _ids[1];
    RETURN NEW;
  END IF;

  -- business_id informado (INSERT) ou existente (UPDATE): validar vínculo e permissão
  IF NOT (CASE WHEN _perm IS NULL THEN public.is_business_member(_uid, NEW.business_id)
               ELSE public.has_business_permission(_uid, NEW.business_id, _perm) END) THEN
    RAISE EXCEPTION 'business_forbidden';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.enforce_business_context() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_business_context() TO service_role;

CREATE TRIGGER clients_business_context BEFORE INSERT OR UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.enforce_business_context('manage_clients');
CREATE TRIGGER services_business_context BEFORE INSERT OR UPDATE ON public.services
  FOR EACH ROW EXECUTE FUNCTION public.enforce_business_context('manage_services');
CREATE TRIGGER time_blocks_business_context BEFORE INSERT OR UPDATE ON public.time_blocks
  FOR EACH ROW EXECUTE FUNCTION public.enforce_business_context('edit_agenda');
CREATE TRIGGER tasks_business_context BEFORE INSERT OR UPDATE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.enforce_business_context('');

-- Pós-checagem: aborta tudo se algo divergir (não corrige privilégios automaticamente)
DO $$
DECLARE _f oid := 'public.enforce_business_context()'::regprocedure; _err text := '';
BEGIN
  IF NOT (SELECT prosecdef FROM pg_catalog.pg_proc WHERE oid = _f) THEN _err := _err || ' not_secdef'; END IF;
  IF (SELECT proconfig FROM pg_catalog.pg_proc WHERE oid = _f) IS DISTINCT FROM ARRAY['search_path=""'] THEN _err := _err || ' search_path'; END IF;
  IF pg_catalog.has_function_privilege('anon', _f, 'EXECUTE') THEN _err := _err || ' anon_exec'; END IF;
  IF pg_catalog.has_function_privilege('authenticated', _f, 'EXECUTE') THEN _err := _err || ' auth_exec'; END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) a WHERE p.oid = _f AND a.grantee = 0) THEN _err := _err || ' public_exec'; END IF;
  IF NOT pg_catalog.has_function_privilege('service_role', _f, 'EXECUTE') THEN _err := _err || ' service_role_missing'; END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_trigger WHERE tgfoid = _f AND NOT tgisinternal) <> 4 THEN _err := _err || ' triggers'; END IF;
  IF (SELECT count(*) FROM public.clients WHERE business_id IS NULL) <> 1
     OR (SELECT count(*) FROM public.services WHERE business_id IS NULL) <> 1
     OR (SELECT count(*) FROM public.tasks WHERE business_id IS NULL) <> 1 THEN _err := _err || ' orphans_changed'; END IF;
  IF _err <> '' THEN RAISE EXCEPTION 'post_check_failed:%', _err; END IF;
END $$;
```

## Impactos nas funcionalidades atuais
- Donos (cada um tem uma empresa): continuam cadastrando clientes, serviços, tarefas e bloqueios sem mudança no app; o `business_id` passa a ser preenchido automaticamente.
- Editar registros existentes: funciona; trocar a empresa de um registro passa a ser recusado.
- Funcionários: as policies atuais ainda só deixam cada um gravar os próprios registros; com este trigger, um funcionário ativo só grava se o cargo tiver a permissão da tabela. Antes ele gravava sem empresa.
- Conta sem empresa (`6b693965…`): não consegue criar novos registros (hoje já não entra no painel). Os órfãos existentes continuam editáveis por ela, sem associação.
- O app ainda mostra mensagem genérica para os novos erros; mensagens claras entram no frontend da Fase A.
- Regras de leitura (RLS) não mudam nesta migration.

## Testes previstos
1. Pós-checagem automática acima (ACL, search_path, 4 triggers, órfãos intactos).
2. Consulta read-only antes/depois: contagens e IDs órfãos iguais.
3. Script com sessão real (conta descartável + duas empresas sintéticas, como no E3), teardown por IDs fixos:
   - dono com 1 empresa insere sem `business_id` → preenchido;
   - informa empresa alheia → `business_forbidden`;
   - membro de 2 empresas sem contexto → `business_context_required`;
   - membro pendente/inativo → `business_forbidden`;
   - membro ativo sem `manage_clients` → recusado em clientes, aceito em tarefas;
   - UPDATE trocando `business_id` → `business_id_immutable`.
   (O script depende da sua autorização para criar os dados sintéticos.)
4. Vitest e build.

## Reversão (sem perda de dados)
```sql
DROP TRIGGER IF EXISTS clients_business_context ON public.clients;
DROP TRIGGER IF EXISTS services_business_context ON public.services;
DROP TRIGGER IF EXISTS time_blocks_business_context ON public.time_blocks;
DROP TRIGGER IF EXISTS tasks_business_context ON public.tasks;
DROP FUNCTION IF EXISTS public.enforce_business_context();
```
Valores de `business_id` já gravados permanecem; nenhuma linha é alterada pela reversão.

## Estimativa
~1–2 créditos para aplicar e verificar; ~1 adicional para o script de sessão real (estimativa, não garantia).
