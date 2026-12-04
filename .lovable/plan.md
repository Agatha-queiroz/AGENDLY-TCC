# Diagnóstico direcionado de bloqueadores do MVP (somente leitura, 04/12/2026)

Base: leitura de código (`src/routes/**`, `src/lib/**`), migrations e consultas read-only ao banco nesta sessão. Itens sem evidência própria nesta sessão estão marcados como "não verificado agora".

## H. Intervenção `d3b3573` — intacta
- `git log`: `d3b3573` é o HEAD; migration `0002_revoke_anon_write_privileges.sql` presente.
- `anon` sem privilégio além de SELECT: 0 concessões de escrita.
- `authenticated`: CRUD nas 14/14 tabelas (`has_table_privilege`). Obs.: `information_schema.role_table_grants` retorna 0 para `authenticated` ao usuário de leitura — é limitação de visibilidade da view, não perda de grant.
- `validate_business_access_code(text)`: EXECUTE para anon = true.

## A. Confirmados que bloqueiam o MVP
| ID | Status | Evidência | Consequência | Menor correção |
|---|---|---|---|---|
| T01 | Confirmado | Sem EXCLUDE/trigger em `appointments`; `btree_gist` ausente; agenda.tsx faz `insert/update` direto. **Já existe 1 par sobreposto** no banco | Dois clientes no mesmo profissional/horário | RPC `create/update_appointment` com `pg_advisory_xact_lock(staff_id)` + checagem de sobreposição (status ≠ cancelado/nao_compareceu). Saneamento do par existente antes de qualquer constraint |
| T02 | Confirmado | Policies de appointments/clients/services/staff_members/time_blocks/tasks = `auth.uid()=user_id`; clients/services sem `business_id`; 8 appointments com `business_id` NULL | Funcionário não vê agenda da empresa; isolamento depende do dono | Adicionar `business_id` (nullable + backfill pelo dono), policies por `is_business_member`/`has_business_permission` |
| T04/T07 | Confirmado | INSERT de `business_members` aceita `user_id=auth.uid() AND member_role='staff'` sem código; status default `ativo`; sem UNIQUE `(business_id,user_id)` | Qualquer conta entra em qualquer empresa (conhecendo o UUID) | RPC `claim_staff_invite(code)`; remover ramo de auto-inclusão; UNIQUE parcial |
| T05 | Confirmado | `funcionarios.tsx:99` chama `ensureOwnerBusiness(user)` para qualquer usuário logado; cria empresa + membro owner + cargos se não houver | Funcionário/cliente que abre "Funcionários" vira dono de empresa nova | Chamar só quando `profiles.account_type='owner'`; senão carregar empresa via membership |
| T06 | Confirmado | `auth.tsx:265` só bloqueia `inativo`; `route.tsx` não checa status | Pendente entra no painel (dados vazios hoje só porque RLS é por dono) | Guard no layout autenticado: pendente → tela "aguardando aprovação" |
| T14 | Confirmado | `auth.tsx:136/192` insere `business_members` logo após `signUp`; sem sessão quando há confirmação de e-mail → falha silenciosa | Cadastro de dono/funcionário fica incompleto | Mover vínculo para pós-login (RPC idempotente) |

## Parcial / precisa de decisão
- T03 Parcial: rotas exigem sessão (`route.tsx beforeLoad`), mas menu e páginas não filtram por perfil. Necessário depois de T02 (sem isso, staff vê telas vazias). Correção: filtrar NAV_ITEMS por permissões.
- T09 Parcial: time_blocks/feriados são exibidos, não impedem agendamento. Incluir na RPC do T01 (mesma checagem).
- T11 Parcial: switch "Ocupado" altera `is_available` e não bloqueia. Incluir na RPC do T01.
- T12 Parcial: `end_time` digitado manualmente; sem CHECK `end_time > start_time`. Incluir na RPC (calcular por duração) — baixo custo.
- T13 Confirmado, baixa urgência: FK `appointments.client_id ON DELETE CASCADE`; `clientes.tsx:95` deleta → apaga histórico. Menor correção: trocar para `RESTRICT` + mensagem na UI.
- T17 Parcial: há CHECK de status em appointments; faltam UNIQUE de membros e CHECK de horário (cobertos acima).

