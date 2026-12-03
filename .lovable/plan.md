# Etapa 1 — Segurança e vínculo de funcionários (plano técnico)

## Diagnóstico confirmado nesta revisão (somente leitura)
- `business_members` INSERT: `WITH CHECK` contém `(user_id = auth.uid() AND member_role = 'staff')` sem validar código nem status; `status` default `'ativo'` → qualquer usuário autenticado entra como funcionário ativo de qualquer empresa.
- `appointments`, `clients`, `services`, `staff_members`, `tasks`, `time_blocks`: única política `ALL ... auth.uid() = user_id` → funcionários não veem nada da empresa.
- `business_id`: NOT NULL em business_members, custom_roles, staff_services, staff_schedules, business_holidays, availability_requests; NULLABLE em `staff_members` e `appointments` (14 agendamentos com NULL); AUSENTE em `clients` (7 linhas), `services` (5), `tasks`, `time_blocks`.
- Funções SECURITY DEFINER (`is_business_owner`, `is_business_member`, `has_business_permission`, `validate_business_access_code`, `generate_business_code`, `handle_new_user_profile`): EXECUTE para PUBLIC, `anon` e `authenticated`.
- Já existe 1 duplicidade (mesmo business_id + e-mail) em `business_members`.
- Fluxo atual: `funcionarios.tsx` cria `business_members` (user_id NULL, pendente) + `staff_members`; `auth.tsx` faz `signUp` e logo depois `INSERT` em `business_members` (linhas ~136/192/254). Com confirmação de e-mail não há sessão após `signUp`, então o INSERT falha ou, quando passa, duplica o registro.

## Arquivos e tabelas modificados
- Banco: business_members, staff_members, appointments, clients, services, time_blocks, tasks (opcional business_id), funções auxiliares.
- `src/routes/auth.tsx` — remover INSERTs diretos; chamar RPC de vínculo após sessão.
- `src/routes/_authenticated/funcionarios.tsx` — convite via RPC; consultas por `business_id`.
- `src/routes/_authenticated/route.tsx` — após login, executar vínculo pendente (`claim`) uma vez.
- `src/lib/permissions.ts` — `ensureOwnerBusiness` passa a não inserir member direto (usa RPC de criação).
- Telas que gravam clients/services/appointments/time_blocks (`clientes.tsx`, `servicos.tsx`, `agenda.tsx`, `dashboard.tsx`) — enviar `business_id`.
- `src/integrations/supabase/types.ts` é regenerado automaticamente.

## Migrações SQL (aditivas, em ordem)
M1 — Saneamento sem perda
- Preencher `appointments.business_id` e `staff_members.business_id` a partir de `businesses.user_id = user_id`.
- Resolver a duplicidade: manter o registro com `user_id` preenchido (ou o mais antigo) e repontar `staff_members.member_id`; marcar o outro `status='removido'` (sem DELETE). Validar antes com SELECT.
- `ALTER COLUMN business_members.status SET DEFAULT 'pendente'`.
- Índices únicos parciais: `(business_id, user_id) WHERE user_id IS NOT NULL` e `(business_id, lower(email)) WHERE status <> 'removido'`.

M2 — Estrutura multi-tenant
- `ADD COLUMN business_id uuid REFERENCES businesses(id)` em clients, services, time_blocks; backfill pelo dono; depois `SET NOT NULL` em clients, services, time_blocks, appointments, staff_members.
- Trigger `BEFORE INSERT` que preenche `business_id` quando vier nulo (compatibilidade durante a transição do frontend) e valida que o usuário é membro.
- `tasks`: manter pessoal (por `user_id`) no MVP; `business_id` opcional fica em Optional ideas.

M3 — RPCs (SECURITY DEFINER, `search_path=public`)
- `invite_business_member(_business_id, _email, _full_name, _phone, _custom_role_id)` → exige `manage_staff`; cria member pendente + staff_member na mesma transação; rejeita e-mail já ativo.
- `claim_staff_invite(_access_code text)` → usa `auth.uid()` e o e-mail do JWT; `SELECT ... FOR UPDATE` no member pendente da empresa com mesmo e-mail e `user_id IS NULL`; faz UPDATE (`user_id`, status `ativo` ou `aguardando_aprovacao` conforme `require_staff_approval`) e liga `staff_members`; se não houver convite e a empresa exigir aprovação, cria pedido pendente; nunca cria duplicado (índice único garante). Retorna o status.
- `create_owner_business(_name, _phone, _category)` → cria business + member owner + cargos padrão atomicamente (substitui os 3 inserts de `ensureOwnerBusiness`).
- `approve_business_member(_member_id, _approve bool)` → exige `manage_staff`.
- Código do convite gravado em `raw_user_meta_data` no `signUp`; o `claim` roda após o primeiro login confirmado (resolve a confirmação de e-mail).

