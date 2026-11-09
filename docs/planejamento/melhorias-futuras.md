<sub>[Documentação](../README.md) / Planejamento</sub>

# Pontos de atenção pós-apresentação (consolidado, 08-09/10/2026)

> Feedback recebido do professor na apresentação do estado atual e do roadmap
> de segurança, mais ideias de produto do time, mais achados de uma revisão
> completa do código (`backend/` e `frontend/`) feita em conversa com IA antes
> de alterar o projeto. Três rodadas de revisão consolidadas aqui — nada
> abaixo foi implementado ainda, é o plano aprovado para as próximas sprints.

Princípio geral acordado: segurança é sempre prioridade quando competir por
tempo com um item de produto.

## Ordem sugerida de implementação

1. **Rate limit geral** (toda a API, não só login/transferência/avatar) +
   `helmet` para headers de segurança padrão (CSP incluso — mitiga em parte
   o risco de token JWT em `localStorage`, ver observação mais abaixo).
2. **Fluxo de cadastro de cliente** (hoje só existe seed manual,
   `backend/db/seed.js`). Incluir: reaproveitar a política de senha de
   `backend/src/senha.js` (já usada na troca de senha), confirmação de senha e
   validação de formato de email no formulário, e um checkbox simples de consentimento (exercício de
   LGPD, não precisa ser jurídico de verdade).
3. ~~**Chave PIX opaca**~~ **Feito em 14/10/2026** (migração 016, seção 4.22 de `aplicacao.md`): a pessoa escolhe CPF, e-mail, celular ou chave aleatória; a busca por e-mail foi removida e a consulta tem limite próprio. Texto original: **Chave PIX opaca** definida/gerada no cadastro, substituindo a busca de
   destinatário por email (hoje previsível, `nome@tuxcoin.test`) na rota
   `GET /api/clientes/buscar` — mais rate limit nessa rota especificamente
   (hoje não tem, diferente de login/transferência).
4. **HMAC no comprovante de transferência**: hash calculado sobre os dados
   da transação (id, valor, origem, destino, data), guardado no banco e
   impresso como "código de verificação" no PDF (`backend/src/comprovante.js`);
   opcionalmente um endpoint que recalcula e confere o código. Usar uma
   chave de assinatura própria (`COMPROVANTE_HMAC_SECRET`), separada do
   `JWT_SECRET` — ver item 6.
5. **Idempotência na transferência**: hoje `POST /api/transacoes/transferir`
   não tem nenhuma defesa server-side contra repetição (o frontend só
   desabilita o botão durante a chamada). Um timeout de rede seguido de
   nova tentativa gera uma transferência duplicada de verdade. Solução
   padrão: o frontend gera uma chave única por tentativa, o backend guarda
   essa chave ligada à transação e devolve o resultado já processado se ela
   repetir, em vez de debitar de novo.
6. **Revisão de fail closed** nos pontos críticos (transferência, verificação
   de token de mídia, upload de avatar) — mais auditoria de código
   existente do que feature nova; a transferência já usa transação SQL com
   `FOR UPDATE`, então o foco é confirmar que nenhum caminho de erro deixa
   algo "permitido por omissão".
7. **Separação de segredos por finalidade**: hoje `backend/src/auth.js` usa
   o mesmo `JWT_SECRET` para o token de sessão do cliente e para o token de
   mídia de curta duração. Trocar para chaves próprias por uso
   (`JWT_SECRET`, `JWT_MIDIA_SECRET`, `COMPROVANTE_HMAC_SECRET` do item 4).
   Junto, adicionar um campo `tipo` explícito no token de sessão e fazer
   `exigirAutenticacao` confirmá-lo, em vez de confiar implicitamente no
   formato do payload.
8. **TLS do Postgres com verificação de certificado**: `backend/src/db.js`
   usa `rejectUnauthorized: false` — criptografa mas aceita qualquer
   certificado do servidor. Trocar para `rejectUnauthorized: true` com o
   certificado raiz da Azure, ou `sslmode=verify-full` na `DATABASE_URL`.
9. **Auditoria de tentativa de acesso não autorizado**: hoje, pedir um
   recurso de outro cliente (ex. comprovante de uma transação que não é
   sua) devolve 404 igual a um id inexistente — correto para não vazar
   informação, mas isso nunca é registrado como evento de auditoria
   distinto. Vale logar esse padrão (sem mudar a resposta HTTP) para
   detectar reconhecimento/enumeração durante o pentest.
