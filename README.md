# TuxCoin — Sprint 1 (Projeto Integrador II)

Banco digital simulado. Adaptado do briefing original "NuvemPay" depois de
uma fase de desenho com a equipe: mudou o tema (banco, não pagamentos),
saiu o catálogo de produtos, e o Azure Blob Storage voltou ao escopo — não
para imagem de produto, mas para comprovante de transferência (PDF),
avatar do cliente e logs de auditoria.

## Escopo (v1)

- Banco digital simples: conta, saldo, depósito inicial, transferência
  entre os 5 clientes, extrato isolado por cliente.
- Comprovante de transferência em **PDF**, gerado de forma síncrona na
  hora da transferência, com a identidade visual do Tux Coin (pinguim Tux
  + moeda).
- Avatar de perfil **opcional**, enviado sob demanda pelo próprio cliente.
- **Toda ação do cliente gera log de auditoria** (login, transferência,
  troca de avatar), gravado em dois lugares: tabela `logs_auditoria` no
  PostgreSQL e arquivo de texto no container `logs-auditoria` do Blob
  Storage.
- Sem catálogo/venda de produtos nesta fase.

O racional completo de cada decisão está em `docs/projeto/divisao-equipe.md`.

## Stack

O projeto virou um monorepo: `backend/` (API) + `frontend/` (interface).

- **Backend**: Node.js / Express (`backend/`)
- **Frontend**: Next.js + TypeScript + shadcn/ui (`frontend/`) — substituiu
  o front estático (HTML/CSS/JS puro) da v1
- **Banco**: PostgreSQL (Azure Database for PostgreSQL — Flexible Server)
- **Arquivos**: Azure Blob Storage, três containers privados:
  - `comprovantes` — PDFs de transferência
  - `avatars` — fotos de perfil
  - `logs-auditoria` — espelho dos logs de auditoria
- **Auth de cliente**: login com email/senha (bcrypt) + JWT; cada rota
  filtra os dados pelo id do cliente do token; rate limit no login (10
  tentativas falhas / 15min por IP) e na transferência (30 / 15min por
  cliente) — ver `backend/src/rateLimit.js`
- **PDF**: gerado com `pdfkit`, sem nenhuma imagem externa (o Tux e a
  moeda são desenhados em vetor)
- **Upload de avatar**: `multer` (memória) + validação por magic bytes
  (`file-type`) + reencode com `sharp` (remove EXIF, neutraliza arquivos
  "polyglot", descarta SVG) — ver seção de segurança abaixo

## Rodando localmente

O jeito mais rápido é subir Postgres + emulador Azurite com Docker Compose
e rodar backend e frontend cada um no seu terminal:

```bash
docker compose up -d        # Postgres (porta 5433) + Azurite (porta 10000)

cd backend
npm install
cp ../.env.example .env
# edite o .env — pra usar o docker-compose acima:
#   DATABASE_URL=postgresql://postgres:tuxcoin@localhost:5433/tuxcoin
#   AZURE_STORAGE_CONNECTION_STRING=<connection string padrao do Azurite,
#     ver https://learn.microsoft.com/azure/storage/common/storage-use-azurite>
npm run seed      # cria as tabelas e popula os 5 clientes
npm start         # API em http://localhost:3001 (ou a PORT do .env)
```

Em outro terminal, o frontend:

```bash
cd frontend
npm install
npm run dev       # http://localhost:3000, consome a API em /api via proxy
```

Login de teste (todos com senha `tuxcoin123`):
`sara@tuxcoin.test`, `giovanni@tuxcoin.test`, `yasmin@tuxcoin.test`,
`luiz@tuxcoin.test`, `laura@tuxcoin.test`.

## Implantação real no Azure (como foi feito de verdade)

