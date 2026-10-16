# Diário de bordo: Laura

## 06/10/2026: Análise e implementação de controles nos logs de auditoria

### Objetivo

Analisar os mecanismos de auditoria do TuxCoin e identificar riscos relacionados à integridade, ao armazenamento e à proteção dos registros de segurança.

### O que é cada peça (e por que ela existe no projeto)

- **`backend/src/auditoria.js`**: módulo responsável por registrar eventos da aplicação.
- **PostgreSQL**: banco de dados utilizado para armazenar os registros de auditoria.
- **Azure Blob Storage**: serviço de armazenamento usado para manter uma cópia dos logs.
- **Azurite**: emulador local do Azure Storage, utilizado para verificar o comportamento do armazenamento sem depender do serviço em nuvem.
- **`monitorAuditoria.js` e `analisarLogs.js`**: arquivos relacionados ao monitoramento e à análise dos eventos.
- **`retencaoAuditoria.js` e `auditoria-config/retencao-blob.json`**: componentes relacionados ao controle de retenção dos registros.

### O que foi feito, passo a passo, com o motivo

1. **Analisei `backend/src/auditoria.js`** para entender como os eventos são registrados e identificar pontos que exigiam validação.
2. **Trabalhei em `monitorAuditoria.js` e `analisarLogs.js`**, com foco na capacidade de acompanhar eventos e reconhecer registros inconsistentes.
3. **Verifiquei a estrutura de armazenamento no PostgreSQL e no Azure Blob Storage**, utilizando o Azurite para simular localmente o serviço de armazenamento.
4. **Trabalhei nos controles de retenção**, envolvendo `retencaoAuditoria.js` e `auditoria-config/retencao-blob.json`, para avaliar o tratamento de registros antigos.
5. **Mantive o escopo das alterações na auditoria**, sem modificar funcionalidades de outras áreas do projeto.

### Problemas encontrados no caminho

- **Consistência dos registros:** era necessário verificar se os eventos permaneciam coerentes entre o banco de dados e o armazenamento de arquivos.
- **Visibilidade dos eventos:** sem análise adequada, registros suspeitos ou malformados poderiam passar despercebidos.
- **Retenção:** a existência de componentes de retenção, por si só, não comprova que a exclusão de registros antigos esteja funcionando ou configurada em produção.

### Limitações (o que isso não prova)

- As atividades descritas não comprovam implantação dos controles em produção no Azure.
- A análise dos componentes não equivale a uma confirmação de que todos os riscos foram corrigidos.
- A data foi reorganizada conforme solicitado; ainda não foi validada por commits ou registros do Azure.

## 07/10/2026: Validação de logs, retenção e identificação de riscos de segurança

### Objetivo

Validar os mecanismos de auditoria, testar o tratamento de registros inválidos e identificar riscos nas dependências do backend e do frontend.

### O que já existia (e o que faltava)

- O projeto possuía mecanismos de gravação e análise de eventos, mas era necessário verificar como o analisador reagia a timestamps inválidos.
- O mecanismo de retenção precisava ser testado em simulação antes de qualquer exclusão efetiva.
- As dependências da aplicação precisavam ser verificadas quanto a alertas de segurança.

### O que foi feito, passo a passo, com o motivo

1. **Executei testes locais de auditoria** com PostgreSQL e Azurite para verificar o funcionamento dos componentes de gravação e análise.
2. **Analisei dois eventos válidos**, sem identificar problemas nesses registros.
3. **Realizei um teste negativo com timestamp inválido.** O analisador reconheceu a inconsistência e retornou o código de saída `2`, sinalizando a falha.
4. **Simulei a retenção por 90 dias.** O procedimento encontrou zero registros elegíveis para exclusão e não removeu dados.
5. **Verifiquei as dependências com npm**, identificando alertas classificados como de severidade alta: um no backend e cinco no frontend.
6. **Verifiquei os serviços do ambiente local**, incluindo PostgreSQL, Azurite, backend e frontend, para apoiar os testes.

### Problemas encontrados no caminho

- **Timestamp inválido:** um registro com data malformada precisava ser detectado, em vez de ser tratado como um evento válido. O teste confirmou a sinalização por código de saída `2`.
- **Retenção sem registros elegíveis:** a simulação retornou zero registros antigos. Isso confirma a execução da simulação, mas não demonstra como a exclusão funcionaria com dados elegíveis.
- **Alertas nas dependências:** o npm apontou **1 vulnerabilidade alta no backend e 5 no frontend**. Não há confirmação de correção desses alertas nessa data.

### Resultado dos testes

- **Eventos válidos:** dois registros analisados sem problemas identificados.
- **Evento inválido:** timestamp incorreto detectado; código de saída `2`.
- **Retenção:** simulação de 90 dias concluída, com zero registros elegíveis e nenhuma exclusão.
- **Dependências:** seis alertas de severidade alta identificados no total, sem correção comprovada.

### Limitações (o que isso não prova)

- Os testes foram locais; não comprovam funcionamento em produção no Azure.
- O resultado da simulação de retenção não comprova a exclusão correta de registros antigos.
- Os alertas do npm indicam riscos nas dependências, mas não comprovam exploração dessas vulnerabilidades.
- A data foi reorganizada conforme solicitado; ainda não foi validada por commits ou registros do Azure.

### Próximos passos