M4 — Permissões de funções
- `REVOKE EXECUTE ... FROM PUBLIC, anon` em todas; `GRANT EXECUTE TO authenticated, service_role`.
- `handle_new_user_profile`: revogar de todos (só o trigger usa).
- `validate_business_access_code`: só authenticated; retornar apenas nome (não `business_id`) para reduzir enumeração.

M5 — RLS (substituição)
Remover:
- `business_members` "Owners and managers can insert members" (com ramificação vulnerável).
- "Users manage own appointments/clients/services/staff/time blocks".
Criar (todas `TO authenticated`):
- business_members INSERT: apenas `has_business_permission(..,'manage_staff')` (auto-vínculo só via RPC).
- businesses: manter política do dono + SELECT para `is_business_member`.
- clients: SELECT `has_business_permission(view_agenda) OR manage_clients`; INSERT/UPDATE/DELETE `manage_clients`.
- services: SELECT `is_business_member`; escrita `manage_services`.
- staff_members: SELECT `is_business_member`; escrita `manage_staff`; UPDATE do próprio `is_available` via RPC futura (Etapa 3).
- appointments: SELECT `view_agenda` (profissional sem edit_agenda vê os próprios: `staff_id` ligado ao seu member); escrita `edit_agenda`.
- time_blocks: SELECT `is_business_member`; escrita `edit_agenda` ou dono do bloqueio do próprio staff.
- tasks: mantém `auth.uid() = user_id`.
- Todas as políticas exigem `status='ativo'` via `is_business_member` (pendente não acessa nada).
- profiles: SELECT adicional para colegas da mesma empresa (nome/e-mail da equipe).

## Ordem segura de implementação
```text
M1 saneamento → M4 grants → M3 RPCs → frontend usa RPCs (auth/funcionarios/permissions)
 → M5 remove brecha INSERT → M2 business_id + frontend envia business_id → M5 RLS operacional → testes
```
A brecha do INSERT é fechada logo que o cadastro passar a usar `claim_staff_invite`, evitando quebrar o fluxo atual.

## Riscos e dependências
- Remover políticas antigas antes do frontend enviar `business_id` esvazia telas → usar trigger de preenchimento e trocar políticas na mesma migração.
- Recursão RLS: helpers SECURITY DEFINER evitam; não consultar business_members direto em políticas.
- Revogar `anon` impede futura página pública — será tratada por RPC específica pós-MVP.
- Duplicidade existente precisa decisão: manter o registro vinculado.
- Confirmação de e-mail continua ativa; vínculo ocorre no primeiro login.

## Testes (SQL com `set role authenticated` + JWT simulado, e no navegador)
- Owner: vê/edita tudo da própria empresa; convida funcionário; aprova; cargos personalizados preservados.
- Funcionário ativo: vê agenda/serviços/clientes conforme cargo; Recepcionista cria agendamento; Profissional sem edit_agenda não edita; não vê Funcionários sem manage_staff.
- Funcionário pendente: login funciona, 0 linhas em todas as tabelas operacionais, mensagem "aguardando aprovação".
- Usuário de outra empresa: 0 linhas de A; INSERT em business_members de A negado; UPDATE/DELETE com ids de A afeta 0 linhas; `claim` com código de A sem convite não ativa.
- Regressão: cadastro novo de owner, convite → signup → confirmação → login → vínculo único (1 linha), `bunx vitest run`.

## Estimativa de créditos
| Alteração | Créditos |
|---|---|
| M1 saneamento + índices | 3–5 |
| M4 grants | 1–2 |
| M3 RPCs (4 funções) | 6–9 |
| Frontend auth/funcionarios/permissions | 8–12 |
| M2 business_id + trigger + telas | 7–10 |
| M5 RLS novas/remoções | 5–8 |
| Testes multi-perfil | 5–8 |
| Total | ~35–54 |

## Optional ideas
- `tasks.business_id` para tarefas compartilhadas.
- Limite de tentativas em `validate_business_access_code`.
