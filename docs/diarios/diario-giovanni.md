# Diário de bordo: Giovanni

Registro cronológico do que eu fiz no projeto de 05/10/2026 até 15/10/2026. Foi montado a partir de **todos os meus commits e Pull Requests no GitHub** (autor `Giovanni Benedetti` / `GiovanniBBenedetti`): 19 commits de código e 5 merges de PR. Os hashes entre crases servem para achar cada mudança no histórico.

Em 05/10 não houve commit meu. A primeira entrega registrada é de 06/10.

## 06/10/2026: Ambiente local, monorepo e telas principais

### Objetivo

Sair do app em HTML/JS simples e deixar o projeto com ambiente local reproduzível, frontend em Next.js e as telas que o cliente usa no dia a dia. No fim do dia, deploy automático no App Service. Foi o dia com mais volume: 7 commits e mais de 9 mil linhas mexidas, a maior parte na migração para o monorepo.

### O que é cada peça (e por que ela existe no projeto)

- **`docker-compose.yml`**: sobe PostgreSQL e Azurite (emulador do Blob Storage) na máquina. Permite rodar e testar sem tocar nos recursos reais do Azure.
- **`backend/`**: a API Express (rotas, comprovante em PDF, schema e seed do banco).
- **`frontend/`**: Next.js 15 com Tailwind CSS e shadcn/ui. Em desenvolvimento roda na porta 3000 e faz proxy de `/api/*` para a API na 3001.
- **Export estático**: no build, o front vira arquivos estáticos que o próprio Express serve. Em produção continua sendo um app só no App Service, sem segundo serviço para pagar e proteger.

### O que foi feito, passo a passo, com o motivo

1. **Ambiente local** (`d718a5d`): `docker-compose.yml` com PostgreSQL e Azurite. Motivo: ter banco e Blob locais para desenvolver.
2. **Redesign do login e do dashboard** (`c119cc0`): tema preto e amarelo, login dividido 50/50 (lado escuro da marca, lado branco do formulário), sidebar preta e cards de estatística. Criada a pasta de imagens para a logo.
3. **Monorepo `backend/` + `frontend/`** (`9ca8a21`, 53 arquivos): Express movido para `backend/` e deixou de servir arquivos estáticos em dev. Criado o `frontend/` com Next.js 15, Tailwind e shadcn/ui. Login e dashboard migrados do HTML/JS vanilla para componentes React. Atualizei o caminho do `schema.sql` no docker-compose e coloquei `.claude/` no `.gitignore`.
4. **Layout compartilhado** (`77c2e9b`):
   - `ClientLayout` no layout raiz centraliza autenticação e sidebar para todas as rotas, sem duplicar a lógica em cada página.
   - Sidebar navega por rotas reais com `useRouter`.
   - Cards de estatística: saldo oculto por padrão, com botão de olho para mostrar.
   - Nova página de Extrato com tabela, filtros de período e tipo e paginação.
   - Criei a estrutura das páginas de transações, relatórios e configurações.
5. **Aba Transferir com fluxo completo** (`224ecf1`):
   - Etapas: buscar destinatário por e-mail, escolher o valor, confirmar e tela de sucesso com o comprovante.
   - Backend: nova rota `GET /clientes/buscar` para pré-visualizar o destinatário antes de enviar.
   - `GET /transacoes` passou a devolver `email_destino` (JOIN) para alimentar os contatos recentes, que agora são clicáveis e preenchem o e-mail e avançam o fluxo.
   - Extrato ganhou a coluna de comprovante em PDF. Sidebar: rótulos renomeados para "Extrato" e "Transferir".
6. **Deploy em app único e endurecimento da API** (`2242986`, 17 arquivos):
   - Front exportado como estático e servido pelo Express a partir de `public/`.
   - `/api/health` passou a checar Postgres e Blob de verdade e responde 503 se algum falhar.
   - Rate limit no login (10 falhas em 15 min por IP) e na transferência (30 em 15 min por cliente). `trust proxy` ligado para enxergar o IP real do cliente atrás do App Service.
   - `GET /api/transacoes` paginado (página, limite, tipo, desde) e nova rota `/api/transacoes/resumo`, com os totais calculados no banco.
   - Página de Configurações com dados do cliente e troca de foto. Removi Relatórios e os links "esqueceu a senha" e "cadastre-se" do login (ainda não existiam).
7. **Deploy automático** (`32425f7`): workflow do GitHub Actions que, a cada push na `main`, builda o front, monta o pacote (backend na raiz e front estático em `public/`) e publica no `tuxcoin-app`. Corrigi os lockfiles, que estavam fora de sincronia com os `package.json` e quebrariam o `npm ci`.