## B. Já resolvidos / não encontrados
- Escrita por `anon` (TRUNCATE etc.): resolvido em `d3b3573`.
- T24: logout faz `cancelQueries` + `queryClient.clear()` (`route.tsx:59-60`). Cache não vaza entre contas no mesmo navegador. Keys sem `business_id` só importarão com multiempresa por usuário (fora do MVP).
- Empresas duplicadas por dono: 0 hoje (3 empresas).
- T22: `todayISO`/`toISODate` usam data local, sem conversão UTC → sem deslocamento de dia encontrado. Colunas `date`/`time` sem fuso — aceitável para o MVP de fuso único.

## C. Adiáveis
- T08 horário de funcionamento: `opening_hours` é texto livre; validar exige estruturar. Usar `staff_schedules` na RPC se já preenchido; senão adiar.
- T10 compatibilidade profissional×serviço (`staff_services`): adiar ou checar na RPC se a tabela estiver em uso.
- T16 expiração/limite de tentativas de convite: adiar; manter código atual + aprovação.
- T18 dashboard: conta "hoje" sobre `limit(25)` a partir de hoje — só erra com >25 agendamentos no dia. Correção de 1 linha, baixa prioridade.
- T19: `agenda.tsx:265` pré-seleciona `clients[0]` — risco de agendar no cliente errado. Correção de 1 linha (iniciar vazio + validação). Barato, pode entrar junto do T01.
- Centavos, multisserviço, reserva pública, default privileges, EXECUTE amplo dos helpers.

## D. Ordem mínima
```text
1 T04/T07 + T14 (fechar auto-inclusão, RPC claim, vínculo pós-login)
2 T05 + T06 (guards de frontend; dependem de 1)
3 T02 (business_id + RLS por membro; depende de 1)
4 T01 + T09 + T11 + T12 + T19 (RPC de agendamento; depende de 3 para business_id)
5 T03 (menu por permissão; depende de 3)
6 T13, T18 (independentes, quando sobrar crédito)
```

## E. Estimativa (não garantida)
| Bloco | Plan | Build |
|---|---|---|
| 1 T04/T07/T14 | 2–3 | 6–9 |
| 2 T05/T06 | 0–1 | 2–4 |
| 3 T02 | 3–4 | 10–15 |
| 4 T01 pacote | 2–3 | 8–12 |
| 5 T03 | 0–1 | 2–4 |
| 6 T13/T18 | 0 | 2–3 |
Total aproximado: 7–12 Plan, 30–47 Build.

## F. Agrupamento
- Pode agrupar: bloco 2 (só frontend); T01+T09+T11+T12+T19 (mesma RPC e mesmo formulário); T13+T18.
- Isolar: bloco 1 (mexe em policy de INSERT e fluxo de cadastro) e bloco 3 (troca de policies nas tabelas operacionais — maior risco de regressão; preview e publicado usam o mesmo banco).

## G. Testes mínimos do MVP
1. Dono cadastra, confirma e-mail, entra, vê empresa/código (1 empresa só).
2. Funcionário entra com código: ativo ou pendente; pendente não vê painel.
3. Conta sem código não consegue se inserir em `business_members`.
4. Funcionário ativo vê agenda da própria empresa e nada da empresa B.
5. Dois agendamentos sobrepostos no mesmo profissional: segundo rejeitado (inclusive em chamadas simultâneas).
6. Agendamento em folga/feriado/bloqueio/profissional indisponível: rejeitado.
7. Funcionário/cliente abrindo "Funcionários" não cria empresa.
8. Testes automatizados (vitest) para a regra de sobreposição e de status de vínculo. Hoje existe só 1 teste de rota (T26 confirmado).

## Declaração
Nenhuma alteração no banco, código, policies ou Git. Apenas este plano foi atualizado (o anterior foi arquivado em `.lovable/plan/`).
