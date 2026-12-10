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
- Cada migration é apresentada (alterações, impactos, reversão) e só executada após aprovação explícita; ao fim de cada fase, testes e nova autorização.
- Fase E é antecipada se o cadastro do MVP depender dela; testes de segurança acompanham todas as fases.
- Fase D revisa também fuso horário (armazenado x exibido).
- Prioridade: A, B, C, D. Auditoria (Fase F, parte de log) fica pós-MVP.
- Antes de cada migration: apresentar alterações, impactos e procedimento de reversão, e aguardar aprovação.
- Sem recriar o projeto, sem trocar a autenticação atual, sem redesign; reutilizar componentes, funções e estruturas existentes.
- Ao final de cada fase: executar os testes disponíveis e informar quais rodaram, quais passaram e quais exigem validação manual.

## Fase A — Isolamento multiempresa (proposta técnica detalhada)

### A.0 Situação atual relevante
- `clients`, `services`, `tasks`, `time_blocks`, `appointments`, `staff_members`: cada uma tem **uma única** policy permissiva `FOR ALL TO authenticated` com `auth.uid() = user_id` (acesso pelo criador da linha, não pela empresa).
- `appointments` e `staff_members` já têm `business_id`; os outros quatro não.
- `has_business_permission(_user_id, …)` aceita qualquer UID; nas policies sempre será chamado com `(select auth.uid())`.

### A.1 Migration 1 — colunas, backfill, índices (aditiva)
- `ADD COLUMN business_id uuid NULL REFERENCES businesses(id)` em clients, services, tasks, time_blocks.
- Backfill só onde o dono da linha possui exatamente uma empresa (`businesses.user_id`), condição já comprovada para os 3 donos.
- Os 4 registros sem empresa (1 cliente, 1 serviço, 1 tarefa, 1 agendamento) ficam com `business_id` nulo; relatório com seus IDs gravado em `.lovable/snapshots/` e devolvido na resposta.
- Índices `(business_id)` e, onde a tela ordena, `(business_id, created_at desc)`.
- Impacto: nenhum na tela atual (policies inalteradas). Reversão: colunas podem ficar sem uso (comentário DEPRECATED); nenhum dado é perdido.

### A.2 Migration 2 — trigger de contexto da empresa
Função única `resolve_business_context()` (SECURITY DEFINER, `search_path=''`, EXECUTE só postgres/service_role) usada por um trigger BEFORE INSERT/UPDATE em clients, services, tasks, time_blocks (appointments segue no `appointments_guard`, que será ajustado para a mesma regra, sem duplicar):
- `business_id` informado → exige vínculo autorizado do `auth.uid()` (dono ou membro `ativo` com a permissão da tabela); senão `business_forbidden`.
- `business_id` vazio e usuário com **uma** empresa autorizada → preenche.
- Vazio e **várias** empresas → `business_context_required`.
- Vazio e **nenhuma** → `business_forbidden`.
- UPDATE não pode trocar `business_id` (`business_id_immutable`).
- Chamadas sem sessão (manutenção/service_role) passam sem alteração, como nos guards existentes.
- Impacto: o app publicado continua gravando sem enviar `business_id` (os donos atuais têm uma empresa). Reversão: `DROP TRIGGER` + `DROP FUNCTION`; dados intactos.

### A.3 Migration 3 — transição segura de RLS (policy RESTRITIVA)
Como policies permissivas somam por OR, as novas regras entram como **RESTRICTIVE** (somadas por AND a qualquer permissiva). Assim a policy antiga deixa de autorizar sozinha:

```text
acesso = (permissiva antiga OR permissiva nova) AND restritiva
```

Restritiva por tabela (`TO authenticated`, todas as operações):
`(business_id IS NOT NULL AND is_business_member((select auth.uid()), business_id))
 OR (business_id IS NULL AND user_id = (select auth.uid()))`
— a segunda parte mantém os 4 órfãos visíveis apenas ao próprio dono, sem associá-los.

Permissivas novas (lado a lado com as antigas), por permissão:
| Tabela | Ler | Criar/editar/excluir |
|---|---|---|
| appointments | `view_agenda` | `edit_agenda` |
| clients | `manage_clients` ou `edit_agenda` | `manage_clients` |
| services | membro ativo | `manage_services` |
| staff_members | membro ativo | `manage_staff` |
| time_blocks | `view_agenda` | `edit_agenda` |
| tasks | membro ativo | membro ativo |
(Dono sempre passa via `is_business_owner`.)

- Efeito imediato: criador que saiu da empresa perde acesso; staff `ativo` passa a ver os dados da empresa conforme cargo; outra empresa continua bloqueada mesmo trocando IDs no navegador.
- Impacto: funcionário só consegue gravar após o frontend enviar/aceitar `business_id` (Fase A.5); donos não são afetados.
- Reversão: `DROP POLICY` das restritivas e novas permissivas → volta exatamente ao estado atual.

### A.4 Migration 4 — integridade composta
- `UNIQUE (id, business_id)` em clients, services, staff_members.
- FKs compostas em appointments `(client_id, business_id)`, `(service_id, business_id)`, `(staff_id, business_id)` e em time_blocks `(staff_id, business_id)`, criadas `NOT VALID`, conferidas por consulta e depois `VALIDATE`. Linhas com `business_id` nulo não são afetadas (MATCH SIMPLE).
- Mantém a FK `ON DELETE RESTRICT` de histórico (0008).
- Reversão: `DROP CONSTRAINT`, sem efeito em dados.

### A.5 Frontend (sem redesign)
- Consultas de clientes, serviços, tarefas, bloqueios, agenda e funcionários passam a filtrar por `business_id` do contexto ativo (preferência de navegação) e a enviá-lo nas gravações; o banco decide.
- Mensagens para `business_forbidden` / `business_context_required` reaproveitando o padrão de `appointment-errors.ts`.

### A.6 Validação (antes de remover policies antigas)
- Script com JWT real (conta descartável, empresas sintéticas A e B, como no teste E3): dono A vê só A; staff ativo com cargo X vê/edita só o permitido; staff pendente/inativo vê nada; usuário de B não lê nem altera A trocando IDs; órfãos visíveis só ao dono; FKs compostas recusam mistura de empresas; teardown por IDs fixos.
- Vitest + build após cada migration.
- **Só após aprovação dos resultados**: migration separada removendo as policies `auth.uid() = user_id`.

### A.7 Estimativa (aproximada, não garantida)
A.1–A.2: 2–3 · A.3–A.4: 2–3 · A.5: 2–3 · A.6: 1–2 → total da Fase A ~7–11.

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
| A Isolamento + RLS | 7–11 |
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
