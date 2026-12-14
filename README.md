# AGENDLY — Projeto Mini SaaS (TCC)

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

O **AGENDLY** é voltado para pequenos negócios e profissionais autônomos (como barbearias, salões de beleza, manicures, cabeleireiros, personal trainers e negócios de encomendas/entregas, como confeitarias e lojas de personalizados) para centralizar em uma única plataforma o cadastro de clientes, serviços, profissionais, disponibilidade e agendamentos, com controle de acesso por empresa[cite: 1, 3].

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

  
## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
