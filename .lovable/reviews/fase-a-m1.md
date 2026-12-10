# Fase A — Auditoria final e Migration 1 (para aprovação)

## Diferenças entre o estado atual e a especificação
| # | Item | Estado atual (verificado hoje) | Especificação |
|---|---|---|---|
| 1 | `business_id` | Ausente em clients, services, tasks, time_blocks | Presente e preenchido |
| 2 | RLS operacional | 6 tabelas com 1 policy permissiva `auth.uid() = user_id` | Por empresa e por permissão, com restritiva |
| 3 | Gravações no app | clientes, serviços, tarefas, agenda gravam só `user_id` | Gravar com contexto da empresa |
| 4 | Leituras | `funcionarios.tsx` lê staff/serviços por `user_id`; demais telas dependem da RLS por criador | Filtrar pela empresa ativa |
| 5 | Contexto multiempresa | `resolveAccess` retorna só o tipo de acesso, sem lista de empresas | Seleção quando houver mais de uma |
| 6 | Permissões na interface | Menu fixo, sem `beforeLoad` por rota | Menu e rotas por permissão |
| 7 | `appointments_guard` | Valida horário, empresa (cliente/serviço via `businesses.user_id`) e conflito | + serviço habilitado, duração/buffer, escala, feriados, bloqueios, folgas |
| 8 | Criação de empresa | `ensureOwnerBusiness` em 3 gravações separadas, erros de vínculo/cargos ignorados | RPC atômica |
| 9 | `configuracoes.tsx` | `upsert` por `user_id` | Atualizar a empresa ativa |
| 10 | Arquivamento | Inexistente | `archived_at` |
| 11 | Limite de tentativas de código | Inexistente | No banco |
| 12 | Órfãos | cliente `8b719dff…`, serviço `e0775298…`, tarefa `e8d3ac04…`, agendamento `894c16ad…` | Preservados e relatados |

Contagens atuais: 6 clientes, 5 serviços, 3 tarefas, 2 bloqueios; nenhum dono com mais de uma empresa.

## Migration 1 — `0009_business_id_backfill`

### Objetivo
Adicionar `business_id` (nulo permitido) a clients, services, tasks e time_blocks, preencher apenas quando o dono da linha tem exatamente uma empresa, e criar índices. Nenhuma policy, trigger ou função é alterada.

### SQL completo
```sql
ALTER TABLE public.clients     ADD COLUMN IF NOT EXISTS business_id uuid REFERENCES public.businesses(id);
ALTER TABLE public.services    ADD COLUMN IF NOT EXISTS business_id uuid REFERENCES public.businesses(id);
ALTER TABLE public.tasks       ADD COLUMN IF NOT EXISTS business_id uuid REFERENCES public.businesses(id);
ALTER TABLE public.time_blocks ADD COLUMN IF NOT EXISTS business_id uuid REFERENCES public.businesses(id);

-- Backfill somente com associação inequívoca (dono com exatamente uma empresa)
WITH single AS (
  SELECT user_id, min(id::text)::uuid AS business_id
  FROM public.businesses GROUP BY user_id HAVING count(*) = 1
)
UPDATE public.clients t SET business_id = s.business_id
  FROM single s WHERE t.user_id = s.user_id AND t.business_id IS NULL;
WITH single AS (
  SELECT user_id, min(id::text)::uuid AS business_id
  FROM public.businesses GROUP BY user_id HAVING count(*) = 1
)
UPDATE public.services t SET business_id = s.business_id
  FROM single s WHERE t.user_id = s.user_id AND t.business_id IS NULL;
WITH single AS (
  SELECT user_id, min(id::text)::uuid AS business_id
  FROM public.businesses GROUP BY user_id HAVING count(*) = 1
)
UPDATE public.tasks t SET business_id = s.business_id
  FROM single s WHERE t.user_id = s.user_id AND t.business_id IS NULL;
-- time_blocks: empresa do profissional quando houver; senão a única empresa do dono; exige que coincidam
WITH single AS (
  SELECT user_id, min(id::text)::uuid AS business_id
  FROM public.businesses GROUP BY user_id HAVING count(*) = 1
)
UPDATE public.time_blocks t SET business_id = s.business_id
  FROM single s
 WHERE t.user_id = s.user_id AND t.business_id IS NULL
   AND (t.staff_id IS NULL OR EXISTS (
        SELECT 1 FROM public.staff_members st
         WHERE st.id = t.staff_id AND st.business_id = s.business_id));

CREATE INDEX IF NOT EXISTS clients_business_id_idx     ON public.clients (business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS services_business_id_idx    ON public.services (business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tasks_business_id_idx       ON public.tasks (business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS time_blocks_business_id_idx ON public.time_blocks (business_id, block_date);

-- Pós-checagem: falha a migration inteira se o resultado divergir do esperado
DO $$
DECLARE _c int; _s int; _t int; _b int;
BEGIN
  SELECT count(*) INTO _c FROM public.clients WHERE business_id IS NULL;
  SELECT count(*) INTO _s FROM public.services WHERE business_id IS NULL;
  SELECT count(*) INTO _t FROM public.tasks WHERE business_id IS NULL;
  SELECT count(*) INTO _b FROM public.time_blocks WHERE business_id IS NULL;
  IF (_c, _s, _t, _b) IS DISTINCT FROM (1, 1, 1, 0) THEN
    RAISE EXCEPTION 'backfill_unexpected: clients=%, services=%, tasks=%, time_blocks=%', _c, _s, _t, _b;
  END IF;
END $$;
```

### Tabelas e funções afetadas
clients, services, tasks, time_blocks (coluna + índice). Nenhuma função, trigger ou policy.

### Impacto no app atual
Nenhum: a coluna é opcional, o app continua gravando sem ela e as policies não mudam. Novos registros ficarão com `business_id` nulo até a Migration 2 (trigger de contexto), que será apresentada em seguida.

### Preservação dos dados
Só preenche valores nulos; não exclui nem altera outras colunas. Os 3 órfãos dessas tabelas ficam nulos (o agendamento órfão já está nulo). Relatório salvo em `.lovable/snapshots/2026-12-10-pre-0009.md`.

### Testes previstos
Contagem por tabela antes/depois; conferência de que cada `business_id` preenchido pertence ao mesmo dono; IDs dos órfãos inalterados; Vitest e build.

### Reversão
Sem perda de dados: marcar as colunas como `DEPRECATED` e parar de usá-las (ou, com sua autorização expressa, remover colunas e índices, o que apaga apenas os valores preenchidos por esta migration).