### Limitações

- Nesta data o deploy ainda usava o perfil de publicação (segredo guardado no GitHub). Isso foi trocado em 13/10 (ver abaixo).
- O rate limit é por processo. Com mais de uma instância do App Service, cada uma contaria separado.

## 07/10/2026: Identidade visual

### Objetivo

Dar ao TuxCoin cara própria (logo, cor, tema escuro) e deixar o app usável no celular.

### O que foi feito, passo a passo, com o motivo

1. **Ícone da guia** trocado pelo logo do TuxCoin (`d28dab2`). Motivo: o app ainda mostrava o ícone padrão do Next.
2. **Logo na tela de login e na sidebar** (`ee9ed53`).
3. **Novo visual completo** (`272a2ed`, 18 arquivos):
   - Login refeito: ilustração do pinguim de cartola à esquerda, formulário escuro à direita.
   - Dourado (`#e3a943`) no lugar do amarelo antigo, em todo o front.
   - Imagens de `public/` renomeadas num padrão único (`logo.png`, `logo-original.png`, `login-fundo.jpg`) e as antigas removidas.
   - **App responsivo**: em tela pequena a sidebar vira menu deslizante com barra no topo, os cartões empilham e as tabelas rolam dentro do próprio cartão.
   - Removi a palavra "Pix" da página Transferir.
4. **Dashboard com tema escuro** (`e18f8f1`): saudação com o nome do cliente, slogan, cartões de saldo e de transferências do dia com o mesmo tamanho, atalhos para Transferir e Extrato e tabela escura das últimas transações. A ilustração da cidade entrou como fundo (`dashboard-fundo.jpg`). O cartão do dia passou a contar **só transferências** e a lista mostra as **5 mais recentes**. Sidebar: item ativo com degradê dourado e ícone novo em Transferir.
5. **Novo layout do comprovante em PDF** (`3c55a08`): logo do Tux Coin, selo de pagamento concluído, cartão com o valor e linhas com ícones dourados (data, remetente, destinatário e identificador). A logo vem de `backend/img/logo.jpeg`; sem o arquivo, o cabeçalho cai para o nome em texto, então o PDF nunca deixa de ser gerado.

## 08/10/2026: Ajustes de layout

### O que foi feito

1. **Transferir e Configurações** (`29e8d8b`):
   - Transferir: cabeçalho com ícone no padrão das outras páginas; as três etapas lado a lado em tela larga, com a mesma largura e altura; etapa ainda não liberada aparece como caixa tracejada; painel de sucesso vira uma faixa na largura toda embaixo; atalhos de valor e botão Continuar sempre visíveis (desabilitados depois do envio).
   - Configurações: cartão de perfil com faixa em degradê, foto sobreposta e a inicial do nome para quem não tem avatar; dados da conta em caixas com ícone, na largura toda.
2. **Início e sidebar** (`d86bae9`): ajustes finos no dashboard, no `ClientLayout`, na sidebar e nos cartões de estatística.

## 13/10/2026: Deploy com identidade federada (OIDC)

### Objetivo

Tirar o deploy da autenticação por perfil de publicação (um segredo de longa duração guardado no GitHub) e usar OIDC federado: o GitHub apresenta um token de curta duração e o Azure confere contra uma credencial da identidade `id-tuxcoin-github-deploy`. Item da parte de infraestrutura que a Sara documentou no diário dela (10/10).

### O que é cada peça

- **OIDC federado**: o repositório prova quem é por um token temporário. Não há senha para vazar. Os três secrets que sobram (`AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`) são só identificadores.
- **Credencial federada**: no Azure, vale somente para o repositório `Saravtb/TuxCoin` na branch `main`.

### O que foi feito, passo a passo, com o motivo

