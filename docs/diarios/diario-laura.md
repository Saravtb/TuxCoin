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
4. Trabalhei numa **branch** (`laura/retencao-logs`) e abri o **PR #43**. Nada foi para produção.

### Problemas encontrados no caminho

- A cópia nova do projeto veio sem `.env` e sem `node_modules`, e o banco do Docker começou vazio (precisou rodar o `seed` de novo).
- O PR #39 da Sara ficou com conflito no `docs/diarios/diario-sara.md`, porque o `main` recebeu outras seções no mesmo ponto. Quem resolve é ela.

### Limitações (o que isso não prova)

- O script só mexe no **Postgres**. O espelho no Blob continua sem prazo.
- Testado só no banco local. Não rodei em produção.
- O script não roda sozinho. Se ninguém lembrar, o prazo vira só uma promessa.

### Próximos passos

- Sara revisar e mesclar o PR #43; depois, rodar o script pelo SSH do App Service e acrescentá-lo à tabela de comandos de manutenção do README.
- **Decidir com o time:** o prazo (90 dias é só o padrão), quem roda e com que frequência.
- **Blob:** criar a regra de ciclo de vida do container `logs-auditoria` no Azure (Sara ou Luiz, já que tenho só leitura nele).
- Decidir o que fazer com o e-mail mascarado e o motor de risco, e com o IP completo nos logs.
- Print do IAM mostrando o meu papel de leitura no container `logs-auditoria` (critério de aceite).
- Conferir um arquivo de log de produção com a Sara ou o Luiz, já que não tenho como abrir o container pelo meu computador.
