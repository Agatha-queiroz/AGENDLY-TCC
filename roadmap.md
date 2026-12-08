# Roadmap
- [ ] Testes de navegador do vínculo de funcionários — aguardam contas de teste confirmadas (dono, funcionário pendente, ativo, inativo).
- [ ] Testes SQL como `authenticated` do trigger/RPC — o ambiente não permite assumir o papel; validar com contas reais.
- [ ] Pendências conhecidas: limite de tentativas de código; gerente pode editar permissões de cargos (custom_roles).
- [ ] Testes autenticados da correção de proprietário e cargos (migration 0004) — aguardam contas de teste confirmadas.
- [ ] E3 (convite pendente) bloqueado: `business_members_guard` impede preencher `user_id` de convite existente; precisa de autorização para ajustar o trigger.
- [ ] 1 agendamento (894c16ad…) sem empresa: dono da linha não tem empresa; aguarda decisão.
- [ ] Testes de conflito simultâneo e de edição pela agenda com conta logada — NÃO VALIDADOS.