- Consultar os detalhes dos alertas do npm para identificar os pacotes afetados e avaliar correções compatíveis.
- Testar a retenção com registros de teste efetivamente mais antigos que o prazo configurado.
- Conferir o histórico de commits para confirmar as datas das atividades.

## 12/10/2026: Filtro de dados sensíveis nos logs de auditoria

### Objetivo

Cuidar da minha parte do projeto (`backend/src/auditoria.js` e o container `logs-auditoria`): garantir que toda ação do cliente seja registrada e que **nenhum log guarde senha, token ou segredo**. Também levantar por quanto tempo os logs ficam guardados antes de serem apagados.

### O que é cada peça (e por que ela existe no projeto)

- **`logs_auditoria` (Postgres)**: tabela onde cada ação (login, transferência, troca de avatar) vira uma linha. O usuário do banco que a API usa (`tuxcoin_app`) só tem `SELECT` e `INSERT` nela, de propósito: o log é só de acréscimo e a aplicação não consegue apagar o rastro.
- **Container `logs-auditoria` (Blob Storage)**: espelho em texto. Um arquivo por dia (`auditoria-AAAA-MM-DD.log`, data em UTC), com uma linha em JSON por ação.
- **`auditoria.js`**: a função `registrarAuditoria` grava nos dois lugares. Uma falha em um deles não derruba a requisição.
- **`sanitizar.js` (novo)**: o filtro. Todo `detalhes` passa por ele antes de ir para o Postgres e para o Blob.
  - Campo com nome sensível (senha, token, segredo, código, chave, cookie, hash, cpf e afins) vira `[REDIGIDO]`.
  - Campo de e-mail é mascarado (`s***@tuxcoin.test`).
  - Como rede de segurança, JWT, `Bearer ...`, string de conexão do Postgres e `AccountKey` do Azure são limpos mesmo quando aparecem soltos em texto.

### O que foi feito, passo a passo, com o motivo

1. **Li o código atual** (`auditoria.js` e quem o chama). Já gravava nos dois lugares, mas não filtrava nada, e o `login_falhou` gravava o e-mail inteiro. Motivo: saber o que mudar antes de mexer.
2. **Criei `sanitizar.js` e liguei no `auditoria.js`**, sem mexer em nenhuma rota. Feito com ajuda do Claude.
3. **Testes** (`auditoria.test.js` e `auditoria.gravacao.test.js`): 6 no total. O segundo usa banco e Blob falsos e confere que a senha, o token e o e-mail completo não aparecem em nenhum dos dois lugares, e que uma falha no Postgres não impede o Blob. As senhas e tokens dos testes são inventados, de propósito.
4. **Teste com o app rodando local** (Docker com Postgres e Azurite, `npm run seed`, API e frontend): fiz login errado, login certo, transferência e troca de avatar.
   - Postgres: todas as ações apareceram; e-mail mascarado; nenhuma senha, token ou cookie.
   - Blob (espelho): conferido com um script de leitura. Mesmas ações, mesmo formato, mesmo e-mail mascarado. Isso fecha o item "falta conferir o espelho no Blob" do critério de aceite, **no ambiente local**.
   - A ativação do MFA grava só o fato (`mfa_ativado`, `{}`), sem o segredo do TOTP nem os códigos de recuperação.
5. **Enviei os arquivos para o GitHub** pela interface web. O deploy automático rodou verde para os três commits.

### Problemas encontrados no caminho

- **Commits direto na `main`, sem Pull Request.** Eu não sabia da regra 5 do `docs/README.md`, e como cada push na `main` dispara o deploy, o filtro foi para produção sem revisão. A Sara já registrou a pendência de proteger a branch. A partir daqui, tudo vai por branch e PR.
- **Meu filtro tinha um erro.** Eu coloquei `codigo` na lista de campos sensíveis, mas no `mover_saldo_recusado` o campo `codigo` guardava o motivo da recusa (`SALDO_INSUFICIENTE` etc.), que passou a sair como `[REDIGIDO]`. A Sara corrigiu no PR #39 trocando a chave para `motivo` (o filtro continua rígido) e acrescentando um teste. Eu revisei e aprovei. Os registros que já saíram como `[REDIGIDO]` não têm como ser recuperados. Aprendizado: antes de fechar uma lista de campos sensíveis, procurar onde o projeto já usa cada nome.
- **Ambiente no Windows:** Node fora do PATH (precisou reabrir o terminal), WSL e Docker Desktop sem instalar, porta 5433 reservada pelo Windows (resolvido com `net stop winnat` e `net start winnat`), `.env` do projeto com `JWT_SECRET` de exemplo (o app recusa e não sobe), e política de execução do PowerShell bloqueando o `npm`.
- **Duas cópias do projeto** disputando as mesmas portas. Passei a trabalhar só na cópia clonada do GitHub, com Git, para poder criar branches.

### Limitações (o que isso não prova)

- O filtro decide pelo **nome do campo**. Se alguém gravar um segredo num campo com outro nome, ele passa. A rede de segurança de texto solto cobre JWT, `Bearer` e strings de conexão, mas não tudo. Regra para quem grava auditoria: nunca pôr segredo em `detalhes`, e evitar nomes como `codigo`, `chave` e `hash` para dados comuns.
- Testei o espelho do Blob **só no Azurite local**. Não conferi o arquivo de produção.
- O **e-mail mascarado** enfraquece o sinal de credential stuffing do motor de risco (`src/risco/sinais.js` conta e-mails distintos nos `login_falhou`): e-mails diferentes podem virar o mesmo texto. Uma saída é gravar também um hash do e-mail e contar por ele. Decisão para o time.
- O **IP** aparece completo nos logs, e é dado pessoal. O `sessaoId` também fica no log (não é o token, mas vale confirmar que sozinho não dá acesso a uma sessão).