10. **Limite de valor por transação e por dia**: hoje só existe limite de
    frequência (rate limit), nenhum limite de valor. Mesmo sem o motor de
    risco completo (item 11), um limite fixo simples já é um controle de
    aplicação relevante.
11. **MFA adaptativo com motor de risco simples** (sinais: IP/geolocalização
    nova, horário fora do padrão, dispositivo novo, tentativas de login
    recentes, valor da transferência). Depende de MFA existir primeiro
    (hoje não há segundo fator nenhum) — maior esforço do lote, por isso
    fica mais pra frente na ordem.
12. **Observabilidade centralizada** (Application Insights, já no checklist
    do Giovanni): hoje logs ficam espalhados em três lugares sem relação
    entre si (tabela `logs_auditoria` no Postgres, arquivos no container
    `logs-auditoria` do Blob, log bruto do processo no Kudu) — dificulta
    investigar qualquer achado do pentest em produção.
13. **Gate de segurança no CI/CD**: `.github/workflows/deploy.yml` hoje
    publica sem rodar lint, teste ou `npm audit`. Adicionar
    `npm audit --audit-level=high` como step, e considerar GitHub Code
    Scanning (CodeQL, gratuito em repositório público) — bom argumento de
    maturidade para um projeto de segurança.
14. **Endpoint de exclusão/anonimização de conta** (LGPD) — já era uma
    reflexão solta no checklist antigo; com cadastro de cliente real
    entrando em cena (item 2), fica mais concreto decidir isso agora em vez
    de deixar para depois.
    **Implementado em 14/10/2026** (anonimização, só com saldo zero e MFA; ver
    `aplicacao.md`, seção 4.20). Pendente: apagar o arquivo do avatar no
    armazenamento e decidir se o encerramento ganha prazo para desistir.
15. **Fluxo de "esqueci minha senha"** (pode ser simulado, sem email de
    verdade) — hoje nem existia porque não havia cadastro; com cadastro
    chegando, alguém vai esquecer senha de teste.
    A troca de senha com a senha atual já existe (10/10/2026); falta só a
    recuperação para quem esqueceu.
    **Implementado em 14/10/2026** (código por e-mail, MFA obrigatório para contas com
    segundo fator, sem modo demonstração). Depende de provedor de e-mail real para
    funcionar em produção. Ver `aplicacao.md`, seção 4.18.

## Decisões a documentar explicitamente (não são lacunas, são escolhas conscientes)

- **Token JWT em `localStorage`** (`frontend/src/lib/api.ts`): padrão comum
  em SPA, mas vulnerável a roubo via XSS. Mudar para cookie `httpOnly` é
  esforço grande (muda CORS, logout, etc.); por ora documentar como
  limitação conhecida, igual já é feito com a falta de revogação de JWT. O
  CSP do item 1 reduz o risco de XSS acontecer em primeiro lugar.
- **Pontos únicos de falha assumidos por custo**: App Service B1 sem
  redundância de zona, Postgres Burstable sem HA, Blob Storage em LRS. Para
  conta de estudante é decisão razoável — vale deixar isso explícito no
  README ou no plano de disaster recovery (já no checklist da Sara), em vez
  de parecer um esquecimento numa defesa de projeto de segurança.
- **Sem WAF/Front Door na frente do App Service, de propósito**: um WAF
  filtraria parte dos ataques antes de chegar no código, o que mascararia
  achados do pentest que a instância vai receber. Documentar como escolha
  deliberada, não lacuna.

## Observações de quem revisou o código antes de propor isso

- Renomear diretórios/rotas da API por si só tem pouco valor real: a
  maioria já exige token (`exigirAutenticacao` em `backend/src/auth.js`) e
  devolve 401 uniforme para rota inexistente ou sem permissão. O ganho de
  verdade contra enumeração automatizada vem do rate limit geral (item 1) e
  da troca de email previsível por chave opaca (item 3), não de ofuscar
  nome de pasta.
- As páginas estáticas do Next (`/dashboard`, `/transacoes`, etc.) são
  descobríveis por dirbuster/gobuster, mas não expõem dado real (os dados
  vêm só da API, que é protegida) — risco baixo, não é prioridade.