O passo a passo abaixo com `az` CLI **não é o que foi usado** — o tenant
da escola tem o Azure Cloud Shell desabilitado e nenhuma máquina do time
tinha CLI instalada, então a infra inteira foi provisionada manualmente
pelo **Portal do Azure**, e a arquitetura ficou mais segura do que esse
script simplificado sugeria (o script tinha, por exemplo, um firewall
`0.0.0.0-255.255.255.255` no Postgres — identificado como inseguro e
descartado). O passo a passo completo, decisão por decisão, com o motivo
de cada escolha, está em **`docs/projeto/divisao-equipe.md`** (seção "Deploy real
no Azure"). Os diagramas estão em **`docs/referencia/arquitetura.md`**. Resumo da arquitetura final:

- **Rede**: uma única VNet (`rg-tuxcoin-vnet`) com três sub-redes —
  Postgres, Private Endpoints (Storage) e saída do App Service. Postgres e
  Storage **não têm acesso público** nenhum; só o App Service alcança os
  dois, por estar integrado na mesma VNet.
- **PostgreSQL Flexible Server** (`tuxcoin-db`): acesso privado (VNet),
  sem firewall público aberto.
- **Storage Account** (`tuxcoinstorage`): acesso público **desabilitado**,
  só Private Endpoint. Por isso o avatar/comprovante **não** são servidos
  por link direto do Blob (SAS) — o próprio backend faz o proxy do
  arquivo (ver `backend/src/routes/media.js`), porque o navegador do cliente não
  alcançaria a Storage Account de outro jeito.
- **App Service** (`tuxcoin-app`): Node 24 LTS, Linux, plano Básico B1
  (obrigatório porque o Free/Shared não suporta VNet Integration).
  Autenticação básica de deploy **desabilitada** — deploy é feito via
  Kudu (SCM) autenticado pela sessão Microsoft Entra ID de quem estiver
  logado no Portal, não por usuário/senha.

### Deploy de uma alteração de código (sem Azure CLI)

Desde a reestruturação em `backend/` + `frontend/`, o pacote que sobe pro
Kudu precisa ter o **conteúdo de `backend/` na raiz do zip**, mais o
**export estático do Next** (`frontend/out`, gerado por `npm run build`)
dentro de uma pasta `public/`:

1. Builda o front e monta o pacote (a partir da raiz do projeto):
   ```bash
   cd frontend && npm install && npm run build && cd ..
   mkdir pacote
   cp -r backend/. pacote/
   cp -r frontend/out pacote/public
   cd pacote && zip -r ../tuxcoin.zip . -x ".env" -x "node_modules/*" -x "*.DS_Store"
   cd ..
   ```
2. No Portal, entra no recurso `tuxcoin-app` → **"Ferramentas de
   Desenvolvimento"** → **"Advanced Tools"** → **"Go"**. Isso abre o Kudu
   já autenticado pela sua própria conta (contanto que você tenha o papel
   `Contribuidor do Site` atribuído nesse recurso — ver
   `docs/projeto/matriz-acesso.md`).
3. No Kudu, menu **"Deployments"** (em "Environment") → **"New
   Deployment"** → arrasta o zip na área de upload.
4. Confere os **Deployment Logs** — se o build do Oryx falhar reclamando
   que não detectou a versão do Node, o `engines.node` no `package.json`
   já resolve isso (foi um problema real encontrado no primeiro deploy).

### Deploy automático (GitHub Actions) — ⚠️ pendente de decisão

Existe um workflow (`.github/workflows/deploy.yml`) que monta esse mesmo
pacote e publica via `azure/webapps-deploy@v3`, usando um secret
`AZURE_WEBAPP_PUBLISH_PROFILE`. **Ele ainda não funciona como está**: o
Publish Profile usa a **autenticação básica do Kudu/SCM**, e essa
autenticação foi **desabilitada de propósito** no `tuxcoin-app` (ver seção
de deploy manual acima e `docs/projeto/divisao-equipe.md`) — justamente pra forçar
todo deploy a passar pela sessão Microsoft Entra ID de quem está logado no
Portal, sem senha nenhuma guardada como secret. Antes de ativar esse
workflow, o time precisa decidir entre:

- Reabilitar a autenticação básica de deploy só pra isso (volta a existir
  uma credencial de senha, guardada como secret no GitHub — contraria a
  decisão original); ou
- Trocar pra **autenticação federada (OIDC)** do GitHub Actions com Entra
  ID (`azure/login` com `client-id`/`tenant-id`/`subscription-id` e
  federated credential, sem secret de senha) — mais trabalho de
  configuração, mas mantém a mesma postura de segurança.

Até essa decisão, o deploy continua sendo o manual via Kudu descrito
acima.

### Alterar variáveis de ambiente (Application Settings)

Portal → `tuxcoin-app` → **"Configurações"** → **"Variáveis de
ambiente"** (também chamado de "Configuração do aplicativo"). As chaves
usadas: `DATABASE_URL`, `AZURE_STORAGE_CONNECTION_STRING`, `JWT_SECRET`
(ver `.env.example` pro formato de cada uma). **Nunca cole esses valores
no chat/ferramenta de IA** — copie da sua área de transferência local
direto pro campo do Portal.

### Rodar um comando único em produção (ex: `npm run seed`)

Sem Azure CLI, use o **console SSH do próprio Kudu**: Portal →
`tuxcoin-app` → Advanced Tools → Go → no Kudu, tem um terminal SSH
embutido (ícone de terminal / "SSH"). Ele abre num container um pouco
diferente do que roda o app de verdade, então antes de rodar comandos que
dependem de dependências do projeto (como `npm run seed`), rode primeiro:
```bash
cd /home/site/wwwroot
npm install --omit=dev
npm run seed
```
Em produção o seed se recusa a rodar (as contas dele têm senha fraca e pública).
Só rode de propósito, com `SEED_PERMITIR_PRODUCAO=sim npm run seed`, e depois
troque ou remova essas contas.

### Comandos de manutenção em produção

O console usado hoje é o **SSH da aplicação** (Portal → `tuxcoin-app` → SSH),
sempre a partir de `/home/site/wwwroot`. Se `/node_modules` estiver vazio,
reinicie o app antes. Os scripts de banco usam o usuário administrador.

| Comando | Para que serve |
|---|---|
| `node db/migrar.js` | Aplica as migrações novas. Rodar depois de todo deploy que adiciona uma. |
| `npm run risco:relatorio -- 7` | Resumo do motor de risco dos últimos 7 dias. |
| `npm run risco:purgar` | Apaga eventos de risco com mais de 90 dias. |
| `npm run conta:remover -- <email>` | Simula o encerramento de uma conta de teste do cadastro. Com `--confirmar`, aplica (apaga os dados e anonimiza o cliente). Ver `docs/planejamento/cadastro.md`. |

## Segurança do upload de avatar

Como o avatar é a única entrada de arquivo binário vinda direto do
cliente, `backend/src/avatar.js` aplica, nessa ordem: limite de 3MB, detecção do
tipo real do arquivo pelos magic bytes (ignora extensão/Content-Type do
cliente), lista branca de jpg/png/webp (nunca SVG), reencode via `sharp`
(remove EXIF e neutraliza payloads escondidos), nome de arquivo gerado no
servidor (nunca o nome enviado pelo cliente), e rate limit de 10 uploads
por 15 minutos por cliente. Os erros de upload (arquivo grande, tipo
inválido) voltam como JSON limpo — nunca stack trace do servidor.

## Quem mexe em quê

Cada um tem acesso Azure só no próprio recurso (ver matriz abaixo), e
também dá pra pensar o código da mesma forma — cada parte mexe
principalmente numa área do projeto, mesmo sem restrição técnica de
arquivo (isso não é enforced por Git, é só organização do time):

| Pessoa | Área no código | Área no Azure |
|---|---|---|
| Sara | Infra geral, `docs/`, `docker-compose.yml`, decisões de arquitetura | Grupo de recursos `rg-tuxcoin` inteiro |
| Giovanni | `backend/server.js`, `backend/src/routes/*.js` (rotas da API), `backend/src/rateLimit.js`, deploy, `.github/workflows/deploy.yml` | App Service `tuxcoin-app` |
| Yasmin | `backend/db/schema.sql`, `backend/db/seed.js`, `backend/src/db.js`, queries SQL | PostgreSQL `tuxcoin-db` |
| Luiz | `backend/src/blob.js`, `backend/src/avatar.js`, `backend/src/comprovante.js`, `backend/src/routes/media.js` | Storage — containers `comprovantes` e `avatars` |
| Laura | `backend/src/auditoria.js`, tudo que grava/lê o container `logs-auditoria` | Storage — container `logs-auditoria` (só leitura) |
| — | `frontend/` (Next.js, interface) — ainda sem dono fixo na divisão acima | — (não tem recurso Azure próprio) |

Antes de mexer numa área que não é a sua (ex: Yasmin mudando uma rota da
API), é só um cuidado a mais de avisar quem é dono daquele pedaço — não
tem nada bloqueando tecnicamente, o RBAC do Azure é só sobre a
**infraestrutura**, não sobre o código no GitHub.

**Ideias de melhoria por pessoa**: ver `docs/planejamento/melhorias-futuras.md` — um
checklist de próximos passos organizado pela mesma divisão acima, pra
quem quiser contribuir além da sprint atual.

**Diário de bordo**: cada um mantém `docs/diarios/diario-<nome>.md` com um
registro cronológico do que foi fazendo (decisões, problemas encontrados,
como resolveu) — é o item de "ambiente documentado" do critério de
aceite, e também é o jeito combinado de manter o resto do time
atualizado sem precisar de reunião pra tudo. Atualiza o seu sempre que
mexer em algo, mesmo que pequeno.

## Acesso dos 5 operadores (Microsoft Entra ID + Azure RBAC)

Ver `docs/projeto/matriz-acesso.md` para a matriz completa. Resumo: cada um dos 5
integrantes tem acesso a um recurso diferente (grupo de recursos, App
Service, PostgreSQL, e dois escopos distintos dentro do mesmo Blob
Storage — um container com leitura/escrita, outro só leitura), para que o
RBAC demonstrado no aceite seja de least privilege de verdade, não um
Owner genérico para todos.

## Critérios de aceite (adaptados do enunciado original)

- [x] Transferência gera comprovante em PDF (produto do Blob Storage
      substituindo a imagem de produto do enunciado original) — testado
      em produção em 19/09
- [x] Transação persistida no PostgreSQL
- [x] Histórico (extrato) isolado por cliente
- [ ] Todas as ações do cliente aparecem nos logs de auditoria (Postgres e
      Blob) — Postgres confirmado; falta conferir o espelho no Blob
- [x] Acessos dos 5 operadores demonstrados via IAM do Azure, com escopos
      diferentes por pessoa — atribuído em 19/09, falta cada um tirar o
      print do próprio recurso
- [ ] Ambiente documentado (este README + diário de bordo de cada um no
      GitHub) — README pronto; diários individuais pendentes (cada um cria
      o seu)