1. **Reescrevi o `deploy.yml`** (`e78f9ca`, PR #53, branch `feat/giovanni-cicd-oidc`), com estas mudanças:
   - **Dois jobs separados**: `build` e `deploy`. O `npm ci` roda no `build`, sem acesso a token. Só o job `deploy` tem `id-token: write`. Motivo: se uma dependência maliciosa rodar no `npm ci`, ela não consegue pedir token do Azure.
   - O pacote passa de um job para o outro como artefato (`pacote.zip`).
   - `azure/login@v2` por OIDC e `azure/webapps-deploy@v3` sem `publish-profile`.
   - `paths-ignore: docs/**`: commit que muda só documentação não dispara build nem deploy.
2. **Merge do PR #53** na `main` (`f1e4125`).

### Limitações

- A segurança depende de a credencial federada ficar restrita ao repositório e à branch `main`. Quem criar um workflow na `main` consegue pedir o token, por isso a proteção de branch e a revisão de PR importam.

## 14/10/2026: Notificações e dados pessoais na interface

### Objetivo

Acompanhar na interface o que a API ganhou no dia (cadastro com CPF, nascimento, celular e endereço, e a central de notificações) e reorganizar a tela de Configurações, que passou a ter muitos cartões.

### O que foi feito, passo a passo, com o motivo

1. **Notificações de transferência** (`964f737`, PR #75, merge `98974e1`):
   - Cada transferência agora gera uma notificação para quem enviou e outra para quem recebeu, na central de notificações.
   - A repetição por idempotência (mesma `Idempotency-Key`) não duplica a notificação.
   - A página de notificações ganhou ícones para os dois tipos novos.
   - O teste de transferência (`transferencia.test.js`) passou a conferir as duas pontas.
   - Arquivos: `backend/src/routes/transacoes.js`, `backend/test/transferencia.test.js`, `frontend/src/app/notificacoes/page.tsx`.
2. **Dados pessoais em "Dados da conta"** (`069c856`, PR #78, merge `19d0297`): o cartão em Configurações exibe CPF (mascarado), nascimento, celular e endereço, lidos de `GET /api/conta/dados`. Contas sem os dados mostram "Não informado". Arquivos: `ProfileCard.tsx` e `lib/api.ts`.
3. **Configurações em grade de duas colunas** (`140d029`, branch `feat/configuracoes-grid`, merge `e99b4a4`): e-mail, chaves Pix, senha e verificação em duas etapas ficam lado a lado com a mesma altura; dispositivos e encerrar conta ocupam a linha inteira. Removi o limite de largura dos formulários e o espaço em branco ao lado do botão de encerrar conta. 7 componentes ajustados.

### Contexto

Os cartões que organizei nesta grade (Chaves Pix, troca de e-mail, MFA, dispositivos, encerrar conta) vêm dos PRs #68 a #80, mergeados no mesmo dia. Nesta grade eu cuidei só do layout.

## 15/10/2026: Formulários de edição em duas colunas

### O que foi feito

1. **Layout de 2 colunas nos formulários** (`f2be649`, PR #88, merge `2009662`, branch `feat/configuracoes-inputs-grid`):
   - Formulário de dados pessoais, troca de e-mail e troca de senha passam a usar grade de duas colunas em tela larga (`grid-cols-1 sm:grid-cols-2`) e uma coluna no celular.
   - Na troca de senha: "senha atual" sozinha na primeira linha e "nova senha" ao lado de "repita a nova senha". Os avisos "mínimo de caracteres" e "as senhas não conferem" aparecem embaixo do campo a que se referem.
   - 5 arquivos: `configuracoes/page.tsx`, `DadosPessoaisForm.tsx`, `EmailCard.tsx`, `ProfileCard.tsx` e `SenhaCard.tsx`.

## Resumo por dia

| Dia | Commits | Entrega principal |
|---|---|---|
| 06/10 | 7 | Docker local, monorepo Next.js, Extrato, Transferir, health check, rate limit, paginação, deploy automático |
| 07/10 | 5 | Logo e ícone, nova identidade em dourado, app responsivo, dashboard escuro, novo comprovante PDF |
| 08/10 | 2 | Layout de Transferir e Configurações, ajustes de início e sidebar |
| 13/10 | 1 (+ PR #53) | Deploy migrado para OIDC federado |
| 14/10 | 3 (+ PRs #75 e #78) | Notificações de envio e recebimento, dados pessoais em Configurações, grade de duas colunas |
| 15/10 | 1 (+ PR #88) | Formulários de edição em duas colunas |

## Pull Requests em que participei

| PR | Branch | Tema | Data |
|---|---|---|---|
| #53 | `feat/giovanni-cicd-oidc` | Deploy por OIDC federado | 13/10 |
| #75 | `feat/notificacoes-transferencias` | Notificações de transferência | 14/10 |
| #78 | `feat/notificacoes-e-dados-conta` | Dados pessoais no cartão da conta | 14/10 |
| (sem número) | `feat/configuracoes-grid` | Configurações em grade (merge local `e99b4a4`) | 14/10 |
| #88 | `feat/configuracoes-inputs-grid` | Formulários em duas colunas | 15/10 |
