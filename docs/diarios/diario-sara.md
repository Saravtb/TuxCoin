# Diário de bordo: Sara

## 09/10/2026: NSG na sub-rede dos Private Endpoints

### Objetivo

Executar o item de hardening que já estava planejado em `docs/projeto/divisao-equipe.md` (seção "Em aberto") e no meu checklist de infra: colocar um Grupo de Segurança de Rede (NSG) na sub-rede `private-endpoints`, para filtrar quem pode falar com o Private Endpoint do Storage.

### O que é cada peça (e por que ela existe no projeto)

- **VNet `rg-tuxcoin-vnet`**: a rede privada do projeto. Está dividida em três sub-redes: `default` (Postgres), `private-endpoints` (Storage) e `app-service-outbound` (saída do App Service).
- **Private Endpoint do Storage**: uma "porta de entrada" para a Storage Account colocada dentro da nossa rede privada. Por causa dele a Storage Account pode ficar sem acesso público. Só quem está dentro da VNet alcança.
- **NSG (Network Security Group)**: um firewall que se associa a uma sub-rede. Funciona como uma lista de regras do tipo "quem pode falar com quem, em qual porta". As regras são avaliadas por prioridade, da menor para a maior, e a primeira que casar decide.
- **Regras padrão do Azure**: todo NSG nasce com três regras de entrada (65000, 65001 e 65500). A `AllowVnetInBound` (65000) libera qualquer sub-rede da VNet para falar com qualquer outra. Esse é o motivo do trabalho: sem NSG, e mesmo com um NSG vazio, o Postgres (ou qualquer recurso futuro na VNet) conseguiria alcançar o endpoint do Storage sem precisar.
- **Política de rede para pontos de extremidade privados**: por padrão, Private Endpoints ignoram NSG. Essa opção, na sub-rede, é o que faz o NSG ser aplicado ao tráfego do endpoint. Sem ela, as regras existem mas não filtram nada.

### O que foi feito, passo a passo, com o motivo

1. **Teste de ponto de partida** em `/api/health`: Postgres ok e Blob ok. Motivo: ter certeza de que tudo funcionava antes de mexer, para saber que qualquer falha depois seria causada pela mudança.
2. **Criação do NSG** `nsg-tuxcoin-private-endpoints`, no `rg-tuxcoin`, região Brazil South, com a tag `responsavel: sara`. Motivo: mesma região dos outros recursos e mesmo padrão de rótulo.
3. **Regra de entrada 100, `allow-appservice-https`**: origem `10.0.2.0/24` (sub-rede do App Service), destino `10.0.1.0/24` (sub-rede dos Private Endpoints), TCP 443, permitir. Motivo: o App Service é o único que precisa do Storage, e o Blob usa só HTTPS. Liberei apenas isso.
4. **Regra de entrada 4000, `deny-all-inbound`**: qualquer origem, qualquer destino, qualquer porta, negar. Motivo: como 4000 é menor que 65000, ela é avaliada antes da `AllowVnetInBound` e bloqueia todo o resto. Resultado: só a regra 100 passa.
   - O Portal mostrou um aviso dizendo que a regra impede o tráfego do `AzureLoadBalancer`. Decidi ignorar: esse aviso é genérico, serve para sub-redes com VMs atrás de load balancer. A sub-rede `private-endpoints` só tem o Private Endpoint, e o tráfego do App Service vem da `10.0.2.0/24`, coberto pela regra 100. Não criei regra extra para o `AzureLoadBalancer`, porque seria mais uma regra sem efeito prático para explicar.
   - As descrições das regras têm limite de 140 caracteres, então ficaram curtas.
5. **Associação do NSG à sub-rede `private-endpoints`** e **política de rede do endpoint em "Grupos de segurança de rede"**, na mesma tela de edição da sub-rede. Motivo: sem a segunda parte o filtro não valeria (ver explicação acima).
6. **Testes depois da mudança**: `/api/health` com Postgres e Blob ok, upload de avatar funcionando (escrita e leitura no container `avatars`) e transferência com download do comprovante em PDF (container `comprovantes`). Motivo: o health tem cache curto, então o teste que realmente prova que o App Service ainda alcança o Blob é o funcional.

### Problemas encontrados no caminho

- **O domínio padrão do App Service tem sufixo aleatório**: `tuxcoin-app-fudmezhghuc9fsf4.brazilsouth-01.azurewebsites.net`. O endereço `tuxcoin-app.azurewebsites.net`, que estávamos usando como referência, não resolve (erro de DNS). O domínio real fica na Visão geral do recurso, campo "Domínio padrão".
- **CORS desatualizado**: o `server.js` libera `localhost:3000` e `https://tuxcoin-app.azurewebsites.net`, um domínio que não existe de verdade. Como o frontend é servido pelo próprio Express (mesma origem), o app funciona, então não bloqueou nada, mas a lista precisa ser corrigida.
- **Network Watcher**: a busca em inglês levou para a página de Entra ID ("Aplicativo Empresarial"), que deu 401. Esse 401 não era do Observador de Rede: as páginas administrativas do Entra ID parecem estar restritas para o meu usuário no tenant da escola (o erro voltou ao tentar abrir o Entra ID de novo). O serviço certo, no Portal em português, chama **Observador de Rede**. O recurso `NetworkWatcher_brazilsouth` já existia no `NetworkWatcherRG`.
- **Ferramentas de diagnóstico pedem VM**: tanto a Verificação de fluxo de IP quanto as Regras de segurança eficazes só listam grupos de recursos com máquinas virtuais, e o `rg-tuxcoin` não tem nenhuma. Decidi não criar VM só para gerar um print, por causa do custo.

### Evidências guardadas

- Print do NSG com as regras 100 e 4000 acima das três padrão.
- Print da sub-rede `private-endpoints` com o NSG associado e a política de rede em "Grupos de segurança de rede".
- Print da lista de sub-redes da VNet, mostrando o NSG só na `private-endpoints`.
- Teste funcional (avatar e comprovante) passando com o NSG ativo.

### Limitações (o que isso não prova)

- Provei o lado "permitido" (o App Service continua alcançando o Blob). **Não provei ativamente o lado "bloqueado"** (tentar chegar no endpoint a partir da sub-rede do Postgres e ver a negação). Sem VM, não consegui usar as ferramentas de diagnóstico. Pretendo validar isso no pentest.
- O ganho prático hoje é pequeno: só o App Service precisa do Storage e não há mais nada na VNet para abusar da regra padrão. É hardening preventivo, alinhado ao princípio de menor privilégio, e não a correção de uma falha explorável.

### Próximos passos

- Corrigir a lista de origens do CORS no `server.js` com o domínio real do App Service (combinar com o Giovanni, dono do arquivo).
- Registrar o NSG como concluído em `docs/projeto/divisao-equipe.md` e `docs/planejamento/melhorias-futuras.md`.
- Próximo item da minha lista: conferir o espelho dos logs de auditoria no Blob, depois o alerta de orçamento.

## 10/10/2026: Identidade de deploy para o GitHub (OIDC)

### Objetivo

Destravar o CI/CD (`.github/workflows/deploy.yml`) sem religar a autenticação básica do App Service. O workflow usava o perfil de publicação, que depende da Basic Auth do Kudu, desligada de propósito no `tuxcoin-app`.

### O que é cada peça (e por que ela existe no projeto)

- **OIDC (autenticação federada)**: em vez de guardar uma senha no GitHub, o workflow pede ao GitHub um token de curta duração a cada execução e o apresenta ao Azure. O Azure confere o token contra uma credencial cadastrada e devolve acesso temporário. Mantém a regra do projeto de não guardar senha como secret.
- **Identidade gerenciada atribuída ao usuário** (`id-tuxcoin-github-deploy`): é a "conta" que o GitHub assume no Azure. É um recurso normal do `rg-tuxcoin`, sem senha.
- **Credencial federada** (`github-deploy-main`): a regra de confiança dentro da identidade. Tem emissor (`https://token.actions.githubusercontent.com`), assunto (qual repositório e qual branch) e público-alvo (`api://AzureADTokenExchange`). O assunto prende a identidade ao repositório `Saravtb/TuxCoin` e à branch `main`.
- **Papel Contribuidor do Site no `tuxcoin-app`**: o que a identidade pode fazer depois de entrar. Atribuído só nesse App Service, sem abranger o grupo de recursos.
- **Secrets do GitHub** (`AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`): só identificadores, sem senha. Usei secrets e não variables porque o GitHub mascara o valor nos logs.

### O que foi feito, passo a passo, com o motivo

1. **Tentei o caminho padrão**, que é criar um registro de aplicativo no Entra ID. Deu erro 401. As páginas administrativas do Entra parecem restritas para o meu usuário no tenant da escola. Motivo de mudar de rota.
2. **Criei a identidade gerenciada** `id-tuxcoin-github-deploy` no `rg-tuxcoin`, Brazil South, tag `responsavel: sara`. Por ser um recurso do Azure, e não do diretório do Entra, a permissão de Contribuidora no grupo de recursos basta. Os campos de restrição (escopo de isolamento e restrição de atribuição, esta em versão prévia) ficaram no padrão, para não misturar duas incógnitas no primeiro teste.
3. **Criei a credencial federada.** O formulário pediu os IDs numéricos do dono e do repositório, porque o GitHub passou a incluí-los no assunto do token, para ninguém assumir um nome de repositório depois de uma renomeação. Peguei o ID do dono pela API pública e o do repositório (privado) pelo código-fonte da página. Entidade: branch `main`.
4. **Atribuí o papel Contribuidor do Site** à identidade, no escopo do `tuxcoin-app`.
5. **Cadastrei os três secrets** no repositório.
6. **Preparei um `deploy.yml` novo**, com build e deploy em jobs separados e `id-token: write` só no job de deploy. **Não commitei.** Decidi passar essa parte para o Giovanni, que é dono do App Service e do arquivo. A parte que exige permissão sobre identidades e papéis ficou comigo e já está pronta. Registrei tudo em `docs/infra/handoff-cicd-oidc.md`.

### Problemas encontrados no caminho

- **401 no Entra ID**: ver passo 1.
- **Formato do assunto com IDs**: o Portal gerou o assunto no formato novo. Repositórios criados depois de 15/07/2026 usam esse formato, os antigos continuam no formato por nome. Não confirmei qual o meu repositório usa, então o teste na aba Actions é o que decide. O erro do Azure mostra o assunto que chegou, e a credencial se ajusta a partir dele.
- **O secret `AZURE_WEBAPP_PUBLISH_PROFILE` já existia** (de uns 3 dias antes). Isso é uma senha do Kudu guardada no GitHub, o que contradiz a decisão de manter a Basic Auth desligada. Falta saber se ela foi ligada de novo em algum momento. Passei a verificação para o Giovanni, junto com apagar o secret depois que o OIDC funcionar.

### Limitações (o que isso não prova)

- O login do workflow ainda **não foi testado**. A primeira execução na aba Actions é o teste real: ela mostra se o assunto do token bate com a credencial e se o papel basta para publicar com a Basic Auth desligada.
- O papel Contribuidor do Site permite ler as Application Settings. Quem controla o deploy pelo GitHub alcança `DATABASE_URL`, `JWT_SECRET` e a chave do Storage. Registrado como WB-28 em `docs/seguranca/pontos-pentest-whitebox.md`.

### Próximos passos

- Giovanni: aplicar o workflow, testar, apagar o secret antigo e conferir a Basic Auth (checklist em `docs/infra/handoff-cicd-oidc.md`).
- Eu: ajustar a credencial ou o papel se o teste pedir.

## 10/10/2026: Orçamento mensal e endurecimento da aplicação

### Objetivo

Criar um alerta de custo para não ser surpreendida na fatura e corrigir os
pontos do pentest white box que dependiam só de código (JWT, mídia,
cabeçalhos, CORS), antes de começar as funcionalidades novas.

### O que foi feito, com o motivo

1. **Orçamento `orcamento-tuxcoin-mensal`** no grupo de recursos `rg-tuxcoin`,
   mensal, R$ 150,00. O gasto do mês anterior foi de R$ 44 e a previsão do
   mês era de R$ 118, então R$ 150 deixa folga sem esconder um desvio.
