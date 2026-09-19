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

O racional completo de cada decisão está em `docs/divisao-equipe.md`.

## Stack

- **API + página**: Node.js / Express
- **Banco**: PostgreSQL (Azure Database for PostgreSQL — Flexible Server)
- **Arquivos**: Azure Blob Storage, três containers privados:
  - `comprovantes` — PDFs de transferência
  - `avatars` — fotos de perfil
  - `logs-auditoria` — espelho dos logs de auditoria
- **Auth de cliente**: login com email/senha (bcrypt) + JWT; cada rota
  filtra os dados pelo id do cliente do token
- **PDF**: gerado com `pdfkit`, sem nenhuma imagem externa (o Tux e a
  moeda são desenhados em vetor)
- **Upload de avatar**: `multer` (memória) + validação por magic bytes
  (`file-type`) + reencode com `sharp` (remove EXIF, neutraliza arquivos
  "polyglot", descarta SVG) — ver seção de segurança abaixo

## Rodando localmente

Precisa de um PostgreSQL e de uma conta de Blob Storage (ou do emulador
Azurite) acessíveis.

```bash
cd tuxcoin
npm install
cp .env.example .env
# edite o .env com DATABASE_URL e AZURE_STORAGE_CONNECTION_STRING
npm run seed      # cria as tabelas e popula os 5 clientes
npm start         # sobe em http://localhost:3000
```

Para testar sem uma conta Azure real, rode o emulador **Azurite** em
paralelo (`npx azurite --silent --location /tmp/azurite-data`) e use a
connection string padrão de desenvolvimento documentada em
https://learn.microsoft.com/azure/storage/common/storage-use-azurite.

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
de cada escolha, está em **`docs/divisao-equipe.md`** (seção "Deploy real
no Azure"). Resumo da arquitetura final:

- **Rede**: uma única VNet (`rg-tuxcoin-vnet`) com três sub-redes —
  Postgres, Private Endpoints (Storage) e saída do App Service. Postgres e
  Storage **não têm acesso público** nenhum; só o App Service alcança os
  dois, por estar integrado na mesma VNet.
- **PostgreSQL Flexible Server** (`tuxcoin-db`): acesso privado (VNet),
  sem firewall público aberto.
- **Storage Account** (`tuxcoinstorage`): acesso público **desabilitado**,
  só Private Endpoint. Por isso o avatar/comprovante **não** são servidos
  por link direto do Blob (SAS) — o próprio backend faz o proxy do
  arquivo (ver `src/routes/media.js`), porque o navegador do cliente não
  alcançaria a Storage Account de outro jeito.
- **App Service** (`tuxcoin-app`): Node 24 LTS, Linux, plano Básico B1
  (obrigatório porque o Free/Shared não suporta VNet Integration).
  Autenticação básica de deploy **desabilitada** — deploy é feito via
  Kudu (SCM) autenticado pela sessão Microsoft Entra ID de quem estiver
  logado no Portal, não por usuário/senha.

### Deploy de uma alteração de código (sem Azure CLI)

1. Gera o zip a partir da raiz do projeto (fora da pasta, senão o zip fica
   com uma pasta dentro em vez do conteúdo na raiz):
   ```bash
   zip -r ../tuxcoin.zip . -x ".env" -x "node_modules/*" -x "*.DS_Store"
   ```
2. No Portal, entra no recurso `tuxcoin-app` → **"Ferramentas de
   Desenvolvimento"** → **"Advanced Tools"** → **"Go"**. Isso abre o Kudu
   já autenticado pela sua própria conta (contanto que você tenha o papel
   `Contribuidor do Site` atribuído nesse recurso — ver
   `docs/matriz-acesso.md`).
3. No Kudu, menu **"Deployments"** (em "Environment") → **"New
   Deployment"** → arrasta o zip na área de upload.
4. Confere os **Deployment Logs** — se o build do Oryx falhar reclamando
   que não detectou a versão do Node, o `engines.node` no `package.json`
   já resolve isso (foi um problema real encontrado no primeiro deploy).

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

## Segurança do upload de avatar

Como o avatar é a única entrada de arquivo binário vinda direto do
cliente, `src/avatar.js` aplica, nessa ordem: limite de 3MB, detecção do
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
| Sara | Infra geral, `docs/`, decisões de arquitetura | Grupo de recursos `rg-tuxcoin` inteiro |
| Giovanni | `server.js`, `src/routes/*.js` (rotas da API), deploy | App Service `tuxcoin-app` |
| Yasmin | `db/schema.sql`, `db/seed.js`, `src/db.js`, queries SQL | PostgreSQL `tuxcoin-db` |
| Luiz | `src/blob.js`, `src/avatar.js`, `src/comprovante.js`, `src/routes/media.js` | Storage — containers `comprovantes` e `avatars` |
| Laura | `src/auditoria.js`, tudo que grava/lê o container `logs-auditoria` | Storage — container `logs-auditoria` (só leitura) |

Antes de mexer numa área que não é a sua (ex: Yasmin mudando uma rota da
API), é só um cuidado a mais de avisar quem é dono daquele pedaço — não
tem nada bloqueando tecnicamente, o RBAC do Azure é só sobre a
**infraestrutura**, não sobre o código no GitHub.

**Ideias de melhoria por pessoa**: ver `docs/melhorias-futuras.md` — um
checklist de próximos passos organizado pela mesma divisão acima, pra
quem quiser contribuir além da sprint atual.

**Diário de bordo**: cada um mantém `docs/diario-<nome>.md` com um
registro cronológico do que foi fazendo (decisões, problemas encontrados,
como resolveu) — é o item de "ambiente documentado" do critério de
aceite, e também é o jeito combinado de manter o resto do time
atualizado sem precisar de reunião pra tudo. Atualiza o seu sempre que
mexer em algo, mesmo que pequeno.

## Acesso dos 5 operadores (Microsoft Entra ID + Azure RBAC)

Ver `docs/matriz-acesso.md` para a matriz completa. Resumo: cada um dos 5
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
