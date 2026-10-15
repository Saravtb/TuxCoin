# Diário de bordo — Banco de dados e acesso ao TuxCoin

**Responsável:** Yasmin  
**Período:** 07/10/2026 a 14/10/2026  
**Recurso principal:** PostgreSQL Flexible Server `tuxcoin-db`, no grupo de recursos `rg-tuxcoin`.

Este diário reúne as atividades de configuração, segurança e manutenção do banco de dados do TuxCoin, além dos procedimentos de acesso, consulta de usuários e preparação para movimentação de saldo. Nenhuma senha ou segredo deve ser registrado neste documento.

## 1. Revisão inicial do banco — 07/10/2026

### Backups e restauração

Acessei a área **Cópia de Segurança e Restauro** do recurso `tuxcoin-db` no Portal Azure. Na consulta inicial, o backup automático estava ativo, com sete backups concluídos e sem falhas. A retenção era de sete dias, e o ponto de restauração mais antigo disponível era de 01/10/2026.

O backup sob demanda não estava disponível no escalão Burstable. Por isso, a proteção dependia do backup automático e da restauração para um ponto no tempo. O teste de restauração ficou pendente, pois a restauração cria um novo servidor e, por o banco ser privado, é necessário configurar uma sub-rede delegada na VNet.

Em 09/10/2026, aumentei a retenção dos backups automáticos de sete para 14 dias, sem reiniciar o servidor nem causar impacto na aplicação.

### Rede, conexão e registros

O banco utiliza acesso privado pela VNet `rg-tuxcoin-vnet`, sem endpoint público. A sub-rede está delegada ao serviço `Microsoft.DBforPostgreSQL/flexibleServers`, e recursos como o App Service `tuxcoin-app` acessam o banco pela integração com a rede virtual. O Cloud Shell estava desabilitado no tenant, então o acesso administrativo foi realizado pelo console SSH do App Service.

Também conferi os parâmetros de segurança: `require_secure_transport` está ativado, exigindo SSL, e `log_connections` e `log_disconnections` estão ativados para registrar conexões e desconexões. Esses registros ajudam na rastreabilidade e em futuras auditorias ou atividades de pentest.

### Autenticação identificada

O servidor aceita autenticação Microsoft Entra e PostgreSQL. Na verificação inicial, a API utilizava o usuário `tuxcoinadmin`, que possui privilégios amplos no banco. A senha não foi alterada naquele momento para evitar interromper a aplicação. Como melhoria, ficou planejada a migração da API para Managed Identity e, posteriormente, a desativação da autenticação por senha.

## 2. Criação do usuário de aplicação com permissões limitadas

Em uma etapa posterior, acessei o banco pelo console SSH do `tuxcoin-app` e utilizei o `psql`, instalado por meio do pacote `postgresql-client`. Foi identificado que o cliente não permanece instalado após reinícios do container, sendo necessário reinstalá-lo.

No estado inicial observado, as tabelas `clientes`, `logs_auditoria` e `transacoes` pertenciam ao `tuxcoinadmin`, havia cinco clientes e ainda não existia um usuário específico para a aplicação.

A primeira tentativa de criação das permissões falhou porque o `tuxcoinadmin` não tem privilégio de superusuário no Azure para aplicar `NOSUPERUSER` pelo `ALTER ROLE`. A transação foi desfeita e a configuração foi refeita sem esses atributos, que não eram necessários.

Depois, criei o role `tuxcoin_app`, com login e senha aleatória gerada no momento. As permissões ficaram limitadas ao necessário:

- `clientes`: leitura e atualização somente das colunas `saldo_centavos` e `avatar_url`.
- `transacoes`: leitura, inserção e atualização somente da coluna `comprovante_url`.
- `logs_auditoria`: somente inserção.
- Sequences de `transacoes` e `logs_auditoria`: permissão `USAGE`.
- Nenhuma permissão de `DELETE` nas tabelas.

Conferi o role e as permissões com `\du` e `\dp`. No teste de login como `tuxcoin_app`, a consulta dos cinco clientes funcionou, enquanto as tentativas de excluir clientes e alterar o nome de um cliente foram bloqueadas com `permission denied`. Isso confirmou que as permissões estavam restringindo operações não autorizadas.

