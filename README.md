# AGENDLy — Projeto Mini SaaS (TCC)

Sistema web de agendamento e gestão para pequenos negócios e profissionais autônomos, desenvolvido no âmbito do **TCC — Desenvolvimento de um Mini SaaS (Trilhas 5)**[cite: 1, 3].

## 1. Identificação

* **Nome do sistema:** AGENDLy (escolhido por ser simples, moderno e alinhado à proposta de organização de agendas e rotinas)
* **Integrantes:** Ágatha e Maria Luiza
* **Divisão de atividades da equipe:**
  * **Base, dados e administração:** autenticação/onboarding, criação e configurações da empresa, serviços, equipe/profissionais, disponibilidade, cargos/permissões, segurança e isolamento multi-tenant
  * **Operação e experiência:** dashboard, calendário/agenda, agendamentos internos, clientes, fluxos de reserva, confirmação/cancelamento, usabilidade e responsividade
  * **Atuação conjunta:** revisão de banco e segurança antes de migrações, testes com contas distintas, integração contínua, evidências, decisões de escopo e preparação da demonstração[cite: 1, 3]

## 2. O Problema

Pequenos empreendedores e profissionais autônomos enfrentam dificuldades para centralizar compromissos, clientes, tarefas, entregas e datas importantes[cite: 3]. Quando as informações ficam espalhadas em ferramentas soltas — como cadernos e agendas físicas, WhatsApp, planilhas eletrônicas, calendários digitais ou memorização — aumentam os riscos de esquecimentos, atrasos, conflitos de horários e perda de dados[cite: 3].

O **AGENDLy** é voltado para pequenos negócios e profissionais autônomos (como barbearias, salões de beleza, manicures, cabeleireiros, personal trainers e negócios de encomendas/entregas, como confeitarias e lojas de personalizados) para centralizar em uma única plataforma o cadastro de clientes, serviços, profissionais, disponibilidade e agendamentos, com controle de acesso por empresa[cite: 1, 3].

## 3. Funcionalidades (MVP e Extras)

### MVP (obrigatórias)
* Cadastro, login e gerenciamento do negócio (conta individual, dados da empresa e horário de funcionamento)
* Painel inicial (Dashboard) com resumo do dia, próximas atividades, tarefas pendentes e atendimentos concluídos
* Gerenciamento de clientes (cadastro, consulta, edição, exclusão com preservação de histórico, busca por nome/telefone e visualização de agendamentos)
* Gestão de agendamentos (criar, visualizar, editar e atualizar estados como agendado, confirmado, em andamento, concluído, cancelado ou não compareceu, com validação de conflitos)
* Cadastro de serviços (nome, descrição/duração e preço) e agenda/disponibilidade (visualização por dia/semana/mês, disponibilidade/ocupado, intervalos, feriados e folgas)[cite: 1, 2, 3]

### Extras (funcionalidades futuras / faseadas)
* Histórico detalhado de clientes
* Agendamento online autônomo pelo cliente final com consulta de horários disponíveis e confirmação direta
* Notificações automáticas por WhatsApp ou e-mail
* Relatórios gerenciais avançados (volume de atendimentos, tarefas concluídas, cancelamentos e horários mais movimentados)[cite: 1, 2, 3]

## 4. Telas e Identidade Visual

* **Telas previstas:** Apresentação (landing page), Login e cadastro, Página inicial (Dashboard), Clientes, Compromissos (Agenda), Tarefas e entregas, Histórico de clientes e tela de verificação/aguardo conforme o estado de acesso[cite: 1, 2, 3].
* **Identidade visual:** Paleta com Ameixa (`#342638`), Açafrão (`#D7A64A`), Marfim (`#F3EEE5`), Lavanda (`#C9B9CB`) e Grafite (`#29252D`); tipografia Instrument Serif, DM Sans e IBM Plex Mono — preservando a identidade visual do produto nas melhorias e na navegação[cite: 1, 2, 3].

## 5. Tecnologias e Hospedagem

