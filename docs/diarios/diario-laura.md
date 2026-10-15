# Diário de bordo: Laura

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

- **PR #43 (retenção) já mesclado.** Verificar o status e a revisão do PR #50 (alertas), cujo merge ainda não foi confirmado.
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

**Pendências preservadas:** decidir política e execução periódica da retenção; configurar o ciclo de vida no Blob; revisar o impacto da máscara na detecção de credential stuffing; verificar o PR #50; conferir logs de produção com a equipe autorizada.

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

### Problemas encontrados no caminho

- O `package.json` é compartilhado: entrou só a linha do `auditoria:consultar`, e eu aviso o time.
- O script carrega o `blob.js` para registrar a consulta, então sem a variável do Storage aparece o aviso "`AZURE_STORAGE_CONNECTION_STRING` não configurada". É inofensivo: a consulta funciona e o registro vai só para o Postgres.

### Limitações (o que isso não prova)

- **Sem índice por data** em `logs_auditoria` (só por cliente e por ação). Com a tabela grande, filtrar só por período vai ficar lento. A migração é da área da Yasmin.
- O script mostra os logs **como foram gravados**. Os que são de antes da correção do filtro (commit `a314dde`) podem ter o que o filtro antigo deixava passar, como o pedaço depois do `@` de uma senha digitada no campo de e-mail.
- Se a gravação do `auditoria_consultada` falhar, a consulta acontece mesmo assim (a auditoria nunca derruba a ação principal).
- Testado só no banco local. Não rodei em produção.

### Próximos passos

- Pedir à Yasmin o índice em `criado_em`.
- **Fase 2 (decisão do time, com a Sara):** como marcar quem é auditor no app. Depois, `GET /api/auditoria` (área do Giovanni) com MFA obrigatório e confirmação recente do código, resposta 404 para quem não é auditor, limite de requisições e a mesma `consultarAuditoria`. Por fim, uma tela simples, só de leitura.
- Acrescentar o `auditoria:consultar` à tabela de comandos de manutenção do README (área da Sara).