Apesar da criação do role, ele ainda não estava sendo utilizado pela API. A aplicação continuava conectando com `tuxcoinadmin`, e a troca da `DATABASE_URL` no App Service ficou pendente. Também foi reforçada a prática de tratar senhas compartilhadas por chat ou capturas de tela como comprometidas e substituí-las.

## 3. Reforço das regras e da estrutura do banco

O script `002_hardening.sql` foi aplicado como `tuxcoinadmin` em uma única transação, finalizada com `COMMIT`. Foram adicionadas regras para impedir saldos negativos, valores de transação não positivos, tipos de transação fora da lista permitida e saldos posteriores negativos. Também foi criada uma regra para validar a presença de destino nas transferências e impedir que a origem e o destino sejam iguais.

Além disso, foi garantida a unicidade dos e-mails sem diferenciar letras maiúsculas e minúsculas. O índice do extrato foi ajustado para consultar as transações por cliente e data, e um índice redundante foi removido.

A tabela `logs_auditoria` também recebeu triggers para bloquear `UPDATE`, `DELETE` e `TRUNCATE`, protegendo os registros contra alterações e exclusões. A conferência com `\d` mostrou as constraints, os índices e os triggers nas tabelas verificadas.

Ainda falta testar de forma controlada se todas as constraints rejeitam dados inválidos e se o bloqueio da exclusão dos logs funciona como esperado. Também é necessário incorporar as mudanças ao arquivo `db/schema.sql` do repositório, para que novos ambientes já sejam criados com essas proteções.

## 4. Acesso ao banco para consultas e manutenção — 14/10/2026

Para consultar o banco, utilizei o console SSH do App Service e a conexão com o banco `tuxcoin`, usando o usuário administrativo `tuxcoinadmin`. Confirmei que estava no banco correto por meio de `\dt`, que listou 21 tabelas, incluindo `clientes`, `contas`, `lancamentos`, `operacoes` e `transacoes`.

Durante o processo, ocorreram alguns erros de uso do terminal:

- Um comando de shell (`psql ... -f ...`) foi inserido dentro do próprio `psql`. Esse tipo de comando deve ser executado no terminal comum; `\r` foi usado para limpar a entrada pendente.
- O comando `\l` apresentou erro relacionado à coluna `daticulocale`, por diferença de versão entre o cliente `psql` e o servidor. Isso não impediu a confirmação do banco por meio de `\dt`.
- O container reiniciava e o `psql` precisava ser instalado novamente. Para facilitar o acesso, foi criado o script `psql-tuxcoin.sh`, que instala o cliente se estiver ausente, mostra o erro real de conexão, interrompe a tentativa quando a senha está incorreta e permite reconectar se a conexão cair. Com `-f` ou `-c`, executa o comando uma única vez, evitando repetição automática após uma queda.
- O aviso `debconf: delaying package configuration, since apt-utils is not installed` foi identificado como um aviso normal, não como falha da instalação.

Também foi criado o script `usuarios.sh`, que faz uma consulta somente de leitura e lista ID, nome, e-mail e saldo em reais. O script oculta contas encerradas e permite filtrar por nome ou e-mail, por exemplo, usando `yasmin` como argumento.

## 5. Preparação para adicionar saldo

Ao analisar a estrutura do projeto, identifiquei que o backend utiliza Node.js/Express, o frontend utiliza Next.js e o banco é PostgreSQL. O saldo principal fica na tabela `contas`, enquanto `operacoes` e `lancamentos` registram as movimentações. O extrato exibido no site utiliza a tabela `transacoes`.

A regra central de movimentação é a função `moverSaldo`, que registra cada operação com um débito e um crédito de mesmo valor. O cadastro cria uma conta com saldo zero, enquanto o `seed.js` credita R$ 1.000,00 para clientes de teste pelo fluxo da Tesouraria, com o tipo `saldo_inicial`.

Uma primeira alternativa foi alterar o cadastro para conceder saldo de boas-vindas automaticamente, por meio da variável `SALDO_INICIAL_CADASTRO_CENTAVOS`. Essa ideia foi descartada porque o objetivo era realizar a alteração pelo banco, sem modificar o código do projeto. O arquivo compactado com essa mudança não foi utilizado, e o projeto original permaneceu sem essa alteração.

Em vez de atualizar apenas o campo de saldo, foi preparado o arquivo `adicionar_saldo.sql`, com um bloco `DO $$` para registrar o crédito dentro de uma transação. O procedimento transfere o valor da conta Tesouraria para a conta corrente do cliente e registra a operação, os dois lançamentos e a linha no extrato. O gatilho atualiza o campo de saldo espelhado em `clientes.saldo_centavos`. Se ocorrer uma falha durante a transação, as alterações não devem ser gravadas parcialmente.

