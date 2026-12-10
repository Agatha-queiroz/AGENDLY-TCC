# AGENDLy — Correção e evolução da arquitetura (plano em fases)

## Estado confirmado nesta análise
- 3 empresas; nenhum dono com mais de uma empresa → backfill por `user_id → businesses.user_id` é inequívoco.
- Registros sem empresa identificável (dono sem empresa, conta `6b693965…`): 1 cliente, 1 serviço, 1 tarefa, 1 agendamento. Serão **listados para revisão**, nunca atribuídos.
- `staff_members`: todos com `business_id`. `time_blocks`: todos com dono que possui empresa.
- Já existem e serão reaproveitados: `resolveAccess`, `join_business_with_code`, `business_members_guard`, `custom_roles_guard`, `appointments_guard` (0005), FK RESTRICT de histórico (0008).

## Regras obrigatórias (ajustes aprovados)
- Dados existentes preservados integralmente; os 4 registros sem empresa identificável ficam **sem associação** e saem num relatório para revisão manual.
- Policies antigas só são removidas depois de validar as novas com usuários reais de teste (proprietário e funcionário vendo somente o autorizado).
- Empresa selecionada no navegador é apenas preferência de navegação; toda autorização é decidida no banco.
- Histórico de agendamentos preservado também quando cliente, serviço ou profissional for arquivado.
- Prioridade: A, B, C, D. Auditoria (Fase F, parte de log) fica pós-MVP.
- Antes de cada migration: apresentar alterações, impactos e procedimento de reversão, e aguardar aprovação.
- Sem recriar o projeto, sem trocar a autenticação atual, sem redesign; reutilizar componentes, funções e estruturas existentes.
- Ao final de cada fase: executar os testes disponíveis e informar quais rodaram, quais passaram e quais exigem validação manual.

## Fase A — Isolamento multiempresa (prioridade máxima)
1. Migration aditiva: coluna `business_id` (nullable) + índice em `clients`, `services`, `tasks`, `time_blocks`; backfill inequívoco; relatório das órfãs.
2. Trigger que preenche `business_id` em INSERT a partir da empresa do usuário quando vier vazio (compatibilidade com o app publicado).
3. Novas policies por empresa usando `has_business_permission` (`view_*`/`manage_*`), criadas **ao lado** das antigas; validação com JWT real (conta descartável); só depois remoção das policies `auth.uid() = user_id`.
4. Frontend: consultas filtrando por `business_id` do contexto ativo.

## Fase B — Login único e contexto de empresa
- Mantém a tela atual (e-mail/senha + Google). Sem escolha de tipo de conta que conceda privilégio.
- `resolveAccess` passa a devolver a lista de vínculos; com mais de um, tela simples de seleção de empresa; empresa ativa guardada na sessão do navegador (apenas preferência, o banco valida).
- Pendente/inativo/sem vínculo seguem em `/aguardando`.

## Fase C — Permissões reais
- Menu filtrado e `beforeLoad` por rota com base em `permissions.ts`.
- Banco: mesmas permissões nas policies da Fase A. Guards existentes já bloqueiam autoelevação.

## Fase D — Agendamentos
- Ampliar `appointments_guard` (sem duplicar): profissional habilitado no serviço (`staff_services`), duração + `buffer_minutes`, escala (`staff_schedules`), feriados fechados, `time_blocks` e folgas aprovadas. Cancelados não contam. Advisory lock já existente.
- Agenda grava `business_id` sempre; mensagens novas em `appointment-errors.ts`.

## Fase E — Criação de empresa atômica
- RPC `create_owner_business` (SECURITY DEFINER, `search_path=''`): empresa + vínculo owner + cargo padrão + código seguro numa transação; `ensureOwnerBusiness` passa a chamá-la e trata erros.

## Fase F — Histórico e auditoria
- Arquivamento lógico (`archived_at`) em clientes, serviços e profissionais; telas escondem arquivados, agenda antiga continua exibindo nomes.
- Tabela `audit_log` (empresa, usuário, ação, entidade, data) preenchida por triggers; leitura só para owner. Pode ficar pós-MVP.

## Fase G — Segurança e testes
- Revisão de ACL/`search_path` das funções novas; limite de tentativas em `validate_business_access_code` (contador por usuário/janela).
- Testes Vitest das regras + script com JWT real para isolamento, RLS negada, staff criando agendamento, conflito, buffer, bloqueio; lint e build.

## Ordem e estimativa de esforço (estimativa, sem garantia de consumo exato)
| Fase | Créditos |
|---|---|
| A Isolamento + RLS | 6–9 |
| B Login/contexto | 2–3 |
| C Permissões/rotas | 2–4 |
| D Agendamentos | 3–5 |
| E Empresa atômica | 1–2 |
| F Arquivamento (auditoria pós-MVP) | 2–3 |
| G Segurança/testes | 2–4 |
| **Total** | **18–30** |

Recomendação para o prazo: A → B → C → D primeiro (MVP funcional para funcionários); E, F, G na sequência.

## Riscos
- Remover policies antigas antes do frontend migrar quebraria o app: por isso convivência + validação.
- 4 registros órfãos ficam sem empresa até decisão sua.
- Nada é apagado; migrations só aditivas.