| Área / Serviço | Tecnologia / Plataforma | Finalidade no projeto |
| :--- | :--- | :--- |
| Frontend e build | React, TypeScript, Vite, Tailwind CSS / shadcn/ui | Interface responsiva, tipagem estática e componentes reutilizáveis |
| Agenda | FullCalendar | Exibição de compromissos e horários |
| Backend e banco | Supabase / PostgreSQL | Autenticação, banco de dados relacional e políticas/regras de acesso |
| Versionamento | Git e GitHub | Controle de versão e colaboração entre a equipe |
| Hospedagem | Cloudflare Pages e Supabase | Hospedagem web e banco gerenciado (com apoio de desenvolvimento e auditorias via Lovable)[cite: 1, 2, 3] |

## 6. Cronograma e Mudanças no Plano

* **Cronograma base do TCC:** Planejado inicialmente entre 12/11/2026 e 11/12/2026 (dividido por etapas de configuração e identidade visual, autenticação e negócios, clientes/serviços/profissionais, disponibilidade e agenda, agendamentos e conflitos, dashboard e integração, testes/publicação e revisão/apresentação)[cite: 1, 3].
* **Principais mudanças e ajustes ao longo do processo:**
  * Antecipação da data-limite operacional para 11/12/2026 e adoção de estratégia econômica de créditos na Lovable, priorizando o fluxo principal demonstrável e adiando itens secundários para proteger o MVP
  * Aplicação incremental de migrações e verificações de segurança (`0002`, `0004`, `0005`, `0006`, `0007`, além das migrações `0009` e `0010` identificadas no repositório), preservando registros órfãos/nulos até decisão específica sem exclusão automática
  * Incorporação de melhorias sugeridas após feedback do professor (Landing Page, fluxo de login/convites, Dashboard, Agenda, cargos personalizados e tarefas), mantendo pendências documentadas antes de alterar regras ou publicar[cite: 1, 2, 3]

## 7. Status dos Requisitos Mínimos do Mini SaaS (Trilhas 5)

1. **Cadastro e login de usuário:** Implementado e testado parcialmente em fluxos manuais (`CT-01` para acesso de proprietário e `CT-13` para conta sem perfil direcionada a `/aguardando`), com avanços na reivindicação de convites (`migration 0007`)[cite: 1].
2. **Funcionalidade principal:** Módulos e regras em evolução (como guarda de conflitos na `migration 0005` e preenchimento de `business_id` nas `migrations 0006` e `0009`), com validações e itens da especificação ainda em acompanhamento[cite: 1, 2].
3. **Isolamento de dados por usuário/empresa:** Parcialmente trabalhado com medidas como revogação de escrita de `anon` (`0002`), guarda de cargos privilegiados (`0004`), reivindicação de convites (`0007`) e guarda de contexto (`0010`), permanecendo pendências de isolamento multi-tenant completo (`T02`), concorrência (`T01`) e registros órfãos/nulos[cite: 1, 2].
4. **Layout responsivo:** Previsto na arquitetura e nos planos de interface e testes; requer conferência final em telas desktop e mobile[cite: 1, 2, 3].
5. **Online por link público:** Não confirmado como publicado nos documentos de acompanhamento[cite: 1].
6. **Instalável como PWA:** Pendente / a esclarecer na especificação de melhorias (`"VMP? (possibilitar baixar o site) — NÃO TEM"` marcado como `"AGUARDA DECISÃO"`)[cite: 2].

*(Observação: a diretriz geral do Trilhas 5 menciona grupos de 4 pessoas e apresentação final em 15/12/2026; vale confirmar com o professor a formação em dupla e os detalhes finais da apresentação.)*

## 8. Diário de Bordo

### 12/11/2026 a 20/11/2026 — Base inicial, autenticação e documentação
* **O que aconteceu:** Estruturação do projeto AGENDLy, identidade visual e commits `025e6a3` (autenticação e colaboração com Supabase) e `70a1fca` (documentos de requisitos, modelo de dados e checklist em `docs/`)[cite: 1, 3].
* **O que aprendemos:** Registrar requisitos e estrutura de dados cedo facilita comparar o plano inicial com o estado real do código e do banco[cite: 1].

