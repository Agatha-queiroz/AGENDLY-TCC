# Auditoria pós-Build d3c01cd — vínculo de funcionários (somente leitura)

Base: leitura em 05/12/2026 de pg_policies, pg_indexes, pg_trigger, pg_proc (ACL), dados agregados e código. Nenhum teste autenticado foi executado.

## 1. Estado real no banco (confere com a migration 0003)
- Índice `business_members_business_user_uniq`: UNIQUE (business_id, user_id) WHERE user_id IS NOT NULL — aplicado.
- Trigger `business_members_guard`: BEFORE INSERT OR UPDATE, FOR EACH ROW, função `guard_business_member_change()` (SECURITY DEFINER, search_path ''). EXECUTE só postgres/service_role.
- `join_business_with_code(text)`: SECURITY DEFINER, search_path ''; EXECUTE só authenticated/service_role (anon sem acesso). Insere staff/sem cargo com status conforme `require_staff_approval`, ON CONFLICT DO NOTHING, retorna o status real.
- Policies de business_members:
  - SELECT: `user_id = auth.uid() OR is_business_member(auth.uid(), business_id)`
  - INSERT: `has_business_permission(..,'manage_staff') OR (user_id = auth.uid() AND member_role='owner' AND empresa pertence a auth.uid())`
  - UPDATE: manage_staff (USING e CHECK)
  - DELETE: manage_staff AND member_role <> 'owner'
- Dados: owner/ativo 2; staff/pendente sem conta 3; staff/ativo sem conta 1; 2 contas sem profile.
- ACL a revisar: `has_business_permission`, `is_business_member`, `is_business_owner`, `validate_business_access_code`, `generate_business_code` e `handle_new_user_profile` continuam executáveis por anon e authenticated.

## 2. Riscos (classificação por leitura estática; nenhum item "comprovado por execução")
| # | Risco | Resultado |
|---|---|---|
| 1 | Inserir vínculo sem código | Não comprovado (estático: bloqueado pela policy INSERT) |
| 2 | Funcionário alterar user_id/business_id | Não comprovado (estático: trigger impede; staff sem manage_staff nem passa no UPDATE) |
| 3 | Gerente promover a owner | Não comprovado (estático: `owner_role_forbidden`) |
| 4 | Gerente editar/excluir owner | Não comprovado (estático: `owner_member_protected` + DELETE com member_role<>'owner'). Ressalva: proteção depende de member_role='owner'; dono real com linha de outro tipo não é protegido |
| 5 | Gerente atribuir cargo privilegiado | **Vulnerável (indireto)**: o trigger checa as permissões do cargo no momento, mas o gerente pode editar `custom_roles` (policy manage_staff) e tornar privilegiado um cargo já atribuído |
| 6 | Cargo de outra empresa | Não comprovado (estático: `role_not_in_business`) |
| 7 | Reativar vínculo inativo sem autorização | Não comprovado (estático: RPC não altera vínculo existente; UPDATE exige manage_staff). Gerente pode reativar — comportamento autorizado |
| 8 | Duplicidade e require_staff_approval | Não comprovado (estático: índice + ON CONFLICT; status condicional). Convites com user_id nulo não são unificados com a conta que entra por código |
| 9 | Usuário sem profile | Não comprovado (RPC lança `profile_missing`; frontend mostra `no_profile`) |
| 10 | Owner real sem profile | Não comprovado (reconhecido por `businesses.user_id`; permissões derivam de is_business_owner) |

Achados adicionais:
- **Médio — bypass da tela de espera**: `resolveAccess` trata `profiles.account_type='owner'` como owner, e o usuário pode editar o próprio profile (policy UPDATE). Um funcionário pendente/inativo pode alterar esse campo e entrar no painel; não ganha dados de outra empresa (RLS), mas `funcionarios.tsx` criaria uma empresa nova para ele. O mesmo vale no cadastro, onde `account_type` vem de metadados do cliente.
- **Baixo/médio — enumeração**: `has_business_permission`/`is_business_*` aceitam qualquer UID e são executáveis por anon; `validate_business_access_code` (anon) sem limite de tentativas retorna id e nome da empresa.
- **Baixo**: no cadastro de Owner, os inserts de business_members e custom_roles não checam erro.

## 3. Frontend × banco
- `_authenticated/route.tsx` e `aguardando.tsx` usam `resolveAccess`, coerentes com o banco, exceto pelo uso de `account_type` (acima).
- `funcionarios.tsx`: gestão só para `isOwner`. O banco permite manage_staff em business_members, staff_schedules, staff_services e custom_roles, mas `staff_members`, `services` e `clients` ainda têm policy `auth.uid() = user_id` (só o dono). Liberar para o gerente hoje geraria falhas parciais (por ex. ativar membro atualiza business_members mas falha em staff_members). A restrição atual é mais segura até a Etapa de RLS multiempresa.

## 4. Testes pendentes (não executados)
Login, cadastro com confirmação de e-mail, ingresso por código, aprovação, bloqueio, alteração de vínculo e tentativa de elevação de privilégios — todos pendentes.

## 5. Roteiro mínimo de contas controladas (e-mails de teste próprios, sem senhas no chat)
- A: proprietário da Empresa 1 (cadastro Owner).
- B: funcionário com código, empresa com aprovação ligada → espera `pendente` e `/aguardando`.
- C: funcionário aprovado por A → painel; tentar UPDATE do próprio `business_id`/`member_role` (espera erro).
- D: funcionário inativado por A → `/aguardando`; repetir o código (espera continuar inativo).
- E: gerente (cargo Gerente) → tentar promover a owner, editar/excluir A, atribuir cargo privilegiado, cargo da Empresa 2, editar permissões de cargo (espera falha; hoje esta última passa).
- F: proprietário da Empresa 2 → não ver nada da Empresa 1.
- G: conta sem profile → ingresso por código deve dar "perfil incompleto".
- Extra: B altera o próprio `account_type` para owner → hoje entra no painel (confirma o achado).

## 6. Correções estritamente necessárias (não implementadas)
1. `resolveAccess`: não conceder owner por `account_type`; owner só por `businesses.user_id` ou vínculo owner ativo. Opcional: impedir que o usuário altere `account_type`.
2. custom_roles: permitir que só o dono real altere cargos que dão manage_staff/manage_settings (trigger ou policy).
3. Revogar EXECUTE de anon nos helpers; em seguida, fazê-los usar só auth.uid() (sem consultar outro UID).
4. Limite de tentativas no código (pode ficar para depois do MVP).

## Estimativa de créditos
- 1 (frontend + pequena migration opcional): 3–5
- 2 (trigger em custom_roles): 4–6
- 3 (revogar anon; refatorar helpers): 3–5 / 8–12
- Testes com as contas acima: 5–8
Total provável: 15–25.

## Conclusão
O Build d3c01cd pode ir para testes controlados, mas o achado de `account_type` (correção 1) e o de cargos editáveis (correção 2) devem ser corrigidos antes de considerar a Etapa validada. Nada foi alterado nesta auditoria.
