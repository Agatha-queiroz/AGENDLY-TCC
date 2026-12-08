# AGENDLy — Correção prioritária do MVP (versão reduzida, teto de 15 créditos)

## Estado confirmado agora (leitura de 08/12/2026)
- 3 empresas, cada dono com uma só empresa: dá para preencher `business_id` pelo dono sem suposições.
- 9 agendamentos sem `business_id`; 1 par de agendamentos sobrepostos (mesmo profissional, ativos); 0 com fim ≤ início; status em uso: só `agendado`.
- Já existem e serão reaproveitados, sem alteração: `resolveAccess` (sem owner por `account_type`), `business_members_guard`, `custom_roles_guard` (0004), `join_business_with_code`, índice único de vínculo.
- Tabelas operacionais (clients, services, staff_members, appointments, tasks, time_blocks) ainda usam só `auth.uid() = user_id`: o isolamento entre empresas existe, mas funcionário ativo não enxerga nada da empresa.

## Por que a versão completa não cabe
O documento inteiro (RLS por permissão em 6 tabelas, telas guiadas por permissão, funções transacionais de funcionários, disponibilidade completa, histórico, limite de tentativas) estima 45–70 créditos. Pela regra do item 2, segue a versão reduzida.

## Escopo reduzido (ordem de execução)
| Etapa | Conteúdo | Créditos |
|---|---|---|
| E1 | Migration 0005: proteção de conflito no banco (trigger com bloqueio por profissional/dia; ignora cancelados; exige fim > início; exige cliente, serviço e profissional da mesma empresa). O par sobreposto existente é preservado e listado, não apagado | 4–5 |
| E2 | Migration 0006: preencher `business_id` dos 9 agendamentos pela empresa do dono; trigger que preenche/valida `business_id` em novos agendamentos | 2–3 |
| E3 | `join_business_with_code`: reaproveitar convite pendente do mesmo e-mail (`user_id` nulo) em vez de criar linha duplicada | 2–3 |
| E4 | Agenda: mensagem clara quando o banco recusar por conflito; remover seleção automática do primeiro cliente | 1–2 |
| E5 | Testes: unitários de mensagem de erro, build, typecheck; verificação SQL das funções e dos dados após cada migration | 1–2 |
| **Total** | | **10–15** |

Rollback: cada migration acompanha snapshot e SQL de reversão (DROP TRIGGER/FUNCTION; o backfill só preenche nulos, reversível pela lista de IDs salva).

## Fica PENDENTE (fora do orçamento)
- Liberar dados da empresa para funcionários por permissão (`view_agenda`, `edit_agenda`, `manage_clients` etc.) via RLS — exige `business_id` em clients/services/tasks/time_blocks.
- Menu e telas guiados por permissão; `view_finances`/`view_reports`.
- Jornada, intervalos, folgas, feriados e `buffer_minutes` bloqueando reservas.
- Funções transacionais de ativar/inativar funcionário; histórico/preço congelado; limite de tentativas do código.
- Testes com contas logadas (CT-01 a CT-16): continuam NÃO VALIDADOS sem contas de teste confirmadas.

## Detalhes técnicos
- Conflito: trigger BEFORE INSERT/UPDATE em `appointments` com `pg_advisory_xact_lock(hashtext(staff_id||date))` e checagem `start < other.end AND other.start < end AND status <> 'cancelado'`; erro `appointment_conflict`. Trigger em vez de EXCLUDE para não falhar no par já existente.
- Mesma empresa: checagem via dono (`clients.user_id`, `services.user_id`, `staff_members.business_id`) enquanto essas tabelas não têm `business_id`.
- Nenhuma migration antiga alterada; nenhuma RLS enfraquecida; sem publicação.