## 13/10/2026: Retenção dos logs no Postgres

### Objetivo

Dar um tempo de vida aos logs. Hoje eles ficam guardados para sempre.

### O que é cada peça

- **`db/purgarAuditoria.js` (novo)**: apaga de `logs_auditoria` o que passou do prazo. No mesmo molde do `risco:purgar`.
- **`npm run auditoria:purgar`**: simula por padrão (só conta). `-- --confirmar` apaga. `-- --dias N` muda o prazo (padrão 90, mínimo 30, para não apagar log recente por engano).
- **Roda com o usuário administrador**, não com o da API, porque o `tuxcoin_app` não tem `DELETE` na tabela. Por isso o script é manual: automatizar exigiria dar essa permissão à API ou uma credencial de administrador num agendador.

### O que foi feito, passo a passo, com o motivo

1. Escrevi o script e um teste para a leitura das opções (3 testes: padrão de 90 dias, `--confirmar` e `--dias`, recusa de prazo menor que 30).
2. Registrei o comando no `package.json`.
3. **Testei no banco local:** `npm test` com 36 testes passando e 0 falhas (os 135 pulados precisam de `TEST_ADMIN_URL`, o projeto os pula sozinho). A simulação contou 0. Criei um log de 200 dias de propósito: a simulação contou 1 e o `--confirmar` apagou 1.
4. Trabalhei numa **branch** (`laura/retencao-logs`) e abri o **PR #43**. Os testes e a execução da purga foram locais; não há confirmação de execução em produção.
5. **14/10 — PR #43 integrado à `main`** pelo merge commit `6faae23` (pais `4c450bf` e `fed1e53`), com o título `feat(auditoria): script de retencao dos logs no Postgres`. Foram incorporados `backend/db/purgarAuditoria.js`, a entrada `auditoria:purgar` em `backend/package.json` e `backend/test/purgarAuditoria.test.js` (3 arquivos, 69 linhas adicionadas).

### Problemas encontrados no caminho

- A cópia nova do projeto veio sem `.env` e sem `node_modules`, e o banco do Docker começou vazio (precisou rodar o `seed` de novo).
- O PR #39 da Sara ficou com conflito no `docs/diarios/diario-sara.md`, porque o `main` recebeu outras seções no mesmo ponto. Quem resolve é ela.

### Limitações (o que isso não prova)

- O script só mexe no **Postgres**. O espelho no Blob continua sem prazo.
- Testado só no banco local. Não rodei em produção.
- O script não roda sozinho. Se ninguém lembrar, o prazo vira só uma promessa.

### Próximos passos

- **PR #43 já mesclado em 14/10.** Ainda falta definir e executar o procedimento de manutenção em produção, se autorizado, e acrescentá-lo à tabela de comandos do README.
- **Decidir com o time:** o prazo (90 dias é só o padrão), quem roda e com que frequência.
- **Blob:** criar a regra de ciclo de vida do container `logs-auditoria` no Azure (Sara ou Luiz, já que tenho só leitura nele).
- Decidir o que fazer com o e-mail mascarado e o motor de risco, e com o IP completo nos logs.
- Print do IAM mostrando o meu papel de leitura no container `logs-auditoria` (critério de aceite).
- Conferir um arquivo de log de produção com a Sara ou o Luiz, já que não tenho como abrir o container pelo meu computador.

## 14/10/2026: Alerta de falhas de login e levantamento de eventos não logados

### Objetivo

Atender dois itens da lista de melhorias da minha área (`docs/planejamento/melhorias-futuras.md`): sinalizar quando o mesmo cliente erra a senha várias vezes e documentar quais eventos hoje não são logados.

### O que já existia (e o que faltava)

- O motor de risco (`src/risco/sinais.js`) já lê os `login_falhou` da auditoria. Na versão que li, `src/risco/config.js` define: 2 falhas do mesmo cliente em 15 minutos (`falhas_recentes`), 3 do mesmo IP (`sucesso_apos_falhas_ip`) e 5 e-mails distintos do mesmo IP em 10 minutos (`credential_stuffing`). O limitador de login também bloqueia o IP depois de 10 falhas em 15 minutos.
- Mas o motor só avalia quando alguém entra com a senha certa (ou faz uma transferência). Uma sequência de senhas erradas sem nenhum acerto depois gera só `login_falhou`, sem nada destacado, e ninguém da equipe é avisado.

### O que foi feito, passo a passo, com o motivo