Essa abordagem evita fazer um `UPDATE` isolado no saldo, o que poderia deixar o valor diferente da soma dos lançamentos e gerar divergência na reconciliação feita por `reconciliar.js`.

### Conta selecionada

A pesquisa por “yasmin” retornou duas contas:

- **ID 3:** `yasmin@tuxcoin.test`, conta de teste do seed, com saldo de R$ 0,00.
- **ID 12:** `limayasgomes@gmail.com`, cadastro real, com saldo de R$ 46,90.

A decisão registrada foi creditar **R$ 1.000,00 (100.000 centavos) na conta de teste de ID 3**, `yasmin@tuxcoin.test`. O bloco SQL foi preparado com esses dados, mas ainda não há confirmação registrada de que foi executado com sucesso. Portanto, o crédito não deve ser tratado como concluído até verificar o resultado no banco.

## 6. IAM e organização dos acessos

Durante a montagem, foi observado que Giovanni, Laura, Luiz e Yasmin apareciam como **Proprietário** do grupo de recursos `rg-tuxcoin`, enquanto Sara herdava acesso da assinatura. Essa configuração temporária não correspondia à `docs/matriz-acesso.md`, que previa uma função por pessoa em cada recurso e o papel de Contribuidor para Sara no grupo.

A decisão foi retornar à configuração prevista na matriz antes do pentest e só então registrar as capturas de tela dos acessos. Antes de remover os acessos temporários, é necessário concluir as tarefas que dependem do console do `tuxcoin-app`, incluindo a troca da `DATABASE_URL` e a atualização das senhas do seed.

## 7. Arquivos e scripts criados ou utilizados

- `002_hardening.sql`: regras, índices e triggers de proteção do schema.
- `adicionar_saldo.sql`: procedimento transacional para creditar saldo pelo livro-razão.
- `psql-tuxcoin.sh`: facilita a conexão ao PostgreSQL pelo console SSH.
- `usuarios.sh`: consulta e filtra clientes sem alterar dados.
- `db/schema.sql`: arquivo do repositório que ainda precisa receber as alterações de hardening.
- `TuxCoin-saldo-inicial.zip`: alteração de cadastro descartada; não foi utilizada.

## 8. Cuidados e riscos identificados

- O banco é de produção; antes de executar um crédito, conferir cuidadosamente a conta, o e-mail e o valor. Créditos não devem ser tratados como algo que pode simplesmente ser apagado; correções devem seguir o processo de estorno adequado.
- O crédito escolhido sai da Tesouraria, que ficará negativa pelo valor movimentado. Esse comportamento é esperado no fluxo descrito e também ocorre no seed.
- Depois de qualquer crédito, conferir se `saldo_centavos`, os lançamentos e o saldo espelhado estão consistentes.
- A senha do banco não deve ser gravada em scripts ou no diário. O script de conexão solicita a senha durante a execução e a mantém apenas na sessão do terminal.
- O usuário `tuxcoinadmin` ainda é utilizado pela API e tem privilégios amplos. A migração para `tuxcoin_app` continua pendente.
- A senha do banco permanece nas Application Settings do App Service; a melhoria planejada é utilizar Key Vault ou Managed Identity.
- A retenção de backup está em 14 dias, mas ainda não foi feito o teste de restauração. O escalão Burstable não permite backup sob demanda.
- Os logs atuais registram conexões, mas, sem `pgaudit`, não registram todos os comandos SQL. Os clientes também não têm MFA.
- No modo de demonstração, o código de verificação aparece na tela. Conceder saldo grátis automaticamente a novas contas poderia permitir a criação repetida de contas para obter saldo indevidamente.

## 9. Pendências