- Revisão cobriu: `auth.js`, `rateLimit.js`, `routes/clientes.js`,
  `routes/transacoes.js`, `routes/media.js`, `routes/health.js`, `blob.js`,
  `avatar.js`, `auditoria.js`, `db.js`, `comprovante.js`, `schema.sql`,
  `seed.js`, `server.js`, `.env.example`, `docker-compose.yml`,
  `deploy.yml`, `api.ts`, `ClientLayout.tsx`, `TransferForm.tsx`, mais os
  docs `docs/projeto/divisao-equipe.md` e `docs/projeto/custo-estimado.md`. Nada de novo encontrado em
  `blob.js`, `avatar.js` e `auditoria.js` — já estão bem implementados.

---

# Melhorias futuras — um checklist por pessoa

Ideias de evolução do projeto, organizadas pela mesma divisão de
responsabilidade da `docs/projeto/matriz-acesso.md` (cada um mexe principalmente na
própria área, mas nada aqui é obrigatório pro aceite da sprint — é lista
de próximos passos, não pendência). Alguns itens já estavam registrados
como "deferred" em `docs/projeto/divisao-equipe.md`; outros são ideias novas.

Prioridade sugerida: os itens marcados **(segurança)** valem mais a pena
antes do pentest; o resto é melhoria de produto/qualidade, pode vir depois.

## Sara — infra geral

- [x] **(segurança)** NSG na sub-rede `private-endpoints`: concluído em
      09/10/2026 (regras 100 e 4000, política de rede habilitada). Falta
      validar o bloqueio de forma ativa no pentest, já que o Observador de
      Rede exige VM. Detalhes em `docs/projeto/divisao-equipe.md`.
- [ ] Validar o NSG ativamente no pentest: tentar alcançar o Private
      Endpoint do Blob a partir da sub-rede do Postgres e confirmar a
      negação pela regra 4000. Considerar também NSG nas sub-redes
      `default` e `app-service-outbound` (WB-20 em
      `docs/seguranca/pontos-pentest-whitebox.md`).
- [ ] **(segurança)** Revisar se dá pra também colocar o Postgres atrás de
      Managed Identity/Entra ID em vez de senha, já que a autenticação
      Entra ID foi habilitada no servidor mas a app ainda usa
      usuário/senha na `DATABASE_URL`.
- [ ] Configurar um alerta de orçamento no Azure (Cost Management) pra
      avisar antes de estourar o crédito de estudante.
- [x] Diagrama da arquitetura (VNet, sub-redes, Private Endpoint, App
      Service, Key Vault, logs, deploy) em `docs/referencia/arquitetura.md`
      (15/10/2026). Atualizar quando a rede ou os recursos mudarem.
- [ ] Documentar um plano de disaster recovery simples: se o App Service
      cair, quanto tempo leva pra recriar tudo do zero seguindo a doc?
      (incluir a nota sobre pontos únicos de falha assumidos por custo —
      ver seção consolidada acima)

## Giovanni — App Service / API

