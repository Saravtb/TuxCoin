<sub>[Documentação](../README.md) / Projeto</sub>

# Tux Coin — escopo e divisão da equipe (decisões)

> Escopo da primeira versão, decisões de desenho e o deploy real no Azure, decisão por decisão.

## Escopo da v1 (decidido)
- Banco digital **simples**: conta, saldo, depósito inicial, transferência
  entre os 5 clientes, extrato isolado por cliente.
- **Sem catálogo/venda de produtos por enquanto** — pode virar evolução
  futura, depois que o core estiver redondo.
- **Azure Blob Storage volta a fazer parte do projeto**, mas não para
  imagem de produto (isso saiu de escopo). Usos definidos:
  - Comprovante de transferência em **PDF** (gerado a cada transação)
  - Foto/avatar de perfil do cliente
  - Logs de auditoria da aplicação
- Geração do comprovante em PDF é responsabilidade do **backend** e entra
  no escopo desta fase (não é "feature futura").
- Comprovante é **síncrono**: gerado na hora da transferência, cliente já
  baixa em seguida (não é gerado sob demanda depois, ao abrir o extrato).
- Avatar/foto de perfil é **opcional e sob demanda**: o cliente só envia
  uma imagem se quiser personalizar a conta (não é obrigatório no
  cadastro).
- **Todas as ações do cliente geram log de auditoria** (login, transferência,
  contratação, alteração de avatar etc.).
- **Logs de auditoria ficam registrados em dois lugares**: uma tabela no
  PostgreSQL (para consulta/filtro rápido pela aplicação) e também um
  arquivo no container `logs-auditoria` do Blob Storage (alinhado com o
  papel só-leitura da Laura nesse container).

## Identidade visual do comprovante (decidido)
- Layout **padrão/simples**, sem exagero, com dois elementos de marca
  fixos: o **pinguim Tux (mascote do Linux)** e uma **moeda**, remetendo
  ao nome "Tux Coin". O resto do comprovante segue o padrão comum de
  recibo (dados da transação, data, valor, remetente/destinatário, saldo
  após).

## Segurança do upload de avatar (decidido e já implementado)
Como o avatar é a única entrada de arquivo binário vinda direto do cliente
no projeto, o upload passa por (ver `src/avatar.js`):
- Nunca confiar em extensão nem Content-Type enviados pelo cliente —
  validação do tipo real do arquivo pelos magic bytes no servidor.
- Lista branca restrita de formatos (jpg, png, webp); SVG e qualquer outro
  formato são rejeitados.
- Limite de tamanho de arquivo (3MB).
- Renomeação do arquivo no servidor (UUID gerado no backend, nunca o nome
  original enviado pelo cliente).
- Reencode via `sharp` antes de salvar — remove metadados EXIF e
  neutraliza "polyglot files".
- Container privado, acesso via SAS token com expiração curta (15 min).
- Autorização no backend: cliente só altera o próprio avatar.
- Rate limiting (10 uploads por 15 min por cliente).
- Erros de upload voltam como JSON limpo — nunca stack trace do servidor
  (isso foi encontrado e corrigido durante os testes).