1. **Relatório `npm run auditoria:alertas`** (PR #50): script de leitura, no molde do `risco:relatorio`, que lista clientes e IPs com 3 falhas ou mais na janela de 15 minutos (`--minutos` e `--min` mudam isso). E-mail sai mascarado, a hora sai no horário de Brasília e nada é alterado. Motivo: ficou inteiro na minha área, sem mexer em rota nem no motor.
2. **Teste local:** 4 senhas erradas na tela geraram `ALERTA cliente l***@tuxcoin.test: 4 falhas` e `ALERTA ip ::1: 7 falhas, 3 e-mail(s) distinto(s)` (as outras falhas eram e-mails digitados errados). Com `--minutos 1` o resultado voltou a `Nenhum alerta.`. Mais 4 testes automáticos das opções e da máscara do e-mail.
3. **Levantamento dos eventos:** `login_falhou` é logado. Já a tentativa de pegar o comprovante de outro cliente **não** é: a rota `/:id/comprovante`, em `transacoes.js`, responde 404 sem registrar nada (o `media.js` só serve links assinados, a checagem de dono acontece antes). Também não vão para a auditoria, pelo que vi no código, as recusas por CSRF e por limite de requisições, as ações de administrador (migrações, purgas, `conta:remover`) e as consultas de leitura, como o extrato.

### Problemas encontrados no caminho

- **Área de outra pessoa:** eu tinha escrito uma mudança de 11 linhas no `transacoes.js` para registrar o comprovante negado, mas esse arquivo é da área do Giovanni. Descartei a mudança e não a enviei. Fica como sugestão para ele.
- **Arquivo no lugar errado:** o teste do relatório foi copiado para `backend/db` em vez de `backend/test`, então o `npm test` não o rodava. Movido antes de enviar.

### Limitações (o que isso não prova)

- É um **relatório que alguém roda**, e não um alerta automático. Aviso em tempo real (Azure Monitor, e-mail) depende de infraestrutura da Sara.
- Só conta `login_falhou`. Falhas do segundo fator (`login_mfa_falhou`) não entram.
- No e-mail mascarado, e-mails diferentes podem virar o mesmo texto, então a contagem de "e-mails distintos" por IP pode ficar abaixo do real.
- A lista de eventos não logados vem da leitura do código e pode estar incompleta.
- Testado só no banco local.

### Próximos passos

- **PR #43 (retenção) e PR #50 (alertas) já estão na `main`:** o #50 entrou pelo merge commit `ab40591`, na noite de 13/10 (horário de Brasília).
- Sugerir ao Giovanni registrar o comprovante negado na rota `/:id/comprovante` (sem copiar o texto da URL e com algum limite, para o log não encher).
- **Cuidado com a imutabilidade (WORM) no Blob:** o espelho usa Append Blob (`appendBlock` no `blob.js`), e uma política de imutabilidade comum bloqueia novos appends. É preciso permitir appends protegidos, senão o espelho para de gravar e a falha só aparece como `console.error`. Testar antes numa conta separada e começar com a política desbloqueada.
- Decidir com o time o prazo de retenção e se o alerta de falhas merece automação.

### Integrações confirmadas na `main` em 14/10/2026

**PR #43 — Retenção de logs no PostgreSQL**

- Merge commit: `6faae23` (`feat(auditoria): script de retencao dos logs no Postgres`).
- Entraram três arquivos/alterações: `backend/db/purgarAuditoria.js`, `backend/package.json` e `backend/test/purgarAuditoria.test.js` (+69 linhas).
- O comando `npm run auditoria:purgar` apenas simula a exclusão e conta os registros antigos; `npm run auditoria:purgar -- --confirmar` executa a exclusão; `-- --dias 180` altera o prazo, com padrão de 90 dias e mínimo de 30.
- A exclusão requer credencial administrativa, pois o usuário da aplicação não tem permissão `DELETE` em `logs_auditoria`. O script não é automático e não altera a retenção do Azure Blob.
- **Situação:** código integrado à `main`; execução/agendamento em produção não comprovados.

**PR #77 — Mascaramento de e-mails em mensagens de auditoria**

- Merge commit: `06077ed` (`fix: mascarar emails em logs de auditoria`), incorporando o commit `162c0d8`.
- Foram alterados `backend/src/sanitizar.js` e `backend/test/auditoria.test.js` (+16 / −1 linha).
- A função `limparTexto` passou a identificar endereços de e-mail em textos e a aplicar `mascararEmail`, além dos padrões existentes para tokens e credenciais.
- Teste adicionado: a mensagem `Contato: teste@exemplo.com` deve ser sanitizada para `Contato: t***@exemplo.com`.
- **Situação:** código integrado à `main`; não há evidência aqui de verificação específica dessa alteração em produção.

**Pendências preservadas:** decidir política e execução periódica da retenção; configurar o ciclo de vida no Blob; revisar o impacto da máscara na detecção de credential stuffing; conferir logs de produção com a equipe autorizada.

**Nota sobre outro trabalho em 14/10:** houve um commit `a1f740a` na branch `dev/laura` para auditoria transacional e outbox. Seu envio à branch não demonstra integração à `main`; portanto não foi contabilizado entre as entregas mescladas.

### 14/10/2026 — Proteção adicional contra vazamento e inflação dos logs

**Objetivo:** reforçar a sanitização dos registros de auditoria e impedir que entradas inesperadamente grandes aumentem excessivamente os dados gravados no PostgreSQL e no espelho do Azure Blob.

**Alterações apresentadas no Pull Request (ainda sem confirmação de merge):**

1. **`backend/src/auditoria.js`:** após sanitizar `detalhes`, aplica `limitarTamanho` com limite de 2.000 caracteres para o trecho JSON preservado. Quando ultrapassa o limite, grava um objeto com `truncado: true`, `tamanhoOriginal` e `inicio`. O objeto final pode exceder 2.000 caracteres por causa dos metadados. A mesma estrutura é encaminhada ao PostgreSQL e ao Blob.
2. **Tratamento de erros:** as mensagens de falha ao gravar no PostgreSQL ou no Blob passam por `sanitizar` antes de serem exibidas no `console.error`, reduzindo o risco de expor senhas de conexão e chaves do Azure nos logs operacionais.
3. **`backend/src/sanitizar.js`:** valida o conteúdo de campos de e-mail com `emailValido` antes de mascarar; entradas inválidas, inclusive uma senha digitada por engano nesse campo ou textos excessivos, viram `[REDIGIDO]`. Preserva o mascaramento de e-mails já mascarados, conforme os testes.
4. **Dados pessoais e texto livre:** adiciona padrões para CPF, telefone e sequências longas semelhantes a tokens; campos pessoais com nomes exatos (telefone, celular, CEP, endereço, bairro, complemento, data de nascimento etc.) são redigidos sem ocultar indevidamente chaves como `celular_alterado`.
5. **`backend/test/auditoria.test.js`:** adiciona testes com PostgreSQL e Blob simulados para verificar truncamento, dados normais, e-mails inválidos, dados pessoais e sanitização das mensagens de erro.

**Validação executada na VM (`~/TuxCoin_Limpo/backend`):**

```bash
node --test test/auditoria.test.js
```

Resultado observado: **16 testes executados, 16 aprovados, 0 falhas, 0 ignorados**, duração aproximada de 194 ms. Passaram, entre outros, os testes de truncamento antes da gravação, de proteção contra e-mail com 90 KB, de sanitização de erros do PostgreSQL/Blob, de CPF e telefone, de preservação de valores comuns e de e-mails já mascarados.

**Limitações e próximos passos:** os testes específicos passaram, mas usam dependências simuladas e não comprovam funcionamento em produção. Confirmar o resultado da suíte completa, revisão da equipe e situação do PR antes de declarar a alteração integrada à `main`. Verificar se o truncamento mantém informações suficientes para investigações e realizar testes de integração quando possível. O limite de tamanho e a sanitização **não substituem** a política de retenção: a purga do PostgreSQL permanece manual (padrão de 90 dias), e a retenção do Blob continua dependendo de configuração no Azure.

## 14/10/2026: Consulta aos logs de auditoria (fase 1, pelo terminal)

### Objetivo

Atender o item "construir uma telinha (ou endpoint) simples de consulta aos logs" da minha lista em `docs/planejamento/melhorias-futuras.md`. Hoje os logs só existem como linhas no Postgres e arquivos no Blob, sem nenhum jeito de consultar.

### O que já existia (e o que faltava)

- Nenhuma rota nem tela mostra os logs. O `media.js` até proíbe servir o container `logs-auditoria` (WB-03).
- O app **não tem papel de administrador ou de auditor**: todo login é de cliente, e cada cliente só vê os próprios dados. Todas as tarefas de administração do projeto são scripts rodados pelo SSH (`auditoria:purgar`, `conta:remover`, `mfa:exigir`...).
- O usuário do banco da aplicação (`tuxcoin_app`) já tem `SELECT` em `logs_auditoria` (`db/papeis.js`), então ler não precisa de permissão nova.

### O que foi feito, passo a passo, com o motivo

1. **Dividi em duas fases.** Uma rota na API exigiria inventar o papel de auditor, e uma conta de auditor invadida vazaria o IP e a atividade de todos os clientes. Isso é decisão do time. A fase 1 é só pelo terminal, no mesmo modelo dos outros scripts de administração, e não abre nada novo na internet.
2. **`consultarAuditoria(filtros)` em `src/auditoria.js`:** filtros por cliente, ação, IP e período (padrão 7 dias, máximo 90), com 50 registros por página (máximo 200). Cada filtro é validado e vai sempre como parâmetro do SQL, nunca colado no texto.
3. **Paginação por cursor** (`id < cursor`, do mais novo para o mais antigo), em vez de página 1, 2, 3 (`OFFSET`). Motivo: continua rápida com a tabela grande e não repete linha quando chegam logs novos entre uma página e outra.
4. **Ação validada pelo formato** (minúsculas, números e `_`, até 60), e não por uma lista fechada. Uma lista ficaria desatualizada a cada ação nova criada pelo time. A segurança é a mesma, porque o valor nunca entra no texto do SQL.
5. **Script `npm run auditoria:consultar`** (`db/consultarAuditoria.js`): opções `--cliente`, `--acao`, `--ip`, `--dias` ou `--de`/`--ate` (datas em UTC; o `--ate` inclui o dia), `--limite`, `--cursor` e `--json`. Usa a `DATABASE_URL` (o usuário da aplicação), não a credencial de administrador. **Cada consulta fica registrada** na própria auditoria como `auditoria_consultada`, com os filtros e a quantidade de linhas.
6. **Testes:** 18 novos em `test/consultaAuditoria.test.js`: filtros aceitos e recusados (inclusive tentativa de injeção SQL), SQL montado só com os filtros informados, cursor da próxima página e opções do script. Um deles roda contra um Postgres de verdade: grava 8 logs, percorre 3 páginas e confere que nada se repete nem é pulado, além dos filtros de IP e de período.
7. **Teste local:** criei o banco descartável `tuxcoin_teste` no Postgres do Docker. Os 18 testes passaram, e a suíte inteira com banco (`TEST_ADMIN_URL`) deu 323 passando, 0 falhas e 1 pulado (o da base real de geolocalização). Rodei o script de ponta a ponta: listou as páginas, mostrou o `--cursor` da próxima e o registro `auditoria_consultada` apareceu na consulta seguinte.
8. **15/10 — ajuste de segurança, já na `main`:** a consulta passa os `detalhes` de cada registro por `sanitizar()` antes de devolver. Os testes ganharam um caso com senha e e-mail (35 testes, 34 passando, 1 pulado). O ajuste foi feito com o Claude Code na VM (commit `68b6316`) e entrou no mesmo PR da consulta.

### Problemas encontrados no caminho

- O `package.json` é compartilhado: entrou só a linha do `auditoria:consultar`, e eu aviso o time.
- O script carrega o `blob.js` para registrar a consulta, então sem a variável do Storage aparece o aviso "`AZURE_STORAGE_CONNECTION_STRING` não configurada". É inofensivo: a consulta funciona e o registro vai só para o Postgres.
- Na VM compartilhada, o script terminou sem nenhuma mensagem. A causa era que não havia Postgres do TuxCoin rodando ali (nada escutando nas portas 5432 e 5433), e o erro de conexão chega com a mensagem vazia. Melhoria possível: mostrar `e.code` quando a mensagem vier em branco.

### Limitações (o que isso não prova)

- **Sem índice por data** em `logs_auditoria` (só por cliente e por ação). Com a tabela grande, filtrar só por período vai ficar lento. A migração é da área da Yasmin.
- A consulta passa os detalhes pelo filtro **ao sair**, então os logs antigos também saem protegidos, mas o que já está gravado no banco continua como foi gravado: o filtro age só na leitura.
- Se a gravação do `auditoria_consultada` falhar, a consulta acontece mesmo assim (a auditoria nunca derruba a ação principal).
- Testado só em banco local. Não rodei em produção.

### Próximos passos

- Pedir à Yasmin o índice em `criado_em`.
- **Fase 2 (em andamento, ver 15/10):** o endpoint `GET /api/auditoria`, em rascunho no PR #100.
- Acrescentar o `auditoria:consultar` à tabela de comandos de manutenção do README (área da Sara).

## 15/10/2026: Revisão de segurança dos logs, endurecimento do filtro e endpoint de consulta (fase 2a)

### Objetivo

Procurar vulnerabilidades na parte de logs, corrigir o que é da minha área e começar o endpoint de consulta (fase 2 do item 1 da minha lista de melhorias).

### O que é cada peça

- **Claude Code na VM:** instalei o Claude Code (versão 2.1.301) na máquina `PontoCego` (VM compartilhada, com outros projetos) e usei para três tarefas: ajuste na consulta, revisão de segurança somente leitura e correções no filtro e no endpoint. Os commits trazem `Co-Authored-By: Claude`. Cada resultado foi conferido por mim com `git show --stat`, `git diff` e a suíte de testes.
- **`laura/endurecer-filtro`:** correções do filtro (`sanitizar.js`) e da gravação (`auditoria.js`).
- **`laura/endpoint-auditoria`:** `GET /api/auditoria`, somente leitura, em dois arquivos novos (`src/routes/auditoria.js` e `test/rotaAuditoria.test.js`).

### O que foi feito, passo a passo, com o motivo

1. **Atualizei a cópia da VM** (`git pull` no `main`) e rodei os testes. Os meus passaram (23 testes dos arquivos de auditoria, 0 falhas). Dois testes do `seed` (da Sara) falhavam: a causa era o `.env` local da VM com `NODE_ENV=development`, que o `dotenv` carrega antes da trava de produção do seed. Rodando de outra pasta, ou com o `.env` fora do caminho, passam (127 testes, 0 falhas). Não é problema do código; o teste é frágil por depender de não existir `.env`.
2. **Revisão de segurança somente leitura** dos logs, com o Claude Code (sem editar arquivos, sem rede e sem imprimir segredos). Achados, com arquivo e linha na saída dele, **ainda por confirmar e por dono**:
   - **A (alta):** o handler de erro do `server.js` faz `console.error(err)`; com JSON malformado, o `body-parser` anexa o texto cru da requisição ao erro, e uma senha ou código poderia ir em claro para o log do App Service, sem login. Ainda não confirmei isso localmente. Dono: Giovanni.
   - **B (média):** o espelho no Blob tem corrida no `create()` na virada do dia; o limite de blocos do Append Blob é uma suposição a confirmar na documentação; e a falha só aparece como `console.error`. Dono: Luiz, comigo.
   - **C (média):** quem não tem login pode inflar o log; os limites usam o IP inteiro (sem tratar IPv6), ficam em memória, e o erro de JSON não tem limite. Dono: Giovanni.
   - **D (média):** uma senha digitada no campo de e-mail sai quase inteira (`x@meu.segredo2024` vira `x***@meu.segredo2024`). Corrigir muda o formato do e-mail mascarado: decisão do time.
   - **E (média, alta se confirmado):** o gatilho de append-only só existe no banco de produção, fora do repositório; falta confirmar qual usuário o app usa lá. Donos: Yasmin e Sara.
   - **F a J (baixas):** IP sem validação, outros `console.error(err)`, caracteres de direção de texto, senha no texto de um comando em `papeis.js`, e scripts que não espelham no Blob.
   - **O que está bom:** nenhum SQL é montado com texto do usuário, as linhas do Blob são JSON (sem quebra de linha forjável), e a API só tem `SELECT` e `INSERT` na tabela de logs, no papel.
3. **Endurecimento do filtro** (branch `laura/endurecer-filtro`, commit `929bdcb`, só `sanitizar.js`, `auditoria.js` e testes):
   - nomes redigidos pelo **nome exato** da chave: `pwd`, `pass`, `pin`, `rg`, `uf`, `nome`, `cidade` (por trecho, `pass` pegaria `passos` e `rg` pegaria `cargo`);
   - números de 11 dígitos ou mais passam pela limpeza de CPF e telefone, e o `+55` é tratado antes do telefone;
   - caracteres invisíveis de controle e de direção de texto são removidos;
   - na gravação, um IP inválido vira `null` (o valor bruto, filtrado e cortado em 64 caracteres, vai em `detalhes.ipBruto`) e uma ação fora do formato vira `acao_invalida` (original em `detalhes.acaoOriginal`). O evento nunca é descartado.
   - Conferi com `git grep` que nenhuma chamada de auditoria usa os nomes novos como campo e que nenhuma ação real fica fora do formato (`RISCO_MODO_ACAO` e `ENCERRAR` eram configuração e texto de teste, não eventos).
   - **Testes:** 345 executados, 136 passando, 0 falhas, 209 pulados (os de banco, que precisam de `TEST_ADMIN_URL`).
4. **Endpoint `GET /api/auditoria`** (branch `laura/endpoint-auditoria`, commits `a84f135` e `49a69b1`, **PR #100 em rascunho**):
   - só quem está em `AUDITORES_IDS` acessa; os demais recebem 404 (lista vazia ou ausente = ninguém);
   - exige step-up (`consultar_auditoria`) e tem limite de 20 consultas por 15 minutos por auditor;
   - usa `consultarAuditoria` (que já passa os detalhes pelo filtro) e registra cada consulta com o `clienteId` de quem consultou e `origem: 'api'`;
   - resposta com `Cache-Control: no-store`; falha do banco devolve 500 genérico, e o erro vai ao console já filtrado;
   - **Testes:** 9 da rota (sem sessão, não auditor, lista vazia, sem step-up, filtro inválido, consulta registrada, limite de 20, cabeçalho, falha do banco); suíte completa com 354 testes, 145 passando, 0 falhas, 209 pulados.
   - Fiz só arquivos novos, para não mexer em área de outras pessoas sem combinar.

### Problemas encontrados no caminho

- O pedido ao Claude Code chegou com os `_` removidos em dois pontos (o do padrão da ação seria `/^[a-z0-9]{1,60}$/`, o que gravaria quase todo evento como `acao_invalida`). Conferi o código final: o padrão usado tem o `_`.
- Na VM não existe Postgres do TuxCoin rodando (e ela é compartilhada), então os comandos de consulta ao banco não rodam lá. A conferência com dados reais precisa ser no meu computador ou por quem tem o SSH do App Service.
- O Claude Code rodou num modo que não pede permissão a cada comando. O resultado ficou dentro do pedido, mas na próxima vez vou usar o modo que pergunta.

### Limitações (o que isso não prova)

- **O endpoint ainda não funciona sozinho:** falta registrar a rota no `server.js` (área do Giovanni), incluir `consultar_auditoria` na lista fechada de ações do step-up (MFA, Sara) e criar a App Setting `AUDITORES_IDS` no Azure (exige permissão no `tuxcoin-app`). Sem isso ele falha para o lado seguro (a rota não existe, ou nenhum auditor consegue o código).
- O IP sai como está nos registros, com um `TODO` para mascarar; é decisão do time.
- O teste do erro 500 prova que a **resposta HTTP** não vaza o erro, e não que o console fique limpo: um texto como `senha=segredo` não é um formato que o filtro reconhece.
- O achado A e os outros itens da revisão vêm da leitura do código pelo Claude Code e **não foram reproduzidos por mim**. Os testes são locais, e nada foi verificado em produção.
- Os dois PRs (`laura/endurecer-filtro` e o #100) não estão mesclados; os números de testes acima valem para as branches.

## 15/10/2026 (noite): Travamento do teste da rota de auditoria e checagem de vulnerabilidades fáceis

### Objetivo

Verificar se a parte de logs tem alguma vulnerabilidade grave que um pentest iniciante encontraria com facilidade, e corrigir o travamento no `rotaAuditoria.test.js` que o time tinha apontado.

### O que é cada peça

- **`src/retencaoAuditoria.js`**: apaga em lotes de 5000 os registros mais antigos que o prazo (padrão 180 dias). O laço só para quando um lote volta com menos de 5000 linhas (`rowCount < LOTE`).
- **`dispararRetencao()` em `src/auditoria.js`**: chama a retenção no fim de `registrarAuditoria`, no máximo uma vez por dia por processo, sem esperar o resultado.
- **Banco falso do `rotaAuditoria.test.js`**: responde qualquer comando com as linhas de exemplo (`{ rows }`), sem `rowCount`.

### O que foi feito, passo a passo, com o motivo

1. **Procurei segredos no código e no histórico** (`grep` por `AccountKey`, `SharedAccessSignature`, `sig=` e `password=`, fora de `node_modules` e `.git`). Só apareceram valores de exemplo (`SUACONTA`/`SUACHAVE` no `.env.example` e no `backend/.env`) e uma chave inventada em `auditoria.test.js`. O `git log --all -- "*.env"` veio vazio (nenhum `.env` foi enviado ao GitHub) e o `git check-ignore` confirmou que o `backend/.env` é ignorado pelo `backend/.gitignore`.
2. **Conferi o `trust proxy`**: o `server.js` usa `app.set('trust proxy', 1)`, então um cabeçalho `X-Forwarded-For` inventado não troca o IP gravado no log (considerando um único proxy na frente, como no App Service).
3. **Revisei `routes/auditoria.js` e `auditoria.js`** pelos ataques básicos: sem login dá 401, quem não é auditor recebe 404, há step-up e limite de 20 consultas, os filtros são validados e vão como parâmetro do SQL, e o erro 500 não devolve a mensagem do banco. Não achei forma simples de contornar.
4. **Reproduzi o travamento** com `timeout 60 node --test test/rotaAuditoria.test.js`: os 5 primeiros testes passam e o 6º ("devolve registros e proximoCursor...") nunca termina (código de saída 124). Na segunda execução o Node morreu com `JavaScript heap out of memory`.
5. **Achei a causa:** o 6º teste é o primeiro que chega a gravar auditoria, então é o primeiro que dispara a retenção. O banco falso não devolve `rowCount`, e `undefined < 5000` é falso em JavaScript, então o laço nunca para. Cada volta guarda o comando na lista `banco.selects` do teste, até a memória acabar. No Postgres de verdade o `rowCount` sempre vem, então o servidor real não trava por isso.
6. **Corrigi em dois pontos:**
   - no teste, a retenção passou a ser substituída por uma versão falsa (`INTERVALO_MS: Infinity`, `expurgarAntigos` devolvendo zero removidos), como já era feito com o banco e o Blob;
   - em `retencaoAuditoria.js`, `rowCount` vazio passa a valer zero (`Number(rowCount) || 0`), para o laço nunca ficar infinito.
7. **Incluí a alteração que estava pendente (sem commit) no `sanitizar.js`:** objetos limitados a 50 propriedades (marcados com `[TRUNCADO]`) e chaves gravadas com `Object.defineProperty`, para que uma chave `__proto__` vinda do usuário não altere o objeto do log.
8. **Testes:** os 9 da rota passaram (o 6º em cerca de 7 ms). Suíte completa: 354 testes, 143 passando, 2 falhas, 209 pulados (os de banco, sem `TEST_ADMIN_URL`). As 2 falhas são do `seedProducao.test.js`, a mesma causa já registrada neste diário (o `.env` local com `NODE_ENV=development`).
9. **Branch `fix/seguranca-auditoria`, PR #113**, integrado à `main` pelo merge commit `00d5d94` (pais `da4e469` e `e8367ab`): 3 arquivos, +25 / −5 linhas. Feito com ajuda do Claude (chat).

### Problemas encontrados no caminho

- Colei trechos de JavaScript direto no terminal, o que só gera `syntax error`. As edições acabaram sendo feitas com `sed` pelo terminal e conferidas com `git diff` e pelos testes.
- Pedi uma segunda opinião ao ChatGPT. Ele marcou como "alta" a falha silenciosa na gravação (se Postgres e Blob falharem, a ação continua sem log). Isso é uma decisão de projeto documentada no `auditoria.js` (log não derruba a requisição) e não é algo que um atacante comum consiga provocar. Fica como discussão: para transferências, gravar a auditoria dentro da mesma transação do banco (área do ledger, não minha).

### Limitações (o que isso não prova)

- **A retenção automática provavelmente não funciona em produção.** O `dispararRetencao` roda com o usuário da API (`tuxcoin_app`), que, como registrei em 13/10, não tem `DELETE` em `logs_auditoria`. O erro iria só para o `console.error`, sem ninguém perceber. Se o gatilho de append-only do achado E existir em produção, o `DELETE` também seria bloqueado. Não confirmei em produção.
- Os prazos estão diferentes: 180 dias na retenção automática e 90 no padrão do `npm run auditoria:purgar`.
- A revisão cobriu `routes/auditoria.js`, `auditoria.js`, `retencaoAuditoria.js` e a mudança no `sanitizar.js`. Não revisei o `blob.js` nem os scripts de `db/`, e não conferi no portal do Azure o nível de acesso do container `logs-auditoria`.
- Os testes usam banco, Blob e retenção falsos. Nada foi verificado em produção.
- O PR #113 foi mesclado por mim, sem revisão registrada no PR.

### Próximos passos

- Conferir no portal do Azure se o container `logs-auditoria` está com acesso **Privado**.
- Decidir com o time a retenção: dar `DELETE` ao `tuxcoin_app` ou tirar o `dispararRetencao` do app e agendar o `auditoria:purgar` com credencial de administrador. Alinhar o prazo (180 ou 90 dias).
- Revisar o `src/blob.js`.
- Sugerir ao dono do ledger que a auditoria das transferências entre na mesma transação do banco.
- Avisar a Sara de novo sobre a fragilidade do `seedProducao.test.js`.
