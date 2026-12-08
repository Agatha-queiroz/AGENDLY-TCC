# AGENDLy — Correção prioritária do MVP (escopo reduzido E1–E5, revisão final)

## Estado confirmado (leitura de 08/12/2026)
- 3 empresas; cada dono tem uma só empresa.
- 9 agendamentos sem `business_id`; 1 par sobreposto ativo; 0 com fim ≤ início; status em uso: `agendado`.
- `staff_members`: todos com `business_id`; nenhum com dono divergente da empresa.
- Convites sem conta (`user_id` nulo): 2 pendentes; existe 1 caso de convite duplicado (mesma empresa + mesmo e-mail).
- Reaproveitados sem alteração: `resolveAccess`, `business_members_guard`, `custom_roles_guard` (0004), índice único de vínculo.

## E1 — Migration 0005: conflito e integridade do agendamento (4–5 créditos)
Trigger BEFORE INSERT OR UPDATE em `appointments` (SECURITY DEFINER, `search_path=''`):
1. Exige `end_time > start_time`.
2. Empresa de cada relacionamento, lida no banco (nunca do cliente, e-mail ou frontend):
   - profissional: `staff_members.business_id`;
   - cliente e serviço (ainda sem `business_id`): empresa do dono, `businesses.user_id = clients.user_id / services.user_id` (único por dono, confirmado).
   - Todos devem coincidir com `appointments.business_id`; senão `appointment_business_mismatch`.
3. Conflito:
   - Só verifica se for INSERT ou se mudar `staff_id`, `appointment_date`, `start_time`, `end_time` ou se o status sair de `cancelado`. Editar descrição/status de um agendamento do par antigo não é bloqueado.
   - Antes da checagem: `pg_advisory_xact_lock(hashtextextended(staff_id::text || appointment_date::text, 0))`.
   - Checa `start < outro.end AND outro.start < end`, mesmo profissional/dia, `status <> 'cancelado'`, `id <> NEW.id`. Erro `appointment_conflict`.
   - O par antigo continua gravado.
4. Concorrência: o trigger roda dentro da transação do INSERT/UPDATE, e o lock vale até o commit. Uma segunda requisição para o mesmo profissional/dia espera, e depois vê a linha já confirmada (READ COMMITTED lê nova foto a cada comando), então não há dois gravados em conflito. Mudança de profissional/dia trava as duas chaves em ordem fixa, para evitar deadlock.

## E2 — Migration 0006: `business_id` dos agendamentos (2 créditos)
- Preenche os 9 nulos com a empresa do dono (`appointments.user_id → businesses.user_id`). Só preenche nulos e guarda a lista de IDs para reverter.
- O trigger da E1 também preenche `business_id` nulo da mesma forma antes de validar.

## E3 — Migration 0007: convite pendente na entrada por código (2–3 créditos)
Nova versão de `join_business_with_code` (CREATE OR REPLACE; 0003 fica intacta):
- E-mail vem de `auth.users` da sessão (`auth.uid()`), não do cliente.
- Procura `business_members` com `business_id` = empresa do código, `user_id IS NULL`, `lower(email)` = e-mail da sessão, `member_role <> 'owner'`, com `FOR UPDATE`.
- Exatamente 1 → preenche só `user_id` (mantém cargo e status definidos pelo dono; o trigger guard continua valendo). Mais de 1 (caso duplicado) → usa o mais antigo e não mexe nos outros. Nenhum → comportamento atual (insere staff pendente/ativo).
- Já vinculado → não faz nada. Não toca vínculos de outras empresas.

## E4 — Agenda (1–2 créditos)
- Mensagens claras para `appointment_conflict`, `appointment_business_mismatch` e horário inválido.
- Sem cliente pré-selecionado no novo agendamento.

## E5 — Testes (2 créditos)
- Unitário do mapeamento de erros; build e typecheck.
- SQL após cada migration: funções/trigger existem, 0 agendamentos sem `business_id`, par antigo preservado.
- Conflito simultâneo e convite com conta real: NÃO VALIDADO sem contas de teste (rodaremos só se houver sessão).

## Total: 11–14 créditos (teto 15). Todas as etapas cabem.

## Rollback
Snapshot das funções atuais; DROP do trigger/função novos; restaurar `join_business_with_code` da 0003; zerar `business_id` só nos IDs salvos.