### 02/12/2026 — Auditorias RLS, erro de URL no Supabase e sincronização Git
* **O que deu errado:** Auditorias apontaram riscos de isolamento e permissões (auto-inclusão em `business_members`, `EXECUTE` amplo em funções `SECURITY DEFINER`, `business_id` ausente ou anulável em tabelas e rotas sem guarda de perfil); na execução local, ocorreu erro `Invalid supabaseUrl` e havia alteração local em `src/pages/Auth.tsx` com a branch local um commit atrás do remoto[cite: 1].
* **Como resolvemos:** Fizemos inspeção somente leitura antes de sincronizar, executamos `git pull --ff-only origin main` preservando `src/pages/Auth.tsx`, registramos a correção do `Invalid supabaseUrl` relatada pela equipe e validamos a compilação (`npm run build`)[cite: 1].
* **O que aprendemos:** Inspecionar diferenças locais e commits pendentes antes de sincronizar o Git evita sobrescrever trabalho, e build sem erro não substitui teste real no navegador[cite: 1].

### 03/12/2026 — Etapa 1 de segurança, registros órfãos e feedback do professor
* **O que deu errado:** Havia risco de quebrar fluxos ativos ao revogar funções ou aplicar restrições antes da hora, além de três registros órfãos (um `appointment`, um `client` e um `service`) sem empresa identificável[cite: 1].
* **Como resolvemos:** Decidimos manter os três registros órfãos preservados sem exclusão automática, esclarecer a semântica de `staff_members.user_id` e `member_id`, organizar os apontamentos do professor por módulo e estabelecer regras de atualização documental[cite: 1].
* **O que aprendemos:** Alterações de banco e segurança exigem ordem cuidadosa, plano de rollback e preservação de dados existentes[cite: 1].

### 04/12/2026 a 05/12/2026 — Limite de créditos, privilégios de `anon` e proteção de cargos
* **O que deu errado:** O custo estimado de mudanças amplas excedia o saldo disponível de créditos na Lovable para o prazo de 11/12/2026, e havia risco de elevação de privilégios via `account_type` ou alteração de cargos privilegiados por gerentes[cite: 1].
* **Como resolvemos:** Adotamos intervenções pequenas e delimitadas: aplicamos a `migration 0002` (commit `d3b3573`) para remover escrita de `anon` nas 14 tabelas mantendo `SELECT` e a função de validação de código, e aplicamos a `migration 0004` (commits `e84aeba` / `acd61a9`) para restringir cargos privilegiados ao proprietário e ajustar `resolveAccess`[cite: 1].
* **O que aprendemos:** Quebrar correções em blocos pequenos e validar a lógica ajuda a economizar créditos e reduzir efeitos colaterais[cite: 1].

### 08/12/2026 a 10/12/2026 — Testes manuais, escopo E1–E5, migration 0007 e melhorias
* **O que deu errado:** Nos testes manuais, `CT-01` e `CT-13` avançaram nos itens verificados, mas `CT-16` ficou pendente (sem tela de entrada de código para adesão na captura analisada), um agendamento manteve `business_id` nulo após o backfill (`E2`) e a reivindicação de convites (`E3`) exigiu ajuste seguro no trigger de guardas[cite: 1].
* **Como resolvemos:** Aplicamos `0005` e `0006` (commit `0ba5a57`) com ajustes na Agenda (`E4`), aplicamos `0007` (commit `7102df4`) e validamos o fluxo mínimo de reivindicação de convite com conta, empresa e convite sintéticos e limpeza por UUID (`0,88` crédito consumido), além de consolidar a especificação de melhorias (v2.0) com base no feedback do professor e no repositório `AGENDLY-TCC` (`0009` e `0010`)[cite: 1, 2].
* **O que aprendemos:** Testar com dados sintéticos isolados e limpar exatamente os UUIDs criados permite validar o comportamento com segurança sem alterar registros reais[cite: 1].
  
## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
