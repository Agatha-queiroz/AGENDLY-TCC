# Roadmap
- [x] T13: FK RESTRICT aplicada (0008), erro de histórico tratado, 15 testes aprovados e registros preservados; exclusão validada em tabelas temporárias.
- [ ] T13: verificar a mensagem de exclusão bloqueada no navegador autenticado — depende de cenário descartável autorizado, sem excluir dados reais.
- [ ] Testes de navegador do vínculo de funcionários — aguardam contas de teste confirmadas (dono, funcionário pendente, ativo, inativo).
- [ ] Testes SQL como `authenticated` do trigger/RPC — o ambiente não permite assumir o papel; validar com contas reais.
- [ ] Pendências conhecidas: limite de tentativas de código; gerente pode editar permissões de cargos (custom_roles).
- [ ] Testes autenticados da correção de proprietário e cargos (migration 0004) — aguardam contas de teste confirmadas.
- [ ] E3 aplicado (0007); testes autenticados de reivindicação, negativos e concorrência — NÃO VALIDADOS, aguardam conta de teste.
- [ ] 1 agendamento (894c16ad…) sem empresa: dono da linha não tem empresa; aguarda decisão.
- [ ] Testes de conflito simultâneo e de edição pela agenda com conta logada — NÃO VALIDADOS.