- [x] Fechar o CI/CD via OIDC. **Feito em 13/10/2026** pelo Giovanni
      (PR #53, `deploy.yml` migrado). A parte do Azure já estava pronta
      (identidade `id-tuxcoin-github-deploy`, credencial federada, papel
      Contribuidor do Site e secrets no GitHub, feitos pela Sara em
      10/10/2026). Concluído no mesmo dia: `deploy.yml` aplicado e testado na
      aba Actions, secret `AZURE_WEBAPP_PUBLISH_PROFILE` apagado e Basic Auth
      do SCM desligada. Passo a passo em `docs/infra/handoff-cicd-oidc.md`.
- [ ] Proteger a `main` (bloquear push direto, exigir PR, bloquear force
      push). O GitHub gratuito não aplica regras em repositório privado.
      Enquanto isso vale o combinado do grupo (`docs/README.md`, regra 5).
      Resolver com plano GitHub Team ou outra solução quando fizer sentido.
- [ ] Adicionar Application Insights (monitoramento) no App Service, pra
      ter métricas de erro/latência sem precisar ficar lendo log bruto no
      Kudu.
- [x] Endpoint de health check (`/api/health`) melhorado — agora checa de
      verdade a conexão com Postgres e Blob Storage (com timeout e cache
      curto), não só "ok" fixo.
- [x] **(segurança)** Rate limiting ampliado: login (10 tentativas
      falhas/15min por IP) e transferência (30/15min por cliente), além do
      upload de avatar que já existia — `backend/src/rateLimit.js`.
- [x] Paginação no extrato (`GET /api/transacoes`) — ganhou `?pagina=`,
      `?limite=`, `?tipo=` e `?desde=`, mais `GET /api/transacoes/resumo`
      pros totais.

## Yasmin — PostgreSQL

- [ ] Separar `db/schema.sql` em migrations versionadas (ex: pasta
      `db/migrations/001_inicial.sql`, `002_...`) em vez de um schema
      único — facilita evoluir o banco sem recriar tudo.
- [ ] Configurar backup automático do Postgres Flexible Server (o Azure
      já oferece isso, só precisa confirmar a política de retenção).
- [ ] Adicionar índices nas colunas mais consultadas (`clientes.email`,
      `transacoes.cliente_id`) se ainda não existirem — melhora
      performance do extrato e do login.
- [ ] Métricas básicas de uso (Azure Monitor) no Postgres — CPU, conexões
      ativas, pra entender se o B1ms/Burstable aguenta a carga do
      pentest.

## Luiz — Blob Storage (comprovantes, avatars)

- [ ] **(segurança)** Refactor pra Managed Identity no Storage (plano de
      4 passos já detalhado em `docs/projeto/divisao-equipe.md`) — tira a
      dependência da connection string com chave de conta.
      **Código pronto**: `src/blob.js` usa a identidade gerenciada quando
      existe `AZURE_STORAGE_ACCOUNT_URL` e mantém a chave para o Azurite.
      Falta aplicar no Azure (ligar a identidade, papel nos containers,
      trocar a variável e desligar a chave): `docs/infra/managed-identity-storage.md`.
- [x] Lifecycle policy no container `avatars`: hoje um avatar antigo fica
      pra sempre no Storage mesmo depois de trocado (`src/blob.js` não
      apaga o anterior ao subir um novo) — ou implementa a limpeza no
      código, ou configura uma regra de ciclo de vida no Azure.
- [x] Gerar uma miniatura (thumbnail) do avatar além da imagem original,
      pra não carregar o arquivo grande toda vez que só precisa do ícone
      pequeno no cabeçalho.
- [x] Melhorar o layout do comprovante em PDF (`src/comprovante.js`) —
      hoje é bem simples; dá pra caprichar mais na identidade visual.

## Laura — auditoria / logs

- [ ] Construir uma telinha (ou endpoint) simples de consulta aos logs de
      auditoria, já que hoje eles só existem como linhas no Postgres e
      arquivos de texto no Blob, sem nenhuma visualização.
- [ ] **(segurança)** Definir uma política de retenção pros logs — quanto
      tempo eles ficam guardados, e se o container `logs-auditoria`
      deveria ter immutable storage (WORM) pra garantir que ninguém
      (nem um operador comprometido) consegue apagar/alterar o histórico
      depois de gravado.
- [ ] Alertas básicos: por exemplo, avisar (ou pelo menos registrar
      destacado) se o mesmo cliente errar a senha várias vezes seguidas —
      hoje o login registra auditoria, mas não sinaliza padrão suspeito.
- [ ] Documentar, do ponto de vista de auditoria, quais eventos hoje
      **não** são logados e talvez devessem ser (ex: tentativa de login
      com senha errada é logada? tentativa de acessar avatar de outro
      cliente?). **Ver item 9 da seção consolidada acima** — tentativa de
      acesso não autorizado a recurso de outro cliente é um caso concreto
      disso.

## Time inteiro — antes do pentest

- [ ] **(segurança)** Trocar as credenciais de seed (`tuxcoin123` igual
      pra todo mundo) por senhas fortes e distintas — já registrado como
      aviso em `docs/projeto/divisao-equipe.md`.
- [ ] **(segurança)** Avaliar MFA nos logins dos clientes, se der tempo.
- [ ] Cada um criar e manter o próprio `docs/diarios/diario-<nome>.md`.
- [ ] Manter `docs/seguranca/pontos-pentest-whitebox.md`: todo ponto novo que o time
      achar entra lá com o próximo número `WB-NN`.

## Transversais — não são de uma pessoa só

Itens que cruzam mais de uma área (código + infra), então cabe ao time
decidir quem puxa cada um.

### Segurança da API

- [x] **(segurança)** CORS restrito — `server.js` agora usa
      `cors({ origin: ['http://localhost:3000', 'https://tuxcoin-app.azurewebsites.net'] })`
      em vez de aberto pra qualquer origem.
- [ ] **(segurança)** Corrigir a lista de origens do CORS em `server.js`:
      ela aponta para `https://tuxcoin-app.azurewebsites.net`, mas o domínio
      real do App Service tem sufixo aleatório (ver `docs/projeto/divisao-equipe.md`).
- [ ] **(segurança)** Adicionar `helmet` (`npm install helmet`) —
      configura de uma vez vários headers HTTP de segurança
      (`X-Content-Type-Options`, `X-Frame-Options` etc.) que hoje faltam.
- [x] **(segurança)** Rate limit no login (10 tentativas falhas/15min por
      IP) resolveu a brecha de força bruta — `backend/src/rateLimit.js`.
- [ ] **(segurança)** O JWT não tem revogação: se um token vazar, ele
      continua válido até expirar (8h) mesmo que a senha seja trocada
      depois. Pra um projeto que vai ser pentestado, é um achado bem
      provável — vale pelo menos documentar essa limitação conhecida, se
      não der tempo de implementar uma blocklist/versão de token.

### Cadastro e auditoria (11/10/2026)

- [ ] **(segurança)** Versionar o gatilho de append-only de `logs_auditoria`
      numa migração. Hoje ele existe só no banco de produção (WB-17). Provar
      também se o `DELETE` é bloqueado. Precisa da saída de `\d+ logs_auditoria`
      em produção.
- [ ] Script de purga de `cadastros_pendentes` vencidos, no mesmo molde do
      `risco:purgar` (WB-30, item e).
- [ ] **(segurança)** Trocar o modo demonstração do cadastro por provedor de
      e-mail real. Quando o envio passar de 150 ms, subir o piso de tempo do
      passo 1 ou tirá-lo do caminho da resposta (WB-30).
- [x] Desligar `CADASTRO_DEMO` nas App Settings fora das apresentações:
      desligado em 11/10/2026. Religar só para apresentar.
- [ ] Contadores de limite do cadastro em armazenamento persistente se houver
      mais de uma instância (WB-08, WB-30).
- [x] MFA obrigatório no cadastro (13/10/2026, migração 010, só contas novas).
- [x] CPF fictício cifrado no cadastro, com nascimento, celular e endereço (14/10/2026, migração 014, seção 4.21 de `aplicacao.md`). Contas antigas são obrigadas a completar com `npm run dados:exigir` (migração 015). Pendente: tela para consultar os dados depois, rotação com recifragem.
- [x] Troca de e-mail dentro do app, só com MFA ativo (14/10/2026, seção 4.19 de `aplicacao.md`).
- [x] Telefone no cadastro (14/10/2026, sem verificação). [ ] Verificação do celular por SMS (depende de serviço de SMS e custo). Sem ela, a posse de CPF e celular não é provada e o WB-38 fica como limitação conhecida (decisão de 15/10/2026).
- [ ] Passkey (WebAuthn) como segundo fator ou entrada sem senha: registro, login, recuperação e o efeito no motor de risco.
- [x] Comando de manutenção para exigir MFA de contas antigas: `npm run mfa:exigir` (14/10/2026).
- [ ] Decidir a data em que todas as contas antigas passam a exigir MFA e rodar o comando.
- [x] **(segurança)** Step-up (`exigirStepUp`) implementado em 12/10/2026.
- [ ] **(segurança)** Troca de dispositivo com TOTP quando o limite de 3 estiver cheio.
- [x] Purga de tokens vencidos (`npm run tokens:purgar`, 13/10/2026): `mfa_desafios`, `mfa_stepup`, `troca_dispositivo` e `cadastros_pendentes`. Fica pendente decidir a purga de `refresh_tokens` antigos (hoje servem para detectar reuso).
- [ ] Script de recifragem dos segredos TOTP para rotação da chave do MFA.
- [ ] Limpar `mfa_desafios` vencidos (purga junto com `cadastros_pendentes`).

### Key Vault e dispositivos (11/10/2026)

- [x] **(segurança)** Criar `app-database-url` no cofre e trocar a
      `DATABASE_URL` para o usuário `tuxcoin_app` (fecha o WB-19). Feito em
      12/10/2026. Senha do administrador trocada no mesmo dia.
- [ ] **(segurança)** Remover o direito do `tuxcoin_app` de ler e escrever
      onde não precisa e avaliar Entra ID no Postgres, para a conexão do app
      deixar de ter senha (risco residual do WB-19).
- [ ] **(segurança)** Identidade gerenciada no Storage e remoção da chave de
      conta (WB-18).
- [x] **(segurança)** Logs de diagnóstico do cofre ligados em 15/10/2026
      (`diag-kv-auditoria`, categoria Audit Logs, workspace `log-tuxcoin`) e
      alerta de operação recusada (`alerta-kv-acesso-recusado`). Falta um
      alerta de leitura de segredo por identidade que não seja o app nem a
      operadora, que depende de ver os eventos `SecretGet` reais.
- [ ] **(segurança)** Exigir MFA no Azure nas contas que têm papel no cofre.
- [ ] Rotacionar a chave da conta de armazenamento e a nova versão do
      segredo `app-storage-connection` (a chave antiga ficou um tempo em texto
      nas App Settings). Serve de ensaio do processo de rotação.
- [ ] Definir validade e rotina de rotação dos segredos, com alerta de
      vencimento. Sem alerta, um segredo vencido derruba o app.
- [ ] Reavaliar o ponto de extremidade privado do cofre, depois da decisão
      de custo (cerca de US$ 7 a 8 por mês).
- [ ] Script `npm run dispositivos:liberar -- <email>`, com simulação por
      padrão, no molde do `conta:remover`. Hoje a liberação é um comando
      manual no SSH (`docs/referencia/aplicacao.md`, seção 10.4).
- [x] Troca de dispositivo com TOTP quando o limite está cheio (12/10/2026, migração 009).
- [ ] **Depois do TOTP:** sinal de
      risco para cookie com agente diferente e, no longo prazo, passkey
      (`docs/planejamento/sessoes-dispositivos.md`).
- [ ] Rotacionar as senhas das contas do seed (WB-01). O cofre e as
      referências já existem, então este ponto não depende mais de infra.

### Infraestrutura como código (IaC)

- [ ] **Fazer por último, depois que o resto do time terminar as próprias
      mudanças de infra** (NSG, Managed Identity, etc.) — capturar tudo em
      Bicep antes disso significa reescrever o Bicep de novo a cada
      alteração manual no Portal. Quando a infra estiver "fechada", aí
      sim vale a pena documentar o estado final em Bicep ou Terraform:
      não é pra recriar do zero (excluir o Postgres apagaria os dados),
      mas como registro versionado da infra — bom argumento de maturidade
      pra um projeto de segurança. Obstáculo conhecido: deploy normal de
      Bicep usa `az deployment group create` (Azure CLI), que esse tenant
      não tem — testar se o Portal aceita subir o `.bicep` direto em
      "Implantar um modelo personalizado" antes de investir tempo nisso.
- [ ] Mover os segredos (`DATABASE_URL`, `AZURE_STORAGE_CONNECTION_STRING`,
      `JWT_SECRET`) das Application Settings do App Service pro **Azure
      Key Vault**, com o App Service lendo por referência em vez do valor
      direto — reduz quem consegue ver o segredo em texto puro no Portal.

### Qualidade / confiabilidade

- [ ] Zero testes automatizados no projeto (nem unitário nem de
      integração). Mesmo alguns testes básicos (login, transferência,
      validação de avatar) dariam segurança pra mexer sem quebrar nada.
- [ ] Ativar `npm audit` / Dependabot no GitHub pra pegar vulnerabilidade
      de dependência automaticamente, sem depender de alguém lembrar de
      rodar `npm audit` manualmente. **Ver item 13 da seção consolidada
      acima** — vale juntar com o gate de CI/CD.

### Dados pessoais / LGPD (exercício válido mesmo sendo simulado)

- [ ] Pensar em por quanto tempo os dados dos "clientes" ficam guardados,
      se faria sentido ter um endpoint de exclusão de conta, e se os logs
      de auditoria guardam dado sensível demais (ex: IP completo pra
      sempre) sem necessidade. **Ver item 14 da seção consolidada acima**.

### Produto / UX (mais cosmético)

- [ ] Responsividade mobile do front — hoje é bem simples, sem nenhum
      ajuste pra tela pequena.
- [ ] Mensagens de erro mais amigáveis pro cliente final, em vez de texto
      cru vindo direto da API.

- [ ] Proteção de branch na `main` no GitHub (exigir PR, bloquear push direto). Em 12/10/2026 houve commits diretos na `main` que redeployaram sem revisão (regra 5 do `docs/README.md`).

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