- [ ] Confirmar que o bloco de `adicionar_saldo.sql` foi executado para a conta de teste ID 3, verificando o `NOTICE: OK` e o saldo esperado de 100.000 centavos.
- [ ] Confirmar que `psql-tuxcoin.sh` abre a conexão com o banco corretamente depois da instalação do cliente.
- [ ] Testar o `usuarios.sh` e confirmar os resultados da consulta e do filtro.
- [ ] Trocar a `DATABASE_URL` do App Service para usar `tuxcoin_app` e testar login, saldo, extrato, transferência, comprovante e avatar.
- [ ] Testar as constraints com dados inválidos e confirmar que os logs de auditoria rejeitam `UPDATE`, `DELETE` e `TRUNCATE`.
- [ ] Conferir as permissões de `PUBLIC` antes de aplicar qualquer `REVOKE`, evitando bloquear o acesso necessário.
- [ ] Trocar as cinco senhas de teste do seed por senhas fortes e diferentes antes do pentest.
- [ ] Incorporar constraints, índices e triggers ao `db/schema.sql`.
- [ ] Realizar o teste de restauração do backup, após preparar a sub-rede delegada na VNet.
- [ ] Criar alerta de armazenamento para `storage_percent` acima de 80%.
- [ ] Ajustar o IAM conforme a matriz de acesso e registrar as evidências antes do pentest.

## 10. Próximos passos

A prioridade é confirmar o estado real do crédito preparado, testar os scripts de acesso e consulta e, em seguida, concluir a migração da API para o usuário de mínimo privilégio. Depois, devem ser finalizados os testes de segurança do schema, o teste de restauração e a revisão do IAM antes do pentest.

## 11. Conferência com o repositório do Git

Depois de reunir os diários, conferi as informações com o ZIP `TuxCoin-main` enviado em 14/10/2026. Essa verificação ajuda a separar o que está documentado no código do que foi feito diretamente no ambiente da Azure.

### Estrutura do saldo e movimentações

No repositório, confirmei que a função responsável por movimentar dinheiro fica em `backend/src/ledger/moverSaldo.js`. O próprio código indica que as rotas não devem alterar o saldo por conta própria. A função valida o valor e o tipo de operação, inicia uma transação, registra a operação e os lançamentos de débito e crédito, além de controlar idempotência e travar as contas durante a movimentação. Correções devem ser feitas por estorno, com um lançamento contrário, e não apagando o histórico.

A migração `backend/db/migrations/002_livro_razao.sql` cria as tabelas `contas`, `operacoes` e `lancamentos`, além de índices e uma proteção para impedir `UPDATE` e `DELETE` nos lançamentos. A migração `004_cutover_saldo.sql` faz parte da transição para esse modelo de livro-razão. Isso complementa o `backend/db/schema.sql`, que contém a estrutura base de `clientes`, `transacoes` e `logs_auditoria`, mas não apresenta sozinho todas as tabelas criadas pelas migrações.

### Saldo inicial do seed

No arquivo `backend/db/seed.js`, confirmei que o saldo de demonstração é definido como `100000` centavos (R$ 1.000,00) e é creditado usando `moverSaldo`, com origem na Tesouraria e tipo `saldo_inicial`. O seed cria cinco clientes fictícios e não credita novamente saldo para um e-mail que já existe, porque usa `ON CONFLICT (email) DO NOTHING`.

### Diferenças entre o repositório e o ambiente Azure

O ZIP enviado não contém os arquivos `002_hardening.sql`, `adicionar_saldo.sql`, `psql-tuxcoin.sh` nem `usuarios.sh`. Portanto, eles devem ser tratados como arquivos/procedimentos preparados ou usados durante o trabalho fora desse ZIP, e não como parte confirmada do repositório. O diário registra que o hardening foi aplicado no banco; entretanto, a incorporação dessas constraints, índices e triggers ao schema versionado continua pendente, conforme a lista de tarefas.

O repositório confirma a existência do fluxo oficial de movimentação e das migrações do livro-razão, mas não comprova que o bloco de `adicionar_saldo.sql` foi executado no banco de produção. A confirmação continua pendente e deve ser feita consultando o resultado real no banco. Da mesma forma, a existência de um role ou de uma configuração no diário não significa que a API já esteja usando esse role: a troca da `DATABASE_URL` para `tuxcoin_app` permanece registrada como pendência.

## Observação sobre o estado das atividades

Este diário reúne evidências de duas fontes: os registros das atividades realizadas no ambiente Azure e a leitura do código do repositório. Quando o código confirma como uma funcionalidade foi implementada, isso não substitui a confirmação de que uma operação específica foi executada em produção. Por esse motivo, o crédito de R$ 1.000,00, a troca de credenciais da API, os testes pendentes e a restauração de backup continuam marcados como não confirmados ou pendentes até haver evidência da execução.