## Papéis da equipe (decidido)
- Divisão de papéis **separada por pessoa** (não é "todo mundo mexe em
  tudo") — confirmado depois de discutir riscos de conflito de deploy e,
  principalmente, porque o critério de aceite pede RBAC com permissões
  **limitadas por recurso**: se todos tivessem acesso igual a tudo, não
  haveria nada de RBAC para demonstrar.
- Documentação em formato de **diário de bordo, um arquivo por pessoa**
  (cada um registra cronologicamente o que foi fazendo), mantido no
  **GitHub** do projeto, em `docs/diarios/diario-<nome>.md`:
  `docs/diarios/diario-sara.md`, `docs/diarios/diario-giovanni.md`, `docs/diarios/diario-yasmin.md`,
  `docs/diarios/diario-luiz.md`, `docs/diarios/diario-laura.md`.
- Equipe e mapeamento de acesso confirmados — ver `docs/projeto/matriz-acesso.md`
  (também salvo neste Project) para a tabela completa.

## Estágio atual do projeto
A equipe amadureceu o desenho antes de construir (decidido em 18/09), e o
código já reflete todas as decisões acima: banco simples sem catálogo,
Blob Storage com os três containers, comprovante em PDF com a identidade
visual combinada, upload de avatar com as validações de segurança
combinadas, e auditoria completa em dois lugares. Testado de ponta a
ponta localmente (Postgres + emulador Azurite) antes da entrega.

## Deploy real no Azure — progresso (decidido: segurança é prioridade)
A equipe decidiu, durante o provisionamento manual pelo Portal, que
**segurança é a prioridade do projeto**: sempre que a opção mais segura
exigir mais passos, ela é a escolhida, mesmo custando mais trabalho que o
caminho padrão/simplificado do README original.

- **PostgreSQL Flexible Server** (`tuxcoin-db`): criado com **Acesso
  Privado (VNet Integration)**, não acesso público com firewall aberto —
  o README tinha uma instrução de firewall `0.0.0.0-255.255.255.255` que
  foi identificada como insegura e descartada. Autenticação Entra ID
  habilitada (admin: sara.bispo@portalsesisp.org.br), além da
  PostgreSQL padrão. VNet `rg-tuxcoin-vnet` criada automaticamente nesse
  passo, com a sub-rede `default` (10.0.0.0/24) delegada ao Postgres.
- **Azure Storage Account** (`tuxcoinstorage`): **criado com sucesso em
  19/09**, com acesso público **desabilitado** e conectividade via
  **Private Endpoint** (`pep-tuxcoinstorage-blob`, mesmo padrão usado no
  Postgres), zona DNS privada `privatelink.blob.core.windows.net`. Isso
  exigiu expandir o espaço de endereços da VNet (novo bloco `10.0.1.0/24`,
  já que o bloco original `10.0.0.0/24` estava todo ocupado pela sub-rede
  do Postgres) e criar uma nova sub-rede dedicada, `private-endpoints`
  (10.0.1.0/24, sem delegação). Também habilitados: soft delete de blob e
  container (7 dias), TLS mínimo 1.2, acesso anônimo a blob desabilitado,
  criptografia de infraestrutura (dupla camada). Defender para
  Armazenamento **ficou desligado** por decisão de custo (conta de
  estudante). Acesso por chave da conta segue habilitado por enquanto
  (ver item de Managed Identity em "Em aberto").
- **App Service** (`tuxcoin-app`): **criado com sucesso em 19/09**. Node
  24 LTS (Node 20 não estava mais disponível como opção), Linux, Brazil
  South, plano Básico B1 (o Free/Shared não suporta VNet Integration, que
  é essencial pra alcançar o Postgres e o Storage privados; ~US$14,60/mês,
  dentro do orçamento). Redundância de zona e Instância Gerenciada
  desligadas. Implantação contínua (GitHub Actions) e autenticação básica
  de deploy deixadas desabilitadas — deploy manual por enquanto. Rótulo
  `responsavel: giovanni` (é o recurso dele na matriz de acesso, diferente
  do Postgres/Storage que ficaram como `sara`).
  **Integração de Rede Virtual (saída) habilitada**, numa terceira
  sub-rede nova, `app-service-outbound` (10.0.2.0/24) — foi preciso
  expandir a VNet mais uma vez, já que os dois blocos anteriores estavam
  totalmente ocupados pelas sub-redes do Postgres e dos Private
  Endpoints. Com isso, a VNet `rg-tuxcoin-vnet` tem hoje três sub-redes:
  `default` (Postgres, delegada), `private-endpoints` (Storage, sem
  delegação) e `app-service-outbound` (App Service, delegada
  automaticamente a `Microsoft.Web/serverFarms`).

## Bug encontrado e corrigido no teste em produção — avatar/comprovante não carregavam (19/09)
Ao testar o fluxo completo em produção, o upload de avatar funcionava (o
backend grava no Blob normalmente, via VNet), mas a **imagem não aparecia**
na tela. Causa raiz: `gerarUrlTemporaria` (em `src/blob.js`) montava uma
URL SAS pública (`https://tuxcoinstorage.blob.core.windows.net/...`) e
mandava ela direto pro navegador do cliente carregar via `<img src>`. Isso
funcionava com a Storage Account com acesso público habilitado, mas deixou
de funcionar quando decidimos desabilitar o acesso público por completo
(só Private Endpoint dentro da VNet) — a rede barra a requisição antes
mesmo de validar o SAS token, então nenhum SAS resolveria isso sozinho.

Duas opções foram consideradas: reabilitar acesso público na Storage
Account (rápido, mas contraria a decisão de manter tudo privado) ou fazer
o próprio backend servir o arquivo (mais trabalho, mas mantém a Storage
Account 100% privada). **Escolhida a segunda**, pela mesma prioridade de
segurança já registrada neste documento:
- `src/blob.js`: `gerarUrlTemporaria` (SAS) substituída por
  `baixarArquivo`, que baixa o blob via SDK (o App Service alcança a
  Storage Account pela VNet Integration) e devolve um stream.
- `src/auth.js`: novo par `assinarTokenMidia` / `verificarTokenMidia` — um
  JWT de curta duração (15 min), escopado para um único arquivo
  (`container` + `arquivo`), no lugar do SAS. A autorização (quem pode
  pedir aquele arquivo) continua decidida no momento em que o token é
  emitido, nas rotas que já checavam o dono do arquivo.
- `src/routes/media.js` (nova rota): `GET /api/media/:token` valida o
  token e faz o proxy do conteúdo do blob pro cliente. O navegador nunca
  fala direto com a Storage Account.
- `src/routes/clientes.js` e `src/routes/transacoes.js`: trocaram a
  geração de SAS por `assinarTokenMidia`, devolvendo uma URL da própria
  API (`/api/media/<token>`) em vez da URL do Blob.
- Front-end (`public/js/app.js`) não precisou de nenhuma mudança — só
  consome a URL que a API devolve, seja ela SAS ou a rota nova.

Testado após o fix: avatar carregando normalmente. Confirma o padrão que
vale seguir daqui pra frente: **qualquer novo uso do Blob Storage deve
passar pelo backend, nunca por link direto pro cliente**, já que a decisão
de manter a Storage Account sem acesso público é definitiva.

## Reestruturação em monorepo + novo frontend (decidido)
O projeto saiu de uma pasta única (API + `public/` estático) pra um
monorepo `backend/` + `frontend/`:
- `backend/`: o Express de sempre, só movido de lugar — nenhuma mudança
  de comportamento na parte de segurança (proxy de mídia, validação de
  avatar, auditoria continuam exatamente como documentado acima).
- `frontend/`: reescrito do zero em **Next.js + TypeScript + shadcn/ui**,
  no lugar do HTML/CSS/JS estático da v1. Visual atualizado pra um tema
  escuro com acento dourado/âmbar, inspirado no Pinguim do Batman (sem
  usar nenhum personagem ou arte protegida — só paleta e clima noir).
- Builda e publica como antes: `frontend` gera um export estático
  (`npm run build` → `frontend/out`) que é copiado pra dentro de
  `backend/public/` na hora de montar o pacote de deploy (manual ou via
  CI/CD) — o Express já serve estático de lá, não precisou mudar nada no
  `server.js` além de apontar pra essa pasta.

Junto com a reestruturação, foram implementadas várias melhorias que já
estavam no checklist (`docs/planejamento/melhorias-futuras.md`):
- Rate limit no login (10 tentativas falhas/15min por IP) e na
  transferência (30/15min por cliente) — `backend/src/rateLimit.js`.
- CORS deixou de estar totalmente aberto — restrito a
  `localhost:3000` e `https://tuxcoin-app.azurewebsites.net`.
- `/api/health` passou a checar de verdade a conexão com Postgres e Blob
  (antes só devolvia "ok" fixo).
- Extrato (`GET /api/transacoes`) ganhou paginação e filtros
  (`?pagina=`, `?limite=`, `?tipo=`, `?desde=`), mais um
  `GET /api/transacoes/resumo` que soma no banco.

## Em aberto
- Convenção de nome do arquivo do comprovante no container `comprovantes`
  já está implementada como `comprovante-<id da transacao>.pdf`.
- **Deploy real no Azure concluído em 19/09** (ver seção acima) — Postgres,
  Storage Account e App Service criados, VNet Integration configurada,
  Application Settings preenchidas, código publicado via Kudu Zip Deploy
  (com `engines.node` adicionado ao `package.json` pra corrigir falha de
  detecção do Oryx) e schema + seed rodados com sucesso em produção via
  console SSH do Kudu. App no ar e funcional (login, saldo, extrato,
  transferência testados).
- **Aviso de segurança — credenciais de teste/seed não são definitivas**:
  o `db/seed.js` cria os 5 clientes com senha fraca e igual para todos
  (`tuxcoin123`, sem MFA) só pra viabilizar o teste inicial em produção.
  Como essa instância vai ser usada futuramente num pentest, isso **não
  pode ficar assim** — antes do pentest, trocar por senhas fortes e
  distintas por pessoa e, se a stack permitir a tempo, habilitar MFA nos
  logins. Fica registrado aqui como lembrete pra não esquecer.
- **Prazo do sprint não é mais 17-19/09** — a data foi alterada
  (informado pela equipe em 19/09), então a criação da infra não está mais
  correndo contra esse prazo original.
- **NSG na sub-rede `private-endpoints` (concluído em 09/10/2026)**:
  criado o NSG `nsg-tuxcoin-private-endpoints` (rg-tuxcoin, Brazil South,
  tag `responsavel: sara`) e associado à sub-rede `private-endpoints`
  (10.0.1.0/24), com a política de rede do ponto de extremidade privado em
  "Grupos de segurança de rede" (sem ela, Private Endpoints ignoram o NSG).
  Regras de entrada:
  - 100 `allow-appservice-https`: origem 10.0.2.0/24 (`app-service-outbound`),
    destino 10.0.1.0/24, TCP 443, permitir.
  - 4000 `deny-all-inbound`: qualquer origem, destino e porta, negar.
  Motivo: a regra padrão `AllowVnetInBound` (65000) deixaria qualquer
  sub-rede da VNet, inclusive a do Postgres, alcançar o endpoint do Storage.
  A 4000 é avaliada antes da 65000, então só o App Service passa. O aviso do
  Portal sobre o `AzureLoadBalancer` foi ignorado de propósito: não há VM nem
  load balancer nessa sub-rede, e o tráfego do App Service vem da regra 100.
  Validação: `/api/health`, upload de avatar e comprovante em PDF
  funcionando com o NSG ativo (lado "permitido"). O lado "bloqueado" não foi
  provado ativamente: as ferramentas do Observador de Rede (Verificação de
  fluxo de IP e Regras de segurança eficazes) só aceitam VM, e não há VM no
  `rg-tuxcoin`. Fica para validar no pentest (ver
  `docs/seguranca/pontos-pentest-whitebox.md`, WB-20). O ganho prático atual é
  preventivo (menor privilégio de rede), não corrige falha explorável.
- **Melhoria de segurança planejada — Managed Identity no Storage**:
  decidido em 19/09 fazer **base primeiro, depois evoluir**: por
  enquanto o Storage Account mantém "Habilitar o acesso à chave de conta
  de armazenamento" **ligado**, porque `src/blob.js` ainda se autentica
  via `AZURE_STORAGE_CONNECTION_STRING` (chave). Desabilitar isso exige um
  refactor de verdade, não é só desmarcar uma caixa:
  1. Habilitar Managed Identity no App Service e atribuir a ele um papel
     RBAC próprio no Storage Account (à parte da matriz de acesso dos 5
     operadores — essa identidade é da aplicação, não de uma pessoa).
  2. Trocar a autenticação em `src/blob.js` de connection string para
     `DefaultAzureCredential` (`@azure/identity`).
  3. Trocar a geração de SAS token (comprovantes, avatares, logs) de
     `StorageSharedKeyCredential` para **User Delegation SAS**
     (`getUserDelegationKey()`), já que sem chave não dá pra assinar SAS
     do jeito atual.
  4. Ajustar os testes locais com Azurite, que não suporta bem Entra ID
     (precisaria de lógica condicional: chave local, Managed Identity em
     produção).
  Atualização: o passo 3 deixou de existir (o app não gera mais SAS desde
  que avatar e comprovante passaram a ser servidos pelo próprio backend), e
  os passos 2 e 4 estão no código: `src/blob.js` usa a identidade quando há
  `AZURE_STORAGE_ACCOUNT_URL` e a chave quando só há a connection string
  (Azurite). Falta o passo 1 e desligar a chave, no Azure:
  `docs/infra/managed-identity-storage.md`.
  Ainda vale a pena mais pra frente (é a mesma linha de raciocínio do
  Managed Identity já planejado pro Postgres), mas fica registrado aqui
  como próximo passo concreto, não como parte deste provisionamento
  inicial.
- **CI/CD via OIDC (parte do Azure pronta em 10/10/2026, falta fechar)**:
  decidido migrar para autenticação federada (OIDC) em vez de religar a
  Basic Auth do Kudu, para manter a regra de nenhuma senha como secret. O
  tenant da escola restringe as páginas administrativas do Entra ID para o
  usuário da Sara (erro 401), então não foi criado registro de aplicativo:
  foi usada uma identidade gerenciada atribuída ao usuário.
  Pronto: identidade `id-tuxcoin-github-deploy` (rg-tuxcoin), credencial
  federada `github-deploy-main` (repositório `Saravtb/TuxCoin`, branch
  `main`), papel Contribuidor do Site no `tuxcoin-app` e três secrets no
  GitHub (`AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`).
  Falta, com o Giovanni: aplicar o novo `deploy.yml`, testar na aba Actions,
  apagar o secret antigo `AZURE_WEBAPP_PUBLISH_PROFILE` (alguém gerou um
  perfil de publicação por volta de 07/10/2026) e confirmar que a Basic Auth
  do SCM e do FTP continua desligada. Passo a passo, workflow proposto e
  guia de erros em `docs/infra/handoff-cicd-oidc.md`. Deploy manual via Kudu segue
  válido até o teste passar.
- **Domínio real do App Service e CORS (descoberto em 09/10/2026)**: o
  domínio padrão do `tuxcoin-app` tem sufixo aleatório
  (`tuxcoin-app-fudmezhghuc9fsf4.brazilsouth-01.azurewebsites.net`). O
  `server.js` libera no CORS `https://tuxcoin-app.azurewebsites.net`, que não
  resolve. O app funciona porque o Express serve o frontend na mesma origem,
  mas a lista de origens precisa ser trocada pelo domínio real. Dono:
  Giovanni (`backend/server.js`).

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