2. **JWT**: o app não sobe mais sem `JWT_SECRET` forte (mínimo 32 caracteres),
   o algoritmo é fixo (HS256) e a mídia usa uma chave derivada separada.
3. **Rota de mídia**: só os containers `avatars` e `comprovantes`, com nome
   de arquivo validado e tratamento de erro no stream.
4. **`helmet` com CSP** e **CORS por variável de ambiente** (`CORS_ORIGINS`).
5. Testes locais com Docker (Postgres e Azurite), incluindo token forjado,
   comprovante e um teste de CSP em navegador. PR #3 mergeado e publicado,
   com health, login, avatar e comprovante conferidos em produção.

### Problemas encontrados no caminho

- O `.env` local tinha chaves duplicadas e o `PORT=3000` entrava em conflito
  com o front. Troquei por um arquivo limpo de 4 linhas.
- No Windows: o `curl` do PowerShell é um alias (usar `curl.exe`), o
  `npm.ps1` é bloqueado (usar `npm.cmd`) e o Docker Desktop precisa estar
  aberto.
- A pasta `backend/public` apareceu como não rastreada. Entrou no
  `.gitignore` do backend.
- Os 404 de `__next.<pagina>.txt` no console são do export estático do Next,
  não da CSP (WB-29).

### Limitações (o que isso não prova)

- As correções foram conferidas no uso normal, mas ainda não houve reteste
  ofensivo. Os status ficam como CORRIGIDO ou PARCIAL até o pentest.
- WB-05 (revogação) e WB-21 (token em `localStorage`) dependem de sessões e
  cookies, previstos no roadmap.
- As condições do alerta de orçamento (limiares e destinatários) ainda
  precisam ser conferidas no Portal.

### Próximos passos

- Conferir os limiares do alerta (50, 80 e 100% do real e 100% do previsto).
- Começar a Fase 0 do roadmap: contratos entre blocos, migrações e usuários
  de banco, Key Vault.
- Depois de terminar o código: aplicar o deploy por OIDC com o Giovanni,
  apagar o secret antigo e desligar a Basic Auth do SCM (WB-24).

## 10/10/2026: Janela de deploy: livro-razão, sessões e dispositivos

### Objetivo

Publicar de uma vez as fundações (contratos, migrações, papéis de banco), o livro-razão com `moverSaldo`, a troca das transferências para o livro-razão e as sessões com dispositivos (PR #9), e validar no site publicado antes de continuar o código.

### O que foi feito, com o motivo

- **Backup conferido antes**: existe backup automático do Postgres (10/10/2026, 22:00). É o ponto de volta se a migração desse errado.
- **Merge do PR #9**: o deploy rodou pelo GitHub Actions (verde). Os PRs #6 e #7 eram etapas do mesmo código, já incluídas no #9.
- **Migração pelo SSH do App Service**: usei o SSH "Application" (o contêiner do app), não o do Kudu. Rodei `node db/migrar.js` dentro de `/home/site/wwwroot`. Resultado: migrações 001 a 004 aplicadas.
- **Reconciliação**: `{"ok":true,"divergencias":[]}`. O saldo de cada conta bate com a soma dos lançamentos.
- **Testes no site publicado**: login e saldo igual ao de antes, transferência pequena, comprovante em PDF, clique duplo (uma só transferência), lista de dispositivos. Tudo certo.

### Problemas encontrados no caminho

- `Cannot find module 'dotenv'` no SSH: o Oryx entrega os módulos compactados e só extrai ao iniciar o app. A pasta `/node_modules` estava vazia. Reiniciar o app resolveu.
- A reconciliação falhou na primeira vez por eu estar em `/home` e não em `/home/site/wwwroot`.
- Eu tinha aberto o terminal do Kudu sem perceber. Os dois SSH parecem iguais; o certo é o "Application".

### Limitações (o que isso não prova)

- Os testes foram de uso normal. Não houve reteste ofensivo, então os status ficam como CORRIGIDO até o pentest.
- A aplicação ainda se conecta ao banco com o usuário administrador (WB-19 segue aberto).
- O aviso do `pg` sobre `sslmode=require` indica que o WB-22 precisa de conferência.

### Próximos passos

- Key Vault e troca da `DATABASE_URL` para `tuxcoin_app`.
- Tela de notificações, troca de senha (encerrando as sessões) e recuperação de conta.
- Depois: MFA adaptativo e motor de risco (4.3) ou cadastro (4.1).
- Deploy por OIDC com o Giovanni, só quando o código estiver terminado.

## 10/10/2026: Troca de senha e correção do CSRF em várias abas

### Objetivo

Fechar uma lacuna das sessões: quando a senha muda, os outros dispositivos precisam cair. Antes disso a troca de senha nem existia no app.

### O que foi feito, com o motivo

- **Troca de senha** (PR #11): `POST /api/auth/senha` pede a senha atual e aplica a política da senha nova (mínimo de 12 caracteres, teto de 72 bytes por causa do bcrypt, diferente da atual, sem o e-mail, com variedade). O hash novo e o encerramento das outras sessões acontecem na mesma transação, então não sobra uma sessão velha viva se algo falhar no meio. A sessão de quem trocou continua aberta. Há auditoria e notificação. Tela nova em Configurações.
- **Correção do CSRF em várias abas** (PR #12): ao testar, a troca de senha deu "Requisição recusada (verificação CSRF)". Abas do mesmo navegador dividem os cookies. Entrar de novo em outra aba criou uma sessão nova, e o token anti-CSRF que ficava na memória da primeira aba era o da sessão antiga. O front agora, ao receber esse 403, busca o token da sessão atual e repete a requisição uma vez.
- **Teste no site publicado:** a senha mudou. Com duas janelas do mesmo Chrome nada cai, e isso está certo, porque é a mesma sessão. Com uma janela anônima (outro navegador) a outra sessão caiu como esperado.
- **Organização do repositório:** PRs #8, #9 e #10 mergeados. Os PRs #6 e #7 foram fechados, pois o #9 já tinha o conteúdo.

### Problemas encontrados no caminho

- O proxy do ambiente de desenvolvimento não permite apagar branches remotas. As branches já mergeadas ficaram para eu apagar pelo GitHub.
- O `next build` não roda no ambiente de desenvolvimento porque ele não alcança o Google Fonts. O build de verdade é o do GitHub Actions.

### Limitações (o que isso não prova)

- A correção do CSRF foi testada com simulação e no uso real, sem reteste ofensivo.
- Ainda não há recuperação de senha para quem a esqueceu.
- A aplicação continua usando o usuário administrador do banco (WB-19 aberto).

### Próximos passos

- Apagar as branches mergeadas pelo GitHub (a `docs/handoff-cicd-oidc` e a `laura-auditoria` ficam).
- Tela de notificações no front (hoje os avisos de senha alterada e dispositivo novo só vão para o banco).
- Key Vault e troca da `DATABASE_URL` para `tuxcoin_app` (fecha o WB-19).
- MFA adaptativo e motor de risco (4.3), ou o cadastro (4.1).
- Conferir no Portal as condições do alerta de orçamento.

## 11/10/2026: Motor de risco em modo observação

### Objetivo

Começar o 4.3 do roadmap pela parte que não depende de segundo fator: um motor que pontua cada login e cada transferência e registra o que decidiria, sem bloquear ninguém.

### O que foi feito, com o motor e o motivo

- **Motor** (PR #14): 13 sinais medidos no servidor, soma em faixas (permite, segundo fator, nega) e uma regra dura para quem trocou a senha nas últimas 24 horas e tenta uma transferência de R$ 1.000 ou mais. Em observação, a decisão devolvida é sempre "permitir" e a que teria sido tomada fica registrada. Quando a decisão sombra seria "negar", o cliente recebe um aviso de atividade incomum, sem pontuação no texto.
- **Banco:** migração 005 (`eventos_risco`), aplicada pelo SSH depois do deploy. Relatório com `npm run risco:relatorio` e retenção de 90 dias com `npm run risco:purgar`.
- **Teste no site publicado:** um login normal e uma transferência deram zero pontos. Uma janela anônima apareceu como `dispositivo_novo` na faixa de segundo fator. O login funcionou, como esperado em observação.

### Problemas encontrados no caminho

- Um teste de integração falhou só com o usuário de privilégio mínimo. A causa era isolamento: o banco de teste tinha falhas de login recentes do mesmo IP, e o motor as leu, corretamente, como força bruta. O teste agora limpa essas linhas antes.

### Limitações (o que isso não prova)

- Sem fingerprint do navegador, listas de Tor e datacenter, honeypot nem geolocalização real, então a viagem impossível só funciona nos testes.
- Sem segundo fator, a faixa "pede MFA" não tem o que pedir. Por isso a imposição continua desligada.
- Os pesos são de partida e ainda não foram calibrados com uso real.

### Próximos passos

- Criar o Key Vault. Ele destrava o TOTP (a chave que cifra o segredo ficará lá), a troca da `DATABASE_URL` para `tuxcoin_app` (WB-19) e a identidade gerenciada (WB-18).
- Parte 2 do 4.3: TOTP, códigos de recuperação e step-up, depois do Key Vault.
- Tela de notificações no front.
- Usar o app por alguns dias e rodar o relatório para calibrar os pesos.

## 11/10/2026: Tela de notificações

### Objetivo

Mostrar ao cliente os avisos que o sistema já gravava no banco (senha alterada, dispositivo novo, atividade incomum, sessão encerrada por segurança), que até então ninguém via.

### O que foi feito, com o motivo

- **API** (PR #16): lista com paginação por cursor, contador, marcar uma e marcar todas como lidas. Toda consulta filtra pelo cliente da sessão, e marcar a notificação de outro cliente responde 404, igual a uma que não existe.
- **Tela** `/notificacoes`: ícone por tipo, avisos de segurança em vermelho, "Ver mais antigas" e "Marcar todas como lidas". Selo de não lidas no menu, atualizado ao carregar, ao trocar de página e a cada minuto com a aba visível.
- **Textos com acento:** os avisos novos saem com acento. Os que já estavam no banco continuam sem, porque não foram reescritos.
- **Teste no site publicado:** a tela mostrou os avisos de senha alterada e de dispositivo novo gerados nos testes anteriores, com o selo em 6.

### Problemas encontrados no caminho

- O teste automatizado falhou na primeira vez porque o próprio login gera um aviso de dispositivo novo, que o teste não previa. O teste agora o descarta.
- O ESLint recusou chamar `setState` de forma síncrona dentro de um efeito. A função de carregar passou a mudar o estado só depois da resposta.

### Limitações (o que isso não prova)

- O selo só atualiza a cada minuto. Um aviso novo não aparece na hora para quem está com o app aberto.
- Não há envio por e-mail, só a central dentro do app.

### Próximos passos

- Cadastro de cliente (4.1).
- Key Vault, que destrava o TOTP, a troca para o usuário `tuxcoin_app` (WB-19) e a identidade gerenciada (WB-18).
- Apagar pelo GitHub as branches já mergeadas.

## 11/10/2026: Cadastro básico

### O que foi feito

- **Fluxo:** o e-mail é verificado antes de a conta existir. Um código de 6 dígitos (10 minutos, 5 tentativas, uso único) fica no banco só como HMAC, na tabela nova `cadastros_pendentes` (migração 006). A conta nasce na conclusão, com saldo zero e o aceite dos termos registrado.
- **Anti-enumeração:** e-mail já cadastrado recebe a mesma resposta, inclusive no modo demonstração, com um código falso que falha como um código errado.
- **Limites:** 5 pedidos por IP por hora, 3 envios por hora e 30 segundos de intervalo por e-mail.
- **Senha:** lista de senhas comuns, bloqueio de sequências, de só números e do próprio nome. A troca de senha passou a usar a mesma regra.
- **E-mail normalizado** (minúsculo, sem espaços) no cadastro, no login, na busca e na transferência.
- **Telas:** `/cadastro` em dois passos e o link "Criar conta" no login.
- **Modo demonstração:** como não há provedor de e-mail real, com `CADASTRO_DEMO=1` o código aparece na tela com um aviso. Sem isso, em produção, o cadastro responde 503.

### Limitações (o que isso não prova)

- No modo demonstração qualquer pessoa cria conta com o e-mail de outra. O fluxo está provado, a posse do e-mail não.
- CPF cifrado e MFA obrigatório não entraram: dependem do Key Vault e do TOTP.
- Linhas vencidas de `cadastros_pendentes` ainda não têm script de purga.

### Teste

- 10 testes novos, 88 no total, passando com o usuário administrador e com `tuxcoin_app`.
- Fluxo completo no navegador (dev): criar conta, ver a recusa de senha fraca, criar com senha boa, voltar ao login e entrar com o e-mail em maiúsculas.

### Validação em produção (cadastro)

- Migração 006 aplicada pelo SSH e `CADASTRO_DEMO=1` ligado. Antes disso o formulário respondeu 503, como previsto.
- Cadastro testado no site publicado com a conta `antonio@tuxcoin.com`, criada só para a documentação (saldo zero, remover depois).
- Pendências: desligar `CADASTRO_DEMO` fora das apresentações, purga de `cadastros_pendentes` vencidos, CPF cifrado e MFA obrigatório (Key Vault e TOTP).

### Correção do tempo de resposta (WB-30)

- O teste local mostrou cerca de 1,3 ms de diferença entre e-mail novo e e-mail existente. O ramo do e-mail existente passou a fazer as mesmas consultas e o passo 1 responde depois de pelo menos 150 ms. Nova medição: 153,6 ms nos dois casos.
- Limite: com envio de e-mail real acima de 150 ms o piso precisa subir ou o envio sair do caminho da resposta.

### Remoção da conta de teste

- O script `conta:remover` rodou em produção em modo de simulação e com `--confirmar`, e foi recusado: `logs_auditoria e append-only (UPDATE bloqueado)`. A transação foi desfeita e nada foi apagado, a conta continuou acessível.
- O gatilho que bloqueia a alteração da auditoria existe só no banco de produção. Não há migração dele no repositório. Anotado no WB-17.
- Correção: o script passou a anonimizar o cliente em vez de apagá-lo, mantendo a auditoria intacta. O teste agora reproduz o gatilho.

### Fechamento do dia (11/10/2026)

- **Conta de teste encerrada:** `antonio@tuxcoin.com` foi encerrada em produção e o login passou a falhar. O cliente ficou anonimizado, não apagado, porque a auditoria é append-only.
- **Sequência de PRs do dia:** #18 cadastro, #19 e #20 documentação, #21 resultado do teste do WB-30, #22 piso de tempo, #23 e #24 ferramenta de encerramento de conta.
- **Ferramentas novas:** `conta:remover` (simula por padrão, `--confirmar` aplica).
- **Achados:** gatilho de append-only não versionado (WB-17); aviso de SSL do `pg` visto em produção (WB-22); diferença de tempo do cadastro corrigida (WB-30).
- **Aprendizado:** o teste local passou e a produção falhou, porque o banco local não tinha o gatilho. O teste agora reproduz o gatilho.
- **Pendências:** desligar `CADASTRO_DEMO` fora das apresentações, purga de `cadastros_pendentes`, versionar o gatilho (precisa da saída de `\d+ logs_auditoria`), e tudo que depende do Key Vault (TOTP, CPF cifrado, usuário `tuxcoin_app`, identidade gerenciada).

### Key Vault, rede e referências (11/10/2026, noite)

- **Cadastro demo desligado:** `CADASTRO_DEMO` removido das App Settings e o app reiniciado. O cadastro volta a responder 503.
- **Cofre criado:** `kv-tuxcoin-sv01`, Brazil South, Standard, RBAC, exclusão reversível e proteção contra limpeza com 90 dias. Detalhes em `docs/infra/key-vault.md`.
- **Decisão de rede:** em vez de "todas as redes" ou ponto de extremidade privado, o cofre aceita só a sub-rede `app-service-outbound` (ponto de extremidade de serviço) mais o IP de quem trabalha. Motivo: o ponto de extremidade privado custa cerca de US$ 7 a 8 por mês e a lista de IPs de saída do App Service muda. A rede virtual e a integração do app já existiam, com "rotear tudo" ligado.
- **Identidade e papéis:** identidade gerenciada do sistema ligada no `tuxcoin-app`. Sara como Responsável pelos Segredos e o app como Usuário de Segredos, os dois no escopo do cofre.
- **Segredos criados:** `app-jwt-secret` (valor novo, gerado fora do chat) e `app-storage-connection`. As variáveis `JWT_SECRET` e `AZURE_STORAGE_CONNECTION_STRING` viraram referências. Conferido no SSH: `DefaultEndpo` para a do Blob e 65 para o tamanho da do JWT.
- **Tropeços que viraram regra:**
  - O Proprietário do Azure não lê segredos (plano de dados). Precisou do papel de Responsável.
  - O IP que entrou no firewall foi o 192.168.x.x da rede local. Só vale o IP público, e o jeito seguro é o botão "Adicionar o endereço IP do cliente".
  - A função de segredo não aparece no IAM do App Service. A atribuição tem que ser no IAM do cofre.
  - O Portal mostra "não pode confirmar o status" na referência. A prova é o `printenv` no SSH.
- **Efeito do `JWT_SECRET` novo:** as sessões caíram, como esperado. O login seguinte bateu no limite de 3 dispositivos (403 `LIMITE_DISPOSITIVOS`). Não foi causado pela troca do segredo: o cookie de dispositivo é aleatório. Foi a conta de teste, com vários navegadores, entrando por um novo. Liberado com um comando manual no SSH.
- **Plano novo (WB-31):** associação de dispositivo mais forte, depois do TOTP: troca com step-up, lista após a senha, sinal de risco e passkey no longo prazo. Detalhes em `docs/planejamento/sessoes-dispositivos.md`.
- **Achado (WB-32):** o `printenv` do console SSH mostra o segredo já resolvido, então a referência esconde o valor da lista de configurações, não de quem executa código no app.
- **Pendências:** `app-database-url` e troca para `tuxcoin_app`, identidade gerenciada no Storage, logs de diagnóstico e MFA nas contas com papel no cofre, rotação da chave do Storage, `dispositivos:liberar`, purga de `cadastros_pendentes`, senhas do seed (WB-01), TOTP.

### Troca do banco para `tuxcoin_app` (12/10/2026)

- **Revisão antes da troca:** conferi as permissões do `tuxcoin_app` contra o que o app executa. Faltava `UPDATE` em `transacoes.comprovante_url` (o PDF do comprovante é gravado depois do commit). Sem isso as transferências ficariam sem comprovante, sem erro visível. Corrigido com permissão só na coluna, com teste (PR #28).
- **`papeis` falhou no Azure:** `permission denied to alter role`. O usuário já existia, o administrador tem direito de administrá-lo, mas `ALTER ROLE` citando `NOSUPERUSER` exige superusuário e no Azure ninguém é. Não aparecia nos testes locais porque lá o administrador era superusuário. Reproduzi com um administrador sem superusuário e corrigi, dentro de uma transação (PR #29).
- **Troca feita:** `app-database-url` criado no cofre, `DATABASE_URL` virou referência, `current_user` é `tuxcoin_app` e `create table` é negado. Login, transferência com comprovante e notificações conferidos. WB-19 fechado.
- **Tropeços:** console SSH abre em `/home` (precisa do `cd`); `<url>` colado literalmente; a URL do segredo estava com o usuário do administrador e o primeiro teste criou a tabela `zz_teste` no banco de verdade (apagada depois); senha do `tuxcoin_app` não anotada (bastou gerar outra e rodar o `papeis`); reiniciar o Postgres não era necessário.
- **Incidente pequeno:** a senha do administrador apareceu num print. Foi trocada depois da troca do app, e o `admin-database-url` foi atualizado. Regra nova: nada de print com URL de conexão, e o `read -s` esconde o que se cola.
- **Pendências:** remover o IP do operador do firewall do cofre, identidade gerenciada no Storage (WB-18), logs de diagnóstico e MFA no cofre, TOTP.

### TOTP (12/10/2026)

- **Decisões:** primeiro PR com a base do TOTP e o código no login (ativar com QR, códigos de recuperação, código ao entrar). Step-up e troca de dispositivo ficam para o seguinte. MFA opcional agora, obrigatório depois (cadastro e contas novas).
- **Feito no código:** TOTP próprio (RFC 6238, testado com os vetores das RFC), segredo cifrado com AES-256-GCM e chave em `dados-mfa-chave-v1`, login em duas etapas com desafio de 5 minutos, 10 códigos de recuperação, atraso progressivo, proteção contra reuso, telas de login e de configurações. 129 testes passando com o administrador e com o `tuxcoin_app`; fluxo completo conferido num navegador de verdade (ativar, entrar com código errado, entrar com recuperação, desativar).
- **Para colocar no ar:** criar o segredo no cofre e a variável (seção 6.7 do `key-vault.md`), mesclar o PR, rodar a migração 007 com o usuário administrador (`npm run migrar`) e testar com uma conta de teste.
- **Pendências:** step-up, troca de dispositivo, MFA obrigatório, recifragem para rotação da chave.
- **Produção (12/10/2026):** chave `dados-mfa-chave-v1` criada no cofre sem Cloud Shell (gerada no SSH do app e colada pelo Portal), variável `MFA_CHAVE_V1` como referência (conferida: 32 bytes), PR #31 mesclado, migração 007 aplicada com a URL montada a partir da senha do administrador, IP do cofre removido. Ativação do MFA, login com código e códigos de recuperação funcionando numa conta de teste.
- **Tropeços:** console SSH antigo não enxergava a variável nova; colei o identificador do segredo em vez do valor e a migração deu `ETIMEDOUT` (a causa estava no host `vault.azure.net`).

### Step-up (12/10/2026)

- **Decisões:** primeiro PR com o step-up e as ações da conta; troca de dispositivo fica para o seguinte. Quem não tem MFA fica sem as ações sensíveis (exigem ativar o MFA), com uma exceção que propus e deve ser confirmada: trocar a senha continua só com a senha, para não prender quem acha que foi invadido.
- **Feito:** token de uso único, 5 minutos, preso à sessão e à ação (migração 008); `POST /api/auth/mfa/stepup`; ligado em trocar senha, encerrar dispositivos, encerrar outras sessões e transferências que o motor mandar confirmar; janela do código no front, que repete a mesma chamada sozinha. A senha é conferida antes de gastar o token. 151 testes passando com o administrador e com o `tuxcoin_app`; janela conferida no navegador.
- **Para colocar no ar:** mesclar o PR e rodar `npm run migrar` com o administrador (migração 008) logo depois do deploy. Entre o deploy e a migração, quem tem MFA não consegue essas ações (falha fechado).
- **Pendências:** troca de dispositivo com TOTP, MFA obrigatório no cadastro, purga de tokens vencidos.
- **Produção (12/10/2026, noite):** migração 008 aplicada com a URL montada a partir da senha do administrador. Validado numa conta de teste: trocar senha pede o código do app, cancelar mostra "Confirmação cancelada" e não troca, encerrar outras sessões pede o código, e a conta sem MFA recebe o aviso para ativar a verificação em duas etapas.
- **Observação:** depois de "Encerrar outras sessões" a lista de dispositivos continua igual (a ação derruba sessões, não apaga dispositivos); houve um estranhamento que pediu recarregar a página, sem causa confirmada.
- **Pendências:** troca de dispositivo com TOTP (resolve o travamento do dono da conta com o limite cheio), MFA obrigatório, ligar o motor em imposição.

### Troca de dispositivo com TOTP (12/10/2026)

- **Problema:** limite de 3 dispositivos cheio travava o dono da conta (visto em 11/10/2026).
- **Feito:** quem prova senha **e** segundo fator recebe, no 403 `LIMITE_DISPOSITIVOS`, a lista dos dispositivos e um token de troca (5 min, uso único, só o hash no banco; migração 009). `POST /api/auth/login/trocar-dispositivo` encerra o escolhido, audita, notifica e conclui o login. Só com senha nada muda: sem lista, sem token. Quem não tem MFA continua bloqueado no limite. Tela de login com o passo de escolha. 8 testes novos; suíte 163/163 com o administrador e com o `tuxcoin_app`.
- **Para colocar no ar:** mesclar o PR e rodar `npm run migrar` com o administrador (migração 009) logo depois do deploy.
- **Pendências:** MFA obrigatório no cadastro, ligar o motor em imposição, purga de tokens vencidos.
- **Produção (13/10/2026):** PR #36 mesclado e migração 009 aplicada com a URL montada a partir da senha do administrador. Validado numa conta de teste com MFA e 3 dispositivos: o quarto navegador, depois de senha e código, mostrou a lista; "Encerrar e entrar" levou ao dashboard, a sessão do dispositivo encerrado caiu e chegou a notificação de dispositivo trocado.
- **Tropeço:** o primeiro teste deu "Credenciais invalidas" porque a senha da conta de teste tinha sido trocada no teste do step-up (e uma tentativa foi com o domínio errado). O limite de 10 falhas por 15 minutos por IP bloqueou as tentativas seguintes por um tempo. Não era defeito do código.
- **Pendências:** MFA obrigatório no cadastro, ligar o motor de risco em imposição, purga de tokens vencidos.

### Limpeza de tokens vencidos (13/10/2026)

- **Feito:** `npm run tokens:purgar` (rodar com o administrador) apaga o que venceu há mais de 1 dia em `mfa_desafios`, `mfa_stepup`, `troca_dispositivo` e `cadastros_pendentes`. Não mexe em `refresh_tokens` (o refresh já usado serve para detectar reuso) nem em `sessoes`. 2 testes novos; suíte 165/165.
- **Para usar:** sem urgência, de tempos em tempos, com a URL de administrador montada como nas migrações. Não precisa de migração nem de deploy para funcionar.
- **Pendências:** decidir a purga de `refresh_tokens` antigos, MFA obrigatório no cadastro, motor de risco em imposição.

### Revisão dos commits da Laura (13/10/2026)

- **O que entrou:** filtro `sanitizar.js` na auditoria (chaves sensíveis viram `[REDIGIDO]`, e-mail mascarado, JWT e string de conexão limpos em texto livre), com testes. Revisado: correto e já ativo em produção.
- **Pontos:** os commits foram direto na `main`, sem PR (regra 5 do `docs/README.md`), e redeployaram sem revisão. E o filtro engolia a chave `codigo` da auditoria `mover_saldo_recusado`, perdendo o motivo da recusa. Corrigido com a chave `motivo` e um teste. Regra para quem grava auditoria: nenhuma chave de `detalhes` pode conter `senha`, `token`, `codigo`, `hash`, `chave`, `cpf` e afins no nome, senão o valor some.
- **Pendência:** ativar proteção de branch na `main` (exigir PR, bloquear push direto) e combinar o fluxo de PR com a equipe.
- **Decisão posterior (Sara, 13/10/2026 à noite):** não exigir aprovação de PR na `main`. Fica como risco aceito (WB-24 e seção de proteção da `main` na WB).

### MFA obrigatório para contas novas (13/10/2026)

- **Decisão:** vale só para contas criadas pelo cadastro (coluna `mfa_obrigatorio`, migração 010). As antigas ficam como estão, com MFA opcional.
- **Feito:** a sessão de uma conta nova sem segundo fator só alcança as rotas do MFA, o logout e o estado da sessão (`403 MFA_CONFIGURACAO_OBRIGATORIA` no resto, vale no servidor, não só na tela). Depois de ativar, a conta não consegue desativar (`MFA_OBRIGATORIO`). Tela de ativação no lugar do app até a pessoa guardar os códigos de recuperação. 169 testes passando (4 novos); um teste do cadastro precisou tirar a exigência da conta para testar outro assunto.
- **Para colocar no ar:** mesclar o PR e rodar `npm run migrar` com o administrador (migração 010) logo depois do deploy. Entre o deploy e a migração o cadastro novo falha.
- **Pendências:** comando para exigir MFA de contas antigas, motor de risco em imposição.
- **Produção (13/10/2026, noite):** PR #40 mesclado e migração 010 aplicada. Validado com uma conta nova: a tela de ativação obrigatória apareceu depois do primeiro login, e a ativação (senha, QR, código, códigos de recuperação) funcionou. Para criar a conta de teste foi preciso religar `CADASTRO_DEMO=1` nas App Settings, porque o cadastro estava fechado desde 11/10 (503 "indisponível"). A variável deve ser removida de novo ao fim dos testes.
- **Pendências:** conferir o resto do roteiro (sem botão Desativar em Configurações, login seguinte pedindo o código, barreira ao abrir páginas direto), remover `CADASTRO_DEMO`, comando para exigir MFA de contas antigas, motor de risco em imposição, `sslmode=verify-full`, proteção de branch na `main`, PR #39 aguardando a Laura.

### Motor de risco por momento (13/10/2026)

- **Relatório de 30 dias** (29 avaliações, quase tudo teste): login 12 permitir, 13 segundo fator, 2 negar; transferência 2 permitir. O sinal que mais dispara é `dispositivo_novo`. Os 2 `negar` do login foram erros de senha seguidos de acerto: em imposição teriam trancado a própria dona da conta, e hoje não há recuperação de acesso.
- **Decisão (Sara):** imposição só nas transferências, login em observação.
- **Feito:** `RISCO_MODO_LOGIN` e `RISCO_MODO_ACAO` sobrepõem `RISCO_MODO` por momento. Padrão continua observação. 170 testes passando (1 novo).
- **Para ligar:** depois do deploy, App Setting `RISCO_MODO_ACAO=imposicao` e reiniciar. Para desligar, remover a variável e reiniciar. Não precisa de migração.
- **Atenção:** quem não tem MFA e cai no step-up numa transferência recebe `MFA_NECESSARIO` e a transferência não sai. Contas novas já têm MFA obrigatório; as antigas sem MFA ficam sujeitas a isso.

### Base de IPs para localização (13/10/2026)

- **Decisões (Sara):** base gratuita DB-IP Lite (sem conta nem contrato), fingerprint do navegador como sinal, anti-robô por prova de trabalho própria. Desenho completo em `docs/planejamento/autenticacao-adaptativa.md` (PR #44).
- **Conferido com os dados reais:** o City Lite traz país, cidade, latitude e longitude (IPv4 e IPv6). São 127 MB e cerca de 170 MB de memória ao ler. Do sandbox não foi possível baixar do site da DB-IP (rede restrita), então a validação foi com o arquivo vindo de um pacote npm de terceiros, só para teste; a produção baixa direto da DB-IP.
- **Feito:** leitor `mmdb-lib` (MIT, sem dependências), `src/geo/base.js` (carrega só com o SHA-256 aprovado em `GEO_DB_SHA256`, falha fechada, nunca lança), comando `npm run geo:atualizar`, crédito no rodapé do login. 176 testes passando mais 1 que só roda com um arquivo real.
- **Para colocar no ar:** mesclar o PR; no SSH rodar `npm run geo:atualizar`; copiar o SHA-256 impresso para `GEO_DB_SHA256` nas App Settings; reiniciar. O log de partida mostra "Base de geolocalização: carregada".
- **Pendências:** fingerprint do navegador (coleta e sinal), prova de trabalho, rigor por faixas, atualização mensal.

- **Base de IPs em produção (13/10/2026, noite):** `npm run geo:atualizar` rodou no SSH (DBIP-City-Lite de 2026-10, 121 MB), `GEO_DB_SHA256` criada nas App Settings. Também ficou claro que `RISCO_MODO_ACAO` estava ausente até então; agora está com imposição ligada para as transferências.

### Fingerprint do navegador (13/10/2026)

- **Feito:** o front calcula um hash de fuso, idioma, plataforma, núcleos, tela e densidade de pixels e manda em `X-Fingerprint` só nas chamadas de login. O servidor valida o formato, compara com o do dispositivo e pontua pouco: `fingerprint_diferente` 15, `fingerprint_ausente` 10 (só quando o dispositivo já tinha impressão). Sozinho nunca pede código nem nega. Aviso de privacidade na tela de login. 181 testes, 4 novos.
- **Para colocar no ar:** mesclar o PR. Não precisa de migração (a coluna já existia) nem de variável nova.
- **Pendências:** sinais de comportamento e país novo, relatório por faixa, fase 2.

- **Base de IPs confirmada (13/10/2026):** o log de produção mostrou "Base de geolocalização: carregada" depois do reinício com `GEO_DB_SHA256`. Viagem impossível passa a poder disparar.
- **País novo:** novo sinal de login, peso 20, só em observação. Compara o país da localização com os dos logins avaliados nos últimos 90 dias (sem os que seriam negados). Sem histórico com país ou sem localização, não dispara. 182 testes. Sem migração e sem variável nova.

### IP com porta no App Service (13/10/2026)

- **Achado:** na produção, `geo_pais` saía nulo em todo login, mesmo com a base de IPs carregada e a consulta de teste (`8.8.8.8`) funcionando. A causa: o `req.ip` chega como `ip:porta`.
- **Efeito além da geolocalização:** os sinais por IP que comparam com `logs_auditoria.ip` (`sucesso_apos_falhas_ip`, `credential_stuffing`) quase nunca casavam, porque a porta muda a cada conexão. Ficaram praticamente mortos em produção desde que existem.
- **Feito:** `src/ip.js` normaliza `req.ip` no início da cadeia. Testes: unitário e um HTTP que falha sem a correção. 185 testes.
- **Para colocar no ar:** mesclar o PR. Sem migração e sem variável. Linhas antigas da auditoria continuam com porta e simplesmente deixam de casar.
- **Conferir depois do deploy:** um login novo deve gravar `geo_pais = BR` em `eventos_risco`.

### Sinais de comportamento e relatório por faixa (13/10/2026)

- **Conferido em produção:** depois do PR #51, o login gravou `geo_pais = BR` e a auditoria passou a guardar o IP sem porta.
- **Decisão (Sara):** não exigir aprovação de PR na `main`. Registrado na WB como risco aceito. A Laura mesclou o PR #50 (`auditoria:alertas`) direto; revisado depois, sem problemas.
- **Feito:** `preenchimento_instantaneo` (5 pontos, header `X-Comportamento`, sinal muito fraco), faixas de rigor do login (`src/risco/faixas.js`) e tabela por faixa no `risco:relatorio`. 192 testes.
- **Para colocar no ar:** mesclar o PR. Sem migração e sem variável.
- **Pendências:** calibração da contagem dupla das falhas (decisão), depois a fase 2 (rigor que só aperta).

### Fim do dia (13/10/2026)

- **No ar:** PRs #48 (fingerprint), #49 (país novo), #51 (IP sem porta) e #52 (comportamento e faixas), mais o #53 do Giovanni (deploy por OIDC). O relatório por faixa já roda em produção.
- **Docs conferidos:** roadmap (geolocalização e fingerprint), janela de deploy (OIDC) e WB-24 atualizados.
- **Pendências para amanhã:** decisão sobre a contagem dupla das falhas por IP, remover `CADASTRO_DEMO`, confirmar com o Giovanni o desligamento da Basic Auth, PR #39 e #43 aguardando a Laura, e a fase 2 (rigor que só aperta).

### Contagem dupla das falhas de senha (14/10/2026)

- **Decisão (Sara):** o sinal por IP (`sucesso_apos_falhas_ip`) passa a contar só falhas contra outras contas. As senhas erradas da própria conta pontuam uma vez, em `falhas_recentes`.
- **Efeito:** três erros de digitação seguidos de acerto somam 25 pontos, não 55 (nem 95 em aparelho novo). Quem tenta adivinhar uma conta só soma 25, coberto pelo limite de 10 falhas, pelo segundo fator e pelo `credential_stuffing`.
- **Feito:** consulta do sinal com `cliente_id IS DISTINCT FROM` a conta que está entrando; teste do caso próprio contra outra conta. 194 testes. Sem migração e sem variável.
- **Fase 1 completa.** Próxima: fase 2 (rigor que só aperta).

### Fase 2, item 1: recuperação por faixa (14/10/2026)

- **Decisão (Sara):** com o login em imposição, o código de recuperação do MFA é recusado a partir da faixa **alto** (não de suspeito). Motivo: quem perdeu o celular costuma entrar de um aparelho novo, e hoje não existe outro caminho de recuperação de conta.
- **Feito:** prévia do risco sem gravar nada (`simular`), recusa `403 RECUPERACAO_INDISPONIVEL` antes de gastar o código, conta como tentativa do desafio, auditoria `login_recuperacao_recusada_risco`. Falha da prévia recusa. 196 testes.
- **Para colocar no ar:** mesclar o PR. Sem migração e sem variável. Só tem efeito com `RISCO_MODO_LOGIN=imposicao`, que continua desligado.
- **Pendências da fase 2:** notificação e atraso, prova de trabalho, sessão restrita.

### Fase 2, item 2: aviso e atraso por faixa (14/10/2026)

- **Decisão (Sara):** seguir pela notificação e atraso. Vale a partir da faixa **alto**, só com o login em imposição.
- **Feito:** `src/risco/rigorLogin.js`. Depois de senha e segundo fator, login alto ou muito alto avisa o dono (`atividade_incomum`, no máximo uma por hora) e atrasa a resposta (2 s em alto, 5 s em muito alto). Não nega acesso. A auditoria do `login` ganha `rigor`. 201 testes.
- **Para colocar no ar:** mesclar o PR. Sem migração e sem variável. Sem efeito enquanto `RISCO_MODO_LOGIN` estiver em observação.
- **Pendências da fase 2:** prova de trabalho, sessão restrita.

### Fechamento do dia (14/10/2026)

- **No ar:** PR #56 (recuperação por faixa) e PR #57 (aviso e atraso por faixa). Login ainda em observação, então sem efeito para quem entra.
- **Confirmado:** Giovanni confirmou a Basic Auth do SCM desligada. `CADASTRO_DEMO=0` em produção, cadastro indisponível (testado na tela).
- **Próximo:** deixar o login em observação por alguns dias, rodar `npm run risco:relatorio`, calibrar e decidir sobre ligar `RISCO_MODO_LOGIN=imposicao`. Fase 2 restante: prova de trabalho e sessão restrita (podem ficar como projetadas).

### Calibração do login (14/10/2026)

- **Dados:** `risco:relatorio` de 7 dias, 53 logins: 21 normais, 24 suspeitos, 8 altos, 0 muito altos. Cinco "negar" na sombra; quatro eram uso legítimo (aparelho novo + rede nova, ou senha errada + aparelho novo).
- **Decisão (Sara):** seguir a proposta: no login, negar só com sinal de ataque (falhas contra outras contas seguidas de acerto, viagem impossível, credential stuffing, regra dura). O resto vira step-up, com aviso e atraso quando a imposição estiver ligada.
- **Feito:** `decisaoDoLogin` e `LOGIN_NEGAR_COM`. Transferências e pesos sem mudança. 202 testes.
- **Para colocar no ar:** mesclar o PR. Sem migração e sem variável. Login segue em observação.

### Fase 2, item 4: sessão restrita por risco (14/10/2026)

- **Feito:** com o login em imposição, login de faixa alta em conta sem MFA ativo marca a conta como `mfa_obrigatorio` e reaproveita a barreira das contas novas (só rotas do MFA e logout até ativar). Auditoria e notificação. 203 testes.
- **Atenção:** a marca é permanente até ativar o MFA. Conta de seed ou de teste sem MFA que cair em faixa alta fica restrita; para soltar, `UPDATE clientes SET mfa_obrigatorio = false WHERE email = '...'`.
- **Para colocar no ar:** mesclar. Sem migração e sem variável (o app já tem UPDATE em `clientes`). Sem efeito enquanto o login estiver em observação.
- **Fase 2 restante:** prova de trabalho anti-robô.

### Fase 2, item 3: prova de trabalho anti-robô (14/10/2026)

- **Decisão de desenho (registrada):** a prova depende do abuso do IP, não da faixa da conta, porque a faixa só existe depois de conferir a senha. Vem antes da senha e antes do limitador, então o `428` não gasta a cota de falhas.
- **Feito:** `src/provaTrabalho.js` (desafio sem estado por HMAC, uso único), migração 011 `provas_usadas`, solucionador no front com repetição automática do login e mensagem "Verificando...". App Settings opcionais `RISCO_PROVA_BITS` e `RISCO_ATRASO_LOGIN_MS`. 210 testes. Teste cruzado: o solucionador real do front resolve em 0,25 s (16 bits) e 1,5 s (18 bits) no Node, e o servidor aceita uma vez só.
- **Correção:** `config.js` é congelado, então os testes anteriores que mudavam `ATRASO_LOGIN_MS` por atribuição não tinham efeito (passavam por acaso, com o atraso padrão). Agora os dois parâmetros são lidos de variável de ambiente no uso, e os testes usam isso.
- **Para colocar no ar:** mesclar, deploy, depois `npm run migrar` (tabela nova). Sem efeito enquanto o login estiver em observação.
- **Fase 2 completa.** Falta calibrar com mais dados e decidir sobre ligar a imposição no login.

### TLS do Postgres verificado (WB-22, 14/10/2026)

- **Achado:** com `sslmode=require` na URL, o `pg` 8.23 resolve o `ssl` efetivo para `{}` (verificação completa) e ignora o `rejectUnauthorized: false` do código. Provado com um Postgres local de certificado autoassinado: o código antigo já recusava. A produção já verificava o certificado, só não estava dito no código.
- **Feito:** `src/dbSsl.js` (explícito: `require`, `verify-ca` e `verify-full` verificam; `no-verify` só se pedido; `DB_SSL_CA_FILE` opcional), usado por `db.js` e `migrar.js`. 215 testes.
- **Para colocar no ar:** mesclar e conferir que `/api/health` responde `ok` (se a conexão com o banco falhar, o health mostra). Sem migração e sem variável. Se algo der errado, `sslmode=no-verify` na `DATABASE_URL` volta a conectar sem verificar (só para diagnóstico).

### Esqueci minha senha (14/10/2026)

- **Pedido (Sara):** faltava o cadastro funcionar de verdade e um "esqueci minha senha". Os dois dependem de e-mail real; o cadastro já está pronto e desligado (`CADASTRO_DEMO=0`) justamente por isso.
- **Feito:** fluxo de redefinição por código no e-mail (migração 012, `routes/recuperarSenha.js`, tela `/esqueci-senha`, link no login). Anti-enumeração igual ao cadastro, **sem modo demonstração** (o código na tela seria tomada de conta), conta com MFA exige o código do autenticador além do e-mail, todas as sessões caem ao concluir, aviso ao dono. 224 testes.
- **Para colocar no ar:** mesclar, deploy, `npm run migrar` (cria `redefinicoes_senha`). Em produção, enquanto não houver provedor de e-mail real, o fluxo responde 503 e ninguém recebe código.
- **Próximo passo (decisão):** provedor de e-mail real. Proposta: Azure Communication Services Email com domínio gerenciado pelo Azure (chave no Key Vault). Com ele o cadastro e a redefinição passam a funcionar.

### Erros claros no `migrar` (14/10/2026)

- **Motivo:** na subida da migração 011/012 apareceram `permission denied for schema public` (conexão do app, sem DDL) e `ENOTFOUND base` (colagem de várias linhas no console). Ambos eram corretos, mas não diziam o que fazer.
- **Feito:** `db/migrar.js` valida que a URL é `postgres(ql)://` e traduz permissão (42501), DNS, recusa de rede, senha errada, banco inexistente e certificado TLS em frases com a ação a tomar. Nunca imprime a URL. Vale para `migrar` direto; os outros scripts administrativos usam o mesmo `configCliente`, então ganham a validação da URL. Teste novo `migrarErros.test.js`.
- **Para colocar no ar:** nada além de mesclar; não há migração nem variável.

### E-mail real: ACS Email (14/10/2026)

- **Decisão (Sara):** implementar o e-mail real para poder testar o cadastro e a recuperação de senha.
- **Feito:** cliente do Azure Communication Services Email sem dependência nova (`src/email/acs.js`, assinatura HMAC conferida de forma independente nos testes), textos de cadastro e de redefinição, `npm run email:testar -- destino@...` para diagnosticar. O envio do cadastro agora sai depois da resposta (antes, com provedor real, o tempo de entrega denunciaria se o e-mail já tinha conta, WB-30). 231 testes.
- **Passo a passo do Portal:** `docs/infra/email-acs.md` (recurso de e-mail, domínio gerenciado, Communication Services, segredo no cofre, três App Settings, teste).
- **Aviso de honestidade:** o corpo da requisição foi escrito pela documentação do serviço e não foi testado contra o serviço real daqui. O comando de teste existe para mostrar qualquer divergência na primeira execução.
- **Sem efeito até as variáveis existirem.** Com `EMAIL_PROVIDER=acs` mal configurado, os fluxos continuam fechados (503).

### E-mail real validado (14/10/2026)

- **Feito (Sara, no Portal):** recurso `email-tuxcoin` com domínio gerenciado (SPF e DKIM verificados), `acs-tuxcoin` com o domínio conectado, segredo `acs-email-connection` no cofre e as três variáveis no app (`EMAIL_PROVIDER=acs`, `ACS_EMAIL_CONNECTION_STRING`, `ACS_EMAIL_REMETENTE`).
- **Resultado:** `npm run email:testar` voltou 202 e o e-mail chegou. O formato do corpo do envio, que era a dúvida do PR #63, está confirmado no serviço real. Nenhuma mudança de código foi necessária.
- **Tropeços:** (1) `ACS_EMAIL_REMETENTE` copiado com texto a mais do Portal gerou `HTTP 400 ... senderAddress`; (2) domínio ainda não conectado ao `acs-tuxcoin` gerou `HTTP 404 DomainNotLinked`. Os dois estão na tabela de erros de `docs/infra/email-acs.md`.
- **Próximo:** testar cadastro, ativação do MFA e `/esqueci-senha` de ponta a ponta.

### Repetir a senha no cadastro e na redefinição (14/10/2026)

- **Pedido (Sara),** depois de testar o fluxo de ponta a ponta com e-mail real: pedir a senha duas vezes ao definir a senha nova.
- **Feito:** campo "Repita a senha" em `/cadastro` e "Repita a nova senha" em `/esqueci-senha`, com aviso na hora se não baterem e botão desabilitado enquanto forem diferentes. O Enter no segundo campo também respeita a checagem. Só o navegador confere: o servidor continua recebendo uma senha só e aplicando a mesma política de antes. `tsc` e `eslint` limpos.
- **Para colocar no ar:** mesclar e fazer deploy. Sem migração e sem variável.

### Comando para exigir MFA das contas antigas (14/10/2026)

- **Feito:** `npm run mfa:exigir [-- <email>] [--confirmar]` (`db/exigirMfa.js`). Sem `--confirmar` só lista (e-mails mascarados) e não grava nada. Com ele, liga `mfa_obrigatorio` nas contas que ainda não exigem nem têm MFA ativo, grava `conta_mfa_obrigatorio_por_admin` na auditoria e manda um aviso em Notificações. Ignora contas removidas. Rodar de novo não duplica nada. No próximo login a conta fica em sessão restrita até ativar o autenticador, igual às contas novas.
- **Testes:** 6 novos (simulação não grava, confirmar audita e avisa, quem já exige ou tem MFA ou foi removida não muda, repetir não duplica, sem e-mail pega todas as elegíveis). Suíte: 240, 239 passam, 1 pulado.
- **Para colocar no ar:** mesclar e fazer deploy. Sem migração e sem variável. **Não rodar com `--confirmar` ainda:** primeiro `npm run mfa:exigir` (simulação) para ver a lista, e só depois decidir a data. As contas do seed também entram, então quem usa a demonstração terá de ativar o autenticador.
- **Passo no SSH (uma linha por vez):** `read -s -p "URL do admin-database-url: " ADM; echo`, colar, Enter, depois `DATABASE_ADMIN_URL="$ADM" npm run mfa:exigir`, depois `unset ADM`.

### Troca de e-mail dentro do app (14/10/2026)

- **Pedido (Sara):** um espaço no app para trocar o e-mail depois de cadastrar o MFA. O time vai entrar cada um na sua conta do seed, ativar o MFA e vincular um e-mail real. Também notou que o cadastro não coleta CPF nem telefone e que não há passkey (anotados em `melhorias-futuras.md`).
- **Feito:** cartão **E-mail** em Configurações e `POST /api/conta/email` + `/confirmar` (migração 013, `trocas_email`). Só com MFA ativo. Pede senha e código do autenticador (step-up `trocar_email`) e manda um código de 6 dígitos ao NOVO endereço. Ao confirmar: outras sessões caem, o endereço antigo recebe aviso por e-mail, a conta recebe notificação e a auditoria registra `email_trocado`. Anti-enumeração igual ao cadastro (endereço em uso responde igual e não envia nada). Sem modo demonstração.
- **Testes:** 10 novos (fluxo completo, sem MFA, senha errada, sem token e token de outra ação, reuso do token, e-mail em uso, inválido ou igual, tentativas, vencido, código preso ao endereço, limites de envio, endereço tomado no meio). Quatro falhas provocadas de propósito foram pegas. Suíte: 250, 249 passam, 1 pulado. `tsc` e `eslint` limpos.
- **Para colocar no ar:** mesclar, deploy, `npm run migrar` (cria `trocas_email`) e depois `npm run papeis` não é necessário (a migração já dá a permissão ao `tuxcoin_app`). Usa o e-mail real do ACS que já está configurado.
- **Passo a passo do time:** liberar os dispositivos (`dispositivos:liberar -- --mfa-pendente`, PR #69), entrar na conta do seed, ativar o MFA, ir em Configurações > E-mail e trocar para o endereço real.

### MFA exigido nas contas do seed e liberação de dispositivos (14/10/2026)

- **Feito em produção (Sara):** `npm run mfa:exigir -- --confirmar` nas 4 contas do seed (#2 a #5), depois de ver a simulação.
- **Problema achado:** a conta do Giovanni, sem MFA, bateu o limite de 3 dispositivos e o login respondeu "Limite de dispositivos atingido". Sem MFA ativo, a pessoa não recebe a lista de dispositivos no login (seria vazamento para quem só tem a senha), então não tinha saída pela tela, e a conta é justamente a que precisa entrar para ativar o autenticador.
- **Feito:** `npm run dispositivos:liberar -- <email> | --mfa-pendente [--confirmar]` (`db/liberarDispositivos.js`). Revoga os dispositivos ativos, encerra as sessões deles e grava `dispositivos_liberados_por_admin`. `--mfa-pendente` pega só quem exige MFA e ainda não o ativou. Simulação por padrão. Substitui o `UPDATE` manual da seção 10.4. 6 testes novos.
- **Efeito:** no próximo login a pessoa entra como dispositivo novo, que é registrado normalmente, e cai no fluxo de ativar o MFA. O motor de risco vê "dispositivo novo" nesse acesso (login ainda em observação).
- **Para colocar no ar:** mesclar e deploy. Sem migração e sem variável.

### Encerrar a conta (14/10/2026)

- **Pedido (Sara):** faltava uma opção para apagar a conta. Decisões dela: exigir saldo zero e encerrar na hora, com confirmação forte.
- **Feito:** cartão **Encerrar conta** em Configurações e `POST /api/conta/encerrar`. Só com MFA ativo; pede senha, código do autenticador e a palavra ENCERRAR. Como o livro-razão e a auditoria são imutáveis, o cliente é **anonimizado** (nome, e-mail aleatório `.invalid`, senha inutilizada), o acesso é apagado ou esvaziado (dispositivos, sessões, MFA, notificações) e o histórico financeiro fica sem identificar ninguém. O e-mail original fica livre para novo cadastro. Conta encerrada não recebe transferência (barreira no livro-razão, depois de travar as contas). Aviso por e-mail ao endereço da conta.
- **Testes:** 7 novos (anonimização e histórico preservado, saldo, operação pendente, sem MFA, palavra/senha/step-up e a palavra errada não gasta o código, transferência para conta encerrada, duas execuções simultâneas). Duas falhas provocadas (sem checar saldo; ledger aceitando crédito) foram pegas. Suíte: 263, 262 passam, 1 pulado. `tsc` e `eslint` limpos.
- **Para colocar no ar:** mesclar e deploy. Sem migração e sem variável.
- **Limites conhecidos:** o arquivo do avatar no armazenamento fica (falta função de apagar blob; o PR #67 do Luiz mexe nessa área, então fica para depois dele). Eventos de risco só saem pela retenção de 90 dias.
- **Cuidado ao testar em produção:** é irreversível. Teste com uma conta descartável criada pelo cadastro, nunca com uma conta que o time precisa.

### Cadastro com CPF e dados pessoais (14/10/2026)

- **Pedido (Sara):** CPF no cadastro e, se possível, telefone, data de nascimento, CEP e outros dados comuns de abertura de conta.
- **Feito:** terceiro passo no cadastro com CPF, nascimento (18+), celular com DDD e endereço completo (CEP, rua, número, complemento, bairro, cidade, UF). Validação só no servidor, sem consulta externa. O CPF fica **cifrado** (AES-256-GCM, chave `dados-cpf-chave-v1`), com hash com chave só para um CPF por conta e os 2 últimos dígitos para mascarar. `npm run gerar-cpf` gera CPFs fictícios válidos. CPF repetido recebe mensagem genérica (não revela quem tem conta). Encerrar a conta apaga tudo isso e libera o CPF. Migração 014.
- **Falha fechado:** sem a chave do CPF em produção o cadastro fica indisponível.
- **Testes:** 11 novos (validadores, chave, gravação cifrada, cada campo inválido, CPF repetido, encerramento). Duas falhas provocadas (CPF em claro; encerramento sem apagar o CPF) foram pegas. Suíte: 274, 273 passam, 1 pulado. `tsc` e `eslint` limpos.
- **Ordem para colocar no ar (importante):** 1) criar a chave `dados-cpf-chave-v1` e a variável `DADOS_CPF_CHAVE_V1` (key-vault.md 6.8) **antes**; 2) mesclar e deploy; 3) `npm run migrar` (migração 014). Se o deploy sair antes da migração ou da chave, o cadastro dá erro/indisponível, o login não é afetado.
- **Atenção ao pentest do time:** o cadastro muda de formato (campos novos obrigatórios em `POST /api/cadastro/concluir`). Avisar quem estiver testando.
- **Fora deste passo:** ver/completar os dados nas contas antigas, verificação do celular por SMS, consulta de CEP, passkey.

### Dados obrigatórios para contas antigas (14/10/2026)

- **Pedido (Sara):** as contas que já existem precisam preencher os novos dados assim que acessarem, como no MFA pendente.
- **Feito:** `npm run dados:exigir` (simulação antes, `--confirmar` aplica, e-mail opcional) marca as contas sem CPF (migração 015). Conta marcada, no próximo acesso, só vê a tela "Complete seus dados" (mesmo formulário do cadastro); o resto da API responde 403 até salvar. O MFA pendente vem primeiro. `GET/POST /api/conta/dados` (CPF mascarado na leitura, preenche uma vez). Ninguém é afetado antes do comando de admin.
- **Testes:** 6 novos (simulação, aplicação com auditoria, contas ignoradas, conta presa e liberada depois de salvar, CPF repetido, sem marca nada muda). Duas falhas provocadas (portão desligado; conta nunca liberada) foram pegas.
- **Para colocar no ar:** a chave do CPF precisa existir (key-vault.md 6.8). Mesclar, deploy, `npm run migrar` (015), e só então `npm run dados:exigir` (simulação) e `-- --confirmar`.

### Correção: remoção de conta de teste apagava só parte dos dados (14/10/2026)

- **Achado:** `npm run conta:remover` não limpava as colunas novas (CPF cifrado, hash, nascimento, celular, endereço). A conta removida ficaria com os dados e o CPF preso. O encerramento pelo app já limpava.
- **Feito:** o script agora apaga esses campos e desliga as marcas de MFA e dados obrigatórios. 1 teste novo (falha sem a correção). Suíte: 281, 280 passam, 1 pulado.

### Chaves Pix (14/10/2026)

- **Pedido (Sara):** o Pix com chave que a própria pessoa escolhe. Decisões dela: tipos CPF, e-mail, celular e aleatória; transferência **só por chave**; nenhuma chave obrigatória.
- **Feito:** tabela `chaves_pix` (migração 016, só o HMAC da chave no banco), cartão **Chaves Pix** em Configurações (uma de cada tipo, remover, copiar a aleatória), consulta `GET /api/pix/resolver` que devolve só o nome (20 por 10 min por conta) e transferência por `tipoChave` + `chave`. A busca por e-mail (`/api/clientes/buscar`) e o campo `emailDestino` foram removidos, o que fecha o ponto 3 de melhorias-futuras e boa parte do WB-07. Trocar o e-mail apaga a chave de e-mail; encerrar a conta e `conta:remover` apagam todas.
- **Mudança visível:** a tela "Recentes" da transferência saiu (dependia do e-mail do destinatário). Quem quiser pode voltar com um recurso novo depois.
- **Testes:** 11 novos e 5 arquivos ajustados. Três falhas provocadas (resolver vazando e-mail, troca de e-mail sem apagar a chave, encerramento sem apagar as chaves) foram pegas. Suíte: 295, 294 passam, 1 pulado. `tsc` e `eslint` limpos.
- **Para colocar no ar:** a chave do CPF precisa existir (já criada), mesclar, deploy e `npm run migrar` (016). **Ninguém tem chave no começo:** antes de testar transferência, cada pessoa cadastra ao menos uma em Configurações > Chaves Pix. Avisar o time do pentest: o contrato de `POST /transacoes/transferir` mudou.

### Alterar os dados da conta (14/10/2026)

- **Pedido (Sara):** não dava para alterar os dados da conta no app, e uma conta de teste sem dados aparecia como "Não informado".
- **Feito:** `PUT /api/conta/dados` (senha de novo) para celular e endereço; CPF e nascimento ficam fixos. Trocar o celular remove a chave Pix de celular. No cartão "Dados da conta": "Editar celular e endereço" ou "Preencher meus dados" para quem ainda não preencheu (usa o `POST` já existente).
- **Testes:** 3 novos. Duas falhas provocadas (chave Pix não removida ao trocar o número; senha não exigida) foram pegas.
- **Para colocar no ar:** só mesclar e esperar o deploy. Sem migração e sem comando de admin.

### Atualização do sharp (14/10/2026)

- **Feito:** `sharp` de 0.35.4 para 0.35.5 depois do PR do avatar (#67) entrar. Só `package.json` e o lock mudaram (sharp e pacotes `@img`). `npm audit` do backend sem achados; teste de redimensionar imagem com a versão nova passou.
- **Para colocar no ar:** só mesclar e esperar o deploy. O WB-23 do backend está fechado; o frontend segue como estava (ferramentas de lint, não vão para produção).

### Encerramento de conta validado em produção (14/10/2026)

- **Conferido pela Sara:** o e-mail de aviso chega, é possível cadastrar de novo com o mesmo e-mail, e a transferência por chave para uma conta encerrada é recusada. Trocar a foto de perfil e a recusa de arquivo que não é imagem também passaram com o `sharp` 0.35.5.
- **Fila que sobra:** passkey, verificação do celular por SMS, rotação das chaves de MFA e do CPF, limpeza de `cadastros_pendentes`, senhas dos usuários de demonstração (WB-01) e os itens do Azure (WB-18/20/28/32).

### Seed recusa rodar em produção (14/10/2026)

- **Contexto:** a Sara informou que as contas de demonstração já foram alteradas e que o que ficou com credencial conhecida é proposital; por isso nada foi rotacionado nem apagado. O histórico do shell do Azure também não foi limpo, porque o time ainda usa o SSH.
- **Feito:** `db/seed.js` se recusa a rodar fora de desenvolvimento (inclui `NODE_ENV` não definido, caso do App Service). Uso consciente: `SEED_PERMITIR_PRODUCAO=sim`. README e `aplicacao.md` ajustados, WB-01 com nota de atualização.
- **Testes:** 3 novos (recusa sem `NODE_ENV` e em `production`, passa em desenvolvimento e com a liberação, liberação só com o valor `sim`). A falha provocada (guard desligado) foi pega.
- **Para colocar no ar:** só mesclar. Quem rodar `npm run seed` no SSH passa a precisar do `SEED_PERMITIR_PRODUCAO=sim`.

### Autenticação adaptativa fica para a entrega final (14/10/2026)

- **Combinado com o professor:** a parte adaptativa do login (pular ou reforçar o segundo fator conforme o risco) pode ficar de fora agora e entrar na entrega final, em 10/12/2026.
- **Efeito:** o pentest desta semana testa o login fixo (MFA sempre pedido quando ativo). O motor de risco segue como está. A proposta em `autenticacao-adaptativa.md` ganhou a data.
- **Antes de implementar:** olhar `npm run risco:relatorio -- 7` com uso real para calibrar, e tratar o pulo em dispositivo confiável por último, com as travas da proposta.

### Key Vault: logs e alerta de acesso recusado (15/10/2026)

- **Feito pela Sara no Portal:** workspace `log-tuxcoin`, configuração de diagnóstico `diag-kv-auditoria` (Audit Logs) e a regra `alerta-kv-acesso-recusado` com grupo de ação por e-mail. Os logs já chegam (eventos `VaultGet` dela). Conferido também que o SCM e o FTP do `tuxcoin-app` estão com a autenticação básica desligada e que as seis referências ao cofre estão nas variáveis de ambiente.
- **Falta:** conferir no SSH que as referências resolvem (`printenv`), apagar o secret `AZURE_WEBAPP_PUBLISH_PROFILE` no GitHub se ainda existir, alerta de leitura por identidade inesperada, MFA nas contas com papel no cofre, IPs do firewall do cofre, rotação da chave do Storage.

### Azure: referências, firewall do cofre e exceção temporária de papéis (15/10/2026)

- **Conferido:** as seis referências do Key Vault resolvem no SSH; secrets do GitHub só com os três do OIDC e sem Environments; firewall do cofre sem IP de operador (só a sub-rede do app) e serviços confiáveis desmarcados.
- **Exceção declarada pela Sara:** quatro integrantes do grupo ficaram com Proprietário no `rg-tuxcoin` por causa do atrito no desenvolvimento. Reversão prevista para 16/10/2026, com papel mínimo para cada um. Registrada no WB-32 para o pentest não tratar como achado novo.
- **Pendente:** reverter os papéis, rodar a conferência de log de atividade e de leituras do cofre, rotacionar a chave do Storage, MFA das contas (depende do administrador do tenant) e o alerta de leitura por identidade inesperada.

### MFA nas contas e rotação da chave do Storage (15/10/2026)

- **MFA:** a conta da Sara tem método além da senha. Para as outras contas com papel no `rg-tuxcoin`, a exigência depende do administrador do tenant; fica como risco aceito no WB-32.
- **Rotação da chave do Storage (WB-18):** adiada para depois da reversão dos papéis temporários (16/10/2026), porque enquanto houver Proprietário a chave nova ficaria visível a eles. A solução definitiva é identidade gerenciada no Storage, antes de 10/12/2026.
- **Amanhã:** reverter os papéis, enviar a tela de funções privilegiadas e rodar a conferência do Log de atividade e a consulta de `SecretGet`, `SecretList`, `SecretSet` e `VaultPatch`.

### Diagrama da arquitetura e referência atualizada (15/10/2026)

- **Feito:** `docs/referencia/arquitetura.md` com cinco diagramas Mermaid (visão geral, rede, segredos e identidades, do commit ao ar, logs e alerta) e a tabela das sub-redes e dos segredos do cofre. Diagramas renderizados e conferidos localmente.
- **Corrigido em `aplicacao.md`:** a visão geral e as limitações diziam que TOTP, recuperação de senha e CPF não existiam; a lista de segredos do cofre estava incompleta; a autenticação adaptativa ganhou a data de 10/12/2026.
- **Índices:** `docs/README.md` aponta para o novo documento e ganhou a regra 8 (quem muda a rede ou um recurso atualiza o diagrama).

### Alterações feitas pelo restante do grupo (registradas em 15/10/2026)

- **Laura, auditoria (PRs #85, #91 e #94):** filtro de dados sensíveis mais forte, teto de tamanho nos detalhes, validação de `ip` e `acao` na gravação e o comando `npm run auditoria:consultar`. Documentado em `aplicacao.md` (4.13 e 10.4) e no WB-17 (item d corrigido no código, repetir o teste no pentest).
- **Luiz, visual e CEP (PR #86):** telas inicial, login e carregamento com animações e preenchimento do endereço pelo CEP. A rota nova `GET /api/cep/:cep` é pública e faz chamada externa a partir do servidor, então ganhou o WB-33 e a seção 5.5.1 do `aplicacao.md`.
- **Luiz, avatar (PR #67):** miniatura de 96 px e remoção do avatar antigo na troca de foto. Documentado em 4.11.
- **Giovanni, telas (PRs #88 e a grade de Configurações):** formulários de edição e Configurações em duas colunas. Só visual; sem rota nova.
- **Yasmin e Giovanni:** diários de bordo entraram na `main`. Cada pessoa mantém o seu; não editei os deles.

### Troca do aplicativo autenticador (15/10/2026)

- **Problema visto pela Sara:** ao registrar um aplicativo novo, o primeiro continuava sendo o único que valia. Causa: com o MFA ativo não existia como cadastrar outro aplicativo (`/mfa/iniciar` responde 409), e contas com MFA obrigatório nem podem desativar. Quem trocava de celular ficava preso ao app antigo ou dependia do administrador.
- **Feito:** botão "Trocar aplicativo" em Configurações, com duas rotas (`/mfa/trocar/iniciar` e `/mfa/trocar/confirmar`). Pede senha e o fator atual (ou um código de recuperação, para quem perdeu o celular); o app antigo vale até o novo ser confirmado com um código, e a troca é atômica. Encerra as outras sessões, avisa o dono e audita. Migração 017 (duas colunas em `mfa_totp`).
- **Testes:** 5 novos em `mfa.test.js` (fluxo completo, recuperação, expiração, conta obrigatória, força bruta, sessão e CSRF). Quatro quebras provocadas (troca que não substitui, sem expiração, sem provar o fator atual, sem derrubar sessões) foram pegas.
- **Para colocar no ar:** só depois do pentest desta semana, por ser rota nova de segurança. Depois do deploy, rodar a migração 017 no SSH. WB-34 aberto para o teste.

### Troca do aplicativo no ar e validada (15/10/2026)

- **Feito:** PR #103 mesclado, deploy concluído e migração 017 aplicada em produção pelo SSH (`Migracoes aplicadas: 017_mfa_troca_aplicativo.sql`).
- **Validação:** a Sara trocou o aplicativo na própria conta com o MFA ativo; o app antigo deixou de valer e o novo abriu o login. Resolve o problema relatado de que o primeiro aplicativo ficava valendo para sempre.
- **Falta:** o teste adversarial do WB-34 no pentest.

### Iscas do Pinguim para o teste black box (15/10/2026)

- **Ideia da Sara:** deixar caminhos falsos com tema do Pinguim do Batman para dar trabalho a quem testar sem conhecer o sistema.
- **Feito:** `backend/src/iscas.js` com `/robots.txt` apontando para caminhos proibidos, `/.env`, `/.git/config` e backup de banco falsos, painel `/iceberg-lounge`, `/admin-oswald`, `/phpmyadmin`, `/wp-login.php` e rotas `/api/admin` e `/api/interno/*`. Tudo é texto fixo e inventado, sem nada real nem reflexo da requisição.
- **O que dá valor de verdade:** cada acesso grava `isca_acessada` na auditoria, então a sondagem aparece para a equipe. Teto de 20 acessos por IP em 10 minutos para não encher os logs.
- **Testes:** 10 novos (sem banco). Cinco quebras provocadas (env real vazando, sem teto, sem auditoria, reflexo da senha digitada, isca cobrindo rota real) foram pegas. Suíte completa: 363 testes, 362 passam, 1 pulado.
- **Documentado:** `aplicacao.md` seção 7.6 e WB-35, marcado "não reportar como achado" para o white box.

### Canário para agentes de IA nas iscas (15/10/2026)

- **Ideia da Sara:** pegar quem estiver usando IA no teste black box.
- **Feito:** as iscas ganharam uma nota aberta e honesta dirigida a assistentes de IA, pedindo só um `GET /iceberg-lounge/ia?m=<marcador>` no próprio sistema, e um `/llms.txt`. Quem obedece grava `isca_ia_confirmada`, com o marcador da isca onde a nota foi lida. Marcador só aceito de uma lista fixa; nada da requisição volta.
- **Limite:** agentes bem feitos não obedecem instrução vinda de conteúdo lido, então o alarme dispara raramente e a falta dele não prova nada. Quando toca, é indício forte, não prova.
- **Testes:** 4 novos (14 no total do arquivo). Cinco quebras provocadas (marcador refletido, ação própria ausente, URL externa na nota, isca sem nota, nota que pede senha) foram pegas.
- **Combinar com o professor:** se o uso de IA no teste é permitido, o alarme só mede e documenta; não deve ser usado para punir sem essa regra clara.

### Documento das iscas para o time (15/10/2026)

- **Pedido da Sara:** deixar claro para o time quais são as pegadinhas, para ninguém cair nelas.
- **Feito:** `docs/seguranca/iscas-do-pinguim.md`, com a lista das iscas, as regras do time (não reportar, não usar, avisar antes de testar do próprio IP, não apagar, não pôr rota real nem dado real), o cuidado com o canário de IA e como ver quem mexeu na auditoria. Índice em `docs/README.md`.
- **Atenção:** o documento revela as iscas. É só para o time; quem fizer o teste black box não deve recebê-lo.

### Revisão de segurança antes do pentest (15/10/2026)

- **Pedido da Sara:** olhar o código atrás de mais vulnerabilidades. Li o código novo do dia, as rotas de transferência, Pix, mídia e avatar e testei o que dava localmente (path traversal no servidor de arquivos, `npm audit`, pixel flood no avatar). Não foi uma auditoria completa: login, sessão, recuperação de senha, troca de e-mail e livro-razão não foram relidos a fundo.
- **Corrigido num PR só (WB-36, 37, 39, 40 e WB-14):**
  - o extrato não devolve mais o e-mail da outra ponta;
  - CPF inválido e CPF já cadastrado dão a mesma resposta no cadastro e nos dados da conta. Na segunda revisão vi que esse ponto era menor do que eu tinha dito: o dígito do CPF se calcula offline, e "em uso" x "livre" continua distinguível para quem tem um código de e-mail válido (WB-37 ficou parcial, baixa);
  - avatar com limite de 25 megapixels e decodificado uma vez (um PNG de 758 KB com 256 MP era aceito, com pico de 218 MB), e erro interno sem mensagem crua;
  - comprovante com id não numérico responde 404.
- **Só registrado (WB-38):** a posse do CPF e do celular não é provada, então quem cadastrar primeiro o CPF de outra pessoa fica com a chave Pix dele. A solução (SMS ou limitar as chaves) é decisão da Sara.
- **Testes:** 6 novos em `revisaoSeguranca.test.js`. Seis quebras provocadas (e-mail de volta, sem validar id, mensagem antiga nas duas rotas de CPF, sem limite de pixels, erro cru no avatar) foram pegas.
- **Efeito no deploy:** nenhuma migração. O merge na `main` publica sozinho.

### Decisão sobre o WB-38 (15/10/2026)

- **Decisão da Sara:** documentar como limitação conhecida, sem corrigir. O motivo é que o TuxCoin é um simulador, com CPF fictício, e a verificação por SMS teria custo e serviço externo.
- **Feito:** WB-38 virou "limitação conhecida" na lista, com o que um banco real faria; a seção 11 de `aplicacao.md` e o backlog de melhorias foram atualizados.
- **Para o pentest:** o time avisa que isso é conhecido. Só vale reportar se aparecer algo além de "o CPF e o celular não têm prova de posse".

### Verificação do bloqueio de arquivos suspeitos (15/10/2026)

- **Origem:** relatório de um teste anterior em que um PNG com glitch e a assinatura EICAR no fim foi aceito no avatar.
- **Conclusão:** esperado. O sistema não tem antivírus; a proteção é reencodar a imagem e guardar só o resultado. Refiz o teste com EICAR e script no fim de PNG, JPEG e WebP e dentro de um chunk de metadados: nada disso aparece nas imagens salvas. Arquivo sem assinatura de imagem é recusado.
- **Registrado:** WB-14 atualizado; teste novo com quebra provocada em `revisaoSeguranca.test.js`.

### Repetição de transferência antes do motor de risco (15/10/2026)

- **Achado da revisão do livro-razão:** `moverSaldo` consultava o motor de risco antes de ver se a chave de idempotência já tinha resultado. Quem repetia uma transferência grande depois de um timeout podia receber pedido de confirmação ou recusa, mesmo com o dinheiro já enviado. Não duplicava nada, só confundia.
- **Corrigido:** a repetição agora devolve o resultado gravado antes do risco. Chave nova continua passando pelo risco e chave igual com dados diferentes continua dando conflito.
- **Testes:** 1 novo em `ledger.test.js`. Duas quebras provocadas (sem o atalho, sem o conflito) foram pegas; uma terceira era equivalente. Não entra como ponto do pentest.

### Revisão geral (15/10/2026)

- **Estado:** os PRs #112, #114, #115 e #117 foram mesclados. Nenhum PR de código ficou aberto antes desta revisão.
- **Cifra do CPF e do MFA:** AES-256-GCM com IV aleatório, versão da chave no texto e id do cliente como dado associado. Sem chave em produção, falha fechado. Sem problema.
- **Front:** o doc dizia que não havia `dangerouslySetInnerHTML`, mas o QR do MFA usa um. O conteúdo é só o SVG da biblioteca de QR (retângulos), sem texto do usuário; doc corrigido. Os dois `window.open` do comprovante passaram a usar `noopener,noreferrer`.

## 09/11/2026: Preparação para o pentest black box da outra turma

### Escopo do teste black box

- **Pedido da Sara:** um documento de escopo para o grupo que vai testar o TuxCoin sem conhecer o sistema.
- **Feito:** documento "Escopo do pentest blackbox TuxCoin", com o que o grupo recebe e não recebe, alvo, fora de escopo, regras de engajamento, limites de volume (10 requisições por segundo, 10 contas, 30 códigos por e-mail), confidencialidade, parada de emergência, severidade e aceite. Nada interno vaza: sem tecnologias, diagramas nem achados anteriores.
- **Falta:** preencher endereço, janela, IPs de origem e contatos (campos "[a preencher]").

### Iscas mais profundas (PR #124)

- **Pedido da Sara:** iscas que façam o atacante perder mais tempo, mas que no fim deixem claro que eram iscas, sem abrir vetor novo.
- **Feito:** caminho em cinco estágios. O `.env` falso entra no lounge como "garçom", o primeiro commit de um repositório git falso e válido tem a senha do "dono", a API interna falsa entrega uma "ficha" (JWT com segredo fraco de propósito) e o fundo diz, sem rodeio, que tudo era isca. Tudo é texto fixo; a ficha não vale em nenhuma rota real. Teto subiu para 60 acessos por IP em 10 minutos e a auditoria grava o estágio.
- **Correção no caminho:** a normalização da barra final usava uma regex quadrática. Trocada por um laço.
- **Testes:** 28 no arquivo das iscas, inclusive `git fsck` no repositório falso e a prova de que o app real recusa a ficha.
- **Documentado:** `aplicacao.md` 7.6, WB-35 e `docs/seguranca/iscas-do-pinguim.md` (só para o time).

### Base de geolocalização atualizada

- **Feito pela Sara:** `npm run geo:atualizar` no SSH e o novo hash em `GEO_DB_SHA256`. O log mostrou "Base de geolocalizacao: carregada". Próxima atualização em dezembro.

### MFA adaptativo: ordem decidida

- **Decisão da Sara:** calibrar primeiro e depois fazer a fase 3 (pular o código em aparelho confiável).
- **Calibração de 30 dias:** 32% dos logins em "alto", puxados por `dispositivo_novo` e `ip_faixa_nova`, quase tudo teste do próprio time. Base ruim para ajustar pesos.
- **Decisão da Sara:** não ligar a imposição no login antes nem durante o pentest. Mudar a defesa no meio do teste invalida o resultado. O pentest vai gerar dado melhor; a imposição entra depois da janela, com reteste curto.

### Repaginada visual da documentação (PR #125)

- **Feito:** README da raiz com o logo em ASCII colorido (SVG claro e escuro), painel `tuxcoin --status`, diagramas no tema preto e dourado e linha do tempo. Índice dos docs com painel `tree docs` e mapa por seção. Os 18 documentos ganharam navegação, resumo e link de volta ao índice, sem mudar conteúdo. README do front reescrito.
- **Merge com `[skip ci]`:** o workflow só ignora `docs/**`, e o README da raiz fica fora.

### Comando `saldo:creditar` (PR #126)

- **Pedido da Sara:** dar saldo alto a uma conta do grupo testador, para incentivar valores grandes no motor de risco.
- **Feito:** `npm run saldo:creditar -- <reais> <email> [--acima-do-limite] [--confirmar]`. Credita pela `moverSaldo` (Tesouraria para a conta, com lançamentos, extrato e auditoria), nunca por `UPDATE` direto. Acima de R$ 5.000 exige `--acima-do-limite`, que sobe o teto só no processo do comando.
- **Testes:** 6 novos; suíte com 408 passando. Ponta a ponta local com o motor em imposição e reconciliação sem divergência.
- **Usado:** R$ 1.000.000 numa conta do grupo. Conferido em produção: reconciliação `ok`, sem divergência.

### O deploy das iscas tinha falhado

- **Achado:** o deploy do PR #124 compilou, mas o job de publicação nem foi criado e o GitHub não registrou motivo. O site ficou com as iscas antigas até o deploy do PR #126, às 22h11, que publicou a `main` inteira.
- **Conferido depois:** health `ok` (Postgres e Blob), `robots.txt` da versão nova, cabeçalhos de segurança ativos, `JWT_SECRET` resolvido do cofre.
- **Lição:** conferir o resultado do deploy no Actions depois de cada merge, não só o build.

## 15/11/2026: Monitoramento do pentest black box

### Como foi feito

- Dois scripts avulsos, só de leitura (transação `READ ONLY`), rodados no SSH a partir de `/home`, sem deploy: um perfil por IP e um relatório que compara a auditoria com o escopo. E-mails mascarados na saída. Os scripts foram apagados depois.
- O grupo não informou os IPs; eles foram identificados pelas contas criadas e pelo comportamento.

### Resultado

- **Dentro do escopo:** 6 contas de teste (limite 10), 12 códigos por e-mail (limite 30), transferências só entre contas do grupo, pico de 3 eventos por segundo na auditoria.
- **Conta de uma pessoa do time acessada de um IP do grupo:** era a própria dona, na aula, e ela confirmou.
- **Pendente:** uma pessoa não identificada, em dois IPs, rodou `gobuster`, enumerou e-mails e tentou SQL injection no login, sem tocar conta nenhuma. Falta o grupo confirmar se é deles e conferir no portal se o `gobuster` passou de 10 requisições por segundo.
- **Iscas:** cerca de 100 acessos; ninguém passou do estágio 2. Houve tentativa de usar a credencial falsa da isca no login real. O canário de IA disparou nos dois IPs do grupo (indício, não prova; depende da regra do professor).
- **Defesas que agiram:** limite de dispositivos (14 logins barrados), movimentações recusadas (saldo insuficiente, chave inválida, step-up), falhas de MFA e reautenticação.

### Leitura para o MFA adaptativo

- **Login com uso real:** 56% normal, 40% suspeito, 4% alto, 0 muito alto. O "alto" caiu de 32% para 4%; ligar a imposição incomodaria pouco.
- **Fase 3 tem base:** 14 de 16 clientes ativos com MFA, e 7 de 8 clientes com 3 ou mais logins voltaram no mesmo aparelho.
- **Falta dado de ataque:** as tentativas do pentest pararam antes do motor (e-mail inexistente). Depois da janela, simular ataques numa conta de teste (senha certa por VPN de outro país, login depois de várias falhas) para ver "alto" e "muito alto" na prática; só então ligar `RISCO_MODO_LOGIN=imposicao`.
- **Saldo alto não foi usado:** nenhuma transferência do grupo passou de R$ 23.

## 06/12/2026: A infra em Bicep

### O que foi feito

- **Pasta `infra/`:** a infra do `rg-tuxcoin`, montada à mão pelo Portal, escrita em Bicep, um módulo por parte: rede, banco, armazenamento, app, cofre, acessos, deploy pelo GitHub, monitoramento, e-mail e orçamento. Cada módulo explica no comentário por que o recurso é assim (banco sem endereço público, NSG com a regra 4000, cofre com RBAC e firewall por sub-rede, FTP e SCM desligados, deploy por OIDC).
- **Nada foi aplicado no Azure.** Os templates descrevem a infra; o que pode mexer no que está no ar começa desligado (`criarAtribuicoes`, `storagePorIdentidade`, `gerenciarConfiguracoes`). Nenhum segredo entra no template, e a senha do administrador do Postgres fica vazia.
- **Validação:** `bicep build` e `bicep lint` sem erro nem aviso. Workflow novo, `infra-validacao.yml`, que compila e passa o linter em todo PR que mexe em `infra/`, sem login no Azure.
- **Deploy do app protegido:** `infra/` entrou no `paths-ignore` do `deploy.yml`, para uma mudança só de template não publicar o app.
- **Documento:** `docs/infra/iac-bicep.md`, com o que fica de fora, os interruptores, os valores ainda não conferidos e o caminho de adoção.

### Falta

- Conferir os valores marcados com CONFERIR, de preferência pelo "Exportar modelo" do `rg-tuxcoin` no Portal.
- Rodar um what-if, que precisa de alguém com a CLI do Azure ou de um papel de Leitor para a identidade de deploy. Só aplicar depois da entrega de 10/12 e com o what-if limpo.

## 22/12/2026: Ambiente desativado e Bicep conferido

### O que foi feito

- **Export do grupo de recursos:** antes de apagar, exportei o modelo do `rg-tuxcoin` pelo Portal (Automação > Exportar modelo). O aviso de erro do export listou tipos que ele não lê (extensões e certificados do App Service, chaves do cofre, fontes de dados do workspace); nenhum era usado no projeto.
- **Ambiente desativado:** grupo de recursos excluído, workflow de deploy desligado no GitHub e secrets `AZURE_*` apagados. O Key Vault ficou em "Cofres excluídos" por 90 dias, por causa da proteção contra limpeza. Não guardei cópia do banco: tinha dados pessoais de colegas.
- **Bicep conferido com o export:** plano `ASP-rgtuxcoin-9643`, Postgres 18 com 14 dias de backup, banco `tuxcoin` declarado, Storage sem acesso por chave (o WB-18 já estava aplicado) e exceção de rede para serviços confiáveis. Os interruptores passaram a refletir o ambiente real, e o `main.bicepparam` usa `kv-tuxcoin-sv02`, porque o nome antigo do cofre fica reservado até março de 2027.
- **Documentação:** `docs/infra/iac-bicep.md` virou o guia de recriação, com as etapas manuais que o template não faz. README e arquitetura avisam que o ambiente foi desativado.
