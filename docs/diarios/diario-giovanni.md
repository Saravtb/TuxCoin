# Diário de bordo: Giovanni

## Minha parte no projeto (de `docs/projeto/divisao-equipe.md` e `matriz-acesso.md`)

### Responsabilidade

- **Recurso:** App Service `tuxcoin-app`, com o papel Azure RBAC **Contribuidor do Site** (`Website Contributor`). Justificativa da matriz: deploy e configuração da página e da API. O recurso leva o rótulo `responsavel: giovanni`.
- **Como o App Service foi montado** (criado em 19/09): Node 24 LTS, Linux, Brazil South, plano Básico B1 (o Free/Shared não suporta VNet Integration, necessária para alcançar o Postgres e o Storage privados; cerca de US$ 14,60 por mês). Integração de rede virtual de saída na sub-rede `app-service-outbound` (10.0.2.0/24). Autenticação básica de deploy desabilitada de propósito.
- **Escopo técnico:** a API (`backend/`), o frontend em Next.js e o deploy. O código do App Service entra por pacote com `backend/` na raiz e o front exportado em `backend/public/`.
- **Decisões do grupo que passam por mim:**
  - O comprovante em PDF é responsabilidade do backend e é **síncrono**: gerado na hora da transferência, e o cliente já baixa em seguida.
  - **Todas as ações do cliente geram log de auditoria**, gravado no Postgres e no container `logs-auditoria`.
  - Qualquer uso novo do Blob Storage passa pelo backend (proxy `GET /api/media/:token`), nunca por link direto para o cliente.
  - Reestruturação em monorepo `backend/` + `frontend/`, com o front em Next.js, TypeScript e shadcn/ui, no tema escuro com acento dourado.


## 06/10/2026: Ambiente local, monorepo e telas principais

### Objetivo

Sair do app em HTML/JS simples e deixar o projeto com ambiente local reproduzível, frontend em Next.js e as telas que o cliente usa no dia a dia. No fim do dia, deixar o deploy no App Service automático.

### O que é cada peça (e por que ela existe no projeto)

- **`docker-compose.yml`**: sobe PostgreSQL e Azurite (emulador do Blob Storage) na máquina. Serve para desenvolver e testar sem tocar nos recursos reais do Azure.
- **`backend/`**: a API Express (rotas, comprovante em PDF, schema e seed do banco).
- **`frontend/`**: Next.js com React 19, Tailwind CSS 4 e shadcn/ui, em TypeScript. Em desenvolvimento roda na porta 3000 e faz proxy de `/api/*` para a API na 3001.
- **Export estático**: no build, o front vira arquivos estáticos que o próprio Express serve. Em produção continua sendo um app só no App Service, sem um segundo serviço para pagar e proteger.
- **`/api/health` (`backend/src/routes/health.js`)**: rota que diz se a API está viva. Checa o Postgres e o Blob de verdade, com timeout de 3 s e cache de 10 s.
- **Rate limit (`backend/src/rateLimit.js`)**: limite de tentativas por janela de tempo, para frear força bruta no login e abuso na transferência.

### Decisão de tecnologia do frontend

Fiquei responsável por escolher o framework e as bibliotecas do frontend. O que entrou e para quê:

| Escolha | Para que serve no projeto |
|---|---|
| **Next.js** (App Router) | Rotas por pasta, `next dev` com proxy para a API e `output: export`, que gera arquivos estáticos para o Express servir. |
| **React 19 + TypeScript** | Componentes reutilizáveis (sidebar, cartões, tabelas) e tipagem das respostas da API em `lib/api.ts`. |
| **Tailwind CSS 4** | Estilo direto nos componentes e responsividade (`sm:`, `grid-cols-*`), sem manter um CSS global grande. |
| **shadcn/ui + Radix UI** (`avatar`, `dialog`, `dropdown-menu`, `label`, `slot`) | Componentes acessíveis (foco, teclado, leitor de tela) copiados para o projeto, sem depender de uma biblioteca fechada. |
| **`class-variance-authority`, `clsx`, `tailwind-merge`** | Variantes de botão e mistura segura de classes do Tailwind. |
| **`lucide-react`** | Ícones da sidebar, dos cartões e do comprovante. |

### O que foi feito, passo a passo, com o motivo

1. **Ambiente local**: criei o `docker-compose.yml` com PostgreSQL e Azurite. Motivo: ter banco e Blob locais para desenvolver.
2. **Redesign do login e do dashboard**: tema preto e amarelo, login dividido 50/50 (lado escuro da marca, lado branco do formulário), sidebar preta e cards de estatística.
3. **Migração para monorepo `backend/` + `frontend/`** (53 arquivos): movi o Express para `backend/` e criei o `frontend/` com Next.js, Tailwind e shadcn/ui, nas bibliotecas descritas acima. Login e dashboard foram migrados do HTML/JS vanilla para componentes React. Atualizei o caminho do `schema.sql` no docker-compose e coloquei `.claude/` no `.gitignore`.
4. **Layout compartilhado**: o `ClientLayout` no layout raiz centraliza autenticação e sidebar para todas as rotas, sem duplicar a lógica em cada página. Saldo oculto por padrão, com botão de olho. Criei a página de Extrato com tabela, filtros de período e tipo e paginação.
5. **Aba Transferir**: fluxo em etapas (buscar destinatário por e-mail, escolher o valor, confirmar e tela de sucesso com o comprovante). Backend desta etapa:
   - **`GET /api/clientes/buscar?email=`**: pré-visualiza o destinatário antes de enviar. Exige autenticação, devolve só nome e e-mail (sem saldo nem dado sensível), responde 404 se não existe e 400 se o cliente tentar transferir para si mesmo. A consulta é parametrizada (`$1`).
   - **`GET /api/transacoes`** passou a devolver `email_destino`, por um `LEFT JOIN` com `clientes`, para alimentar os contatos recentes, que são clicáveis e preenchem o e-mail.
6. **Deploy em app único e endurecimento da API**, com estas mudanças no backend:
   - **Servidor estático no Express (`server.js`)**: serve o export do Next a partir de `public/` quando a pasta existe. O export gera `/dashboard.html` e também uma pasta `/dashboard`, e o `express.static` resolveria para a pasta. Por isso a rota tenta o `.html` antes e só depois cai no estático, com `404.html` para o que não existe. Rotas `/api/*` nunca caem nesse fallback.
   - **`trust proxy`**: com o App Service na frente, `req.ip` seria sempre o IP do proxy, o rate limit trataria todo mundo como um cliente só e a auditoria gravaria o IP errado.
   - **`/api/health`**: roda `SELECT 1` no Postgres e `exists()` no container de comprovantes do Blob (`blob.verificarConexao`), em paralelo, com timeout de 3 s. Responde 200 se os dois estão ok e 503 `degradado` se não. O motivo da falha fica só no log do servidor, a resposta pública não expõe detalhe de infraestrutura. Cache de 10 s para a rota pública não virar forma de sobrecarregar o banco.
   - **Rate limit (`rateLimit.js`)**: login com 10 tentativas por 15 min por IP, contando **só as que falham** (`skipSuccessfulRequests`), então quem acerta a senha não é penalizado. Transferência com 30 por 15 min por cliente autenticado. A chave do IP remove a porta de `ip:porta`, porque o App Service entrega assim e cada conexão nova viraria uma chave diferente.
   - **Extrato paginado**: `GET /api/transacoes` aceita `pagina`, `limite` (padrão 20, máximo 100), `tipo` e `desde`. O `tipo` passa por lista branca (`FILTROS_TIPO`), então o valor da query nunca entra direto no SQL, e `desde` inválido responde 400. A lista e a contagem rodam em paralelo.
   - **`GET /api/transacoes/resumo`**: quantidade, total enviado e total recebido, calculados no banco com `SUM ... FILTER`. Com o extrato paginado, o front não tem mais todas as transações para somar sozinho.
   - **Frontend**: página de Configurações com dados do cliente e troca de foto. Removi Relatórios e os links "esqueceu a senha" e "cadastre-se" do login, porque essas telas ainda não existiam.
7. **Deploy automático**: workflow do GitHub Actions que, a cada push na `main`, builda o front, monta o pacote (backend na raiz e front estático em `public/`) e publica no `tuxcoin-app`.
8. **Verificação de integridade no Azure**: no App Service `tuxcoin-app`, configurei o recurso **Verificação de integridade** (Health check) apontando para `/api/health` e o liguei. Motivo: o Azure passa a chamar essa rota sozinho e, se ela responder 503 (Postgres ou Blob fora), considera a instância não saudável, em vez de só olhar se o processo está de pé. É por isso que a rota checa as dependências de verdade.

### Problemas encontrados no caminho

- **Lockfiles fora de sincronia**: os `package-lock.json` não batiam com os `package.json`, e isso quebraria o `npm ci` do workflow. Atualizei os dois antes de ligar o deploy automático.

### Limitações (o que isso não prova)

- Nesta data o deploy ainda usava o perfil de publicação, um segredo de longa duração guardado no GitHub. Isso foi trocado em 13/10.
- O rate limit é por processo. Com mais de uma instância do App Service, cada uma contaria separado.
- O limite de login é por IP. Quem troca de IP ou várias pessoas atrás do mesmo IP (rede de escola, por exemplo) são tratadas diferente do que o desenho assume.
- O cache do health check faz uma queda aparecer até 10 s depois.
- Com a Verificação de integridade ligada, uma queda do Postgres ou do Blob deixa a instância "não saudável" e o Azure pode reiniciá-la. Como o App Service tem uma instância só, isso não troca tráfego para outra: serve para sinalizar e reiniciar, não para dar alta disponibilidade.

## 07/10/2026: Identidade visual

### Objetivo

Dar ao TuxCoin cara própria (logo, cor e tema escuro) e deixar o app usável no celular.

### O que é cada peça (e por que ela existe no projeto)

- **Logo e ícone**: a marca do TuxCoin na guia do navegador, na tela de login, na sidebar e no comprovante.
- **Dourado `#e3a943`**: cor principal, no lugar do amarelo antigo.
- **Comprovante em PDF (`backend/src/comprovante.js`)**: documento que o cliente baixa depois de uma transferência.

### O que foi feito, passo a passo, com o motivo

1. **Ícone da guia**: troquei pelo logo do TuxCoin. Motivo: o app ainda mostrava o ícone padrão do Next.
2. **Logo na tela de login e na sidebar.**
3. **Novo visual completo** (18 arquivos): login refeito com a ilustração do pinguim de cartola à esquerda e o formulário escuro à direita; dourado em todo o front; imagens de `public/` renomeadas num padrão único (`logo.png`, `logo-original.png`, `login-fundo.jpg`) e as antigas removidas. Removi a palavra "Pix" da página Transferir.
4. **App responsivo**: em tela pequena a sidebar vira menu deslizante com barra no topo, os cartões empilham e as tabelas rolam dentro do próprio cartão.
5. **Dashboard com tema escuro**: saudação com o nome do cliente, slogan, cartões de saldo e de transferências do dia com o mesmo tamanho, atalhos para Transferir e Extrato e tabela escura das últimas transações, com a ilustração da cidade como fundo. O cartão do dia passou a contar só transferências, e a lista mostra as 5 mais recentes.
6. **Novo layout do comprovante em PDF**: logo, selo de pagamento concluído, cartão com o valor e linhas com ícones dourados (data, remetente, destinatário e identificador). A logo vem de `backend/img/logo.jpeg`. Sem o arquivo, o cabeçalho cai para o nome em texto, então o PDF nunca deixa de ser gerado.

### Limitações (o que isso não prova)

- A responsividade foi feita para tela pequena em geral. Não registrei teste em aparelhos específicos.

## 08/10/2026: Ajustes de layout

### Objetivo

Deixar as páginas Transferir e Configurações no mesmo padrão visual das outras.

### O que foi feito, passo a passo, com o motivo

1. **Transferir**: cabeçalho com ícone no padrão das outras páginas; as três etapas lado a lado em tela larga, com a mesma largura e altura; etapa ainda não liberada aparece como caixa tracejada; painel de sucesso vira uma faixa na largura toda embaixo; atalhos de valor e botão Continuar ficam sempre visíveis, desabilitados depois do envio.
   - **Comprovante**: o botão "Baixar comprovante em PDF" passou a ficar no painel de sucesso, na faixa de largura total embaixo das etapas. Ele usa a URL temporária (`comprovante_url_temporaria`) que a API devolve na transferência para o PDF do comprovante. A geração do PDF e a opção de comprovante no backend (`backend/src/comprovante.js` e a rota `GET /api/transacoes/:id/comprovante`) fui eu que implementei e adicionei. A primeira versão veio no commit inicial do projeto (19/09, `a9bddbb`) e o layout novo é o de 07/10.
2. **Configurações**: cartão de perfil com faixa em degradê, foto sobreposta e a inicial do nome para quem não tem avatar; dados da conta em caixas com ícone, na largura toda.
3. **Início e sidebar**: ajustes finos no dashboard, no `ClientLayout`, na sidebar e nos cartões de estatística.

## 13/10/2026: Deploy com identidade federada (OIDC)

### Objetivo

Tirar o deploy da autenticação por perfil de publicação (um segredo de longa duração guardado no GitHub) e usar OIDC federado, no item de infraestrutura que a Sara documentou no diário dela (10/10).

### O que é cada peça (e por que ela existe no projeto)

- **OIDC federado**: o GitHub apresenta um token de curta duração e o Azure confere contra uma credencial da identidade `id-tuxcoin-github-deploy`. Não há senha para vazar.
- **Credencial federada**: no Azure, vale somente para o repositório `Saravtb/TuxCoin` na branch `main`.
- **Secrets que sobram** (`AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`): são só identificadores, não dão acesso sozinhos.

### O que foi feito, passo a passo, com o motivo

1. **Separei o workflow em dois jobs**, `build` e `deploy`. O `npm ci` roda no `build`, sem acesso a token. Só o `deploy` tem a permissão `id-token: write`. Motivo: se uma dependência maliciosa rodar no `npm ci`, ela não consegue pedir token do Azure.
2. **Passei o pacote entre os jobs como artefato** (`pacote.zip`).
3. **Troquei o login por `azure/login@v2` (OIDC)** e tirei o `publish-profile` do `azure/webapps-deploy@v3`.
4. **Adicionei `paths-ignore: docs/**`**: commit que muda só documentação não dispara build nem deploy.
5. **Abri o PR #53** (`feat/giovanni-cicd-oidc`) e ele foi mesclado na `main`.
6. **Testei o deploy na aba Actions** com o workflow novo, já na `main`.
7. **Apaguei o secret `AZURE_WEBAPP_PUBLISH_PROFILE`** do GitHub. Motivo: era uma senha do Kudu guardada como secret, que contradiz a decisão de manter a Basic Auth desligada, e o OIDC passou a fazer o login.
8. **Desliguei a Basic Auth do SCM** no `tuxcoin-app`, no Portal do Azure. Motivo: depois do OIDC nada mais precisa dela, e deixá-la ligada manteria uma segunda porta de deploy por senha.

Esses três últimos passos (6 a 8) fecharam o item do meu checklist em `docs/planejamento/melhorias-futuras.md` e o que a Sara havia deixado comigo no diário dela (10/10).

### Limitações (o que isso não prova)

- A segurança depende de a credencial federada ficar restrita ao repositório e à branch `main`. Quem consegue criar ou alterar um workflow na `main` consegue pedir o token, por isso a proteção de branch e a revisão de PR importam.

## 14/10/2026: Notificações e dados pessoais na interface

### Objetivo

Acompanhar na interface o que a API ganhou no dia (cadastro com CPF, nascimento, celular e endereço, e a central de notificações) e reorganizar a tela de Configurações, que passou a ter muitos cartões.

### O que é cada peça (e por que ela existe no projeto)

- **Central de notificações**: página onde o cliente vê os avisos da conta. Hoje recebe também os de transferência.
- **`GET /api/conta/dados`**: devolve os dados pessoais da conta, com o CPF mascarado.
- **Idempotência**: a mesma `Idempotency-Key` repetida não pode gerar duas transferências nem duas notificações.

### O que foi feito, passo a passo, com o motivo

1. **Notificações de transferência** (PR #75): cada transferência gera uma notificação para quem enviou e outra para quem recebeu.
   - Em `POST /api/transacoes/transferir`, depois que o saldo foi movido, chamo `notificacoes.enviar` para as duas pontas (`transferencia_enviada` e `transferencia_recebida`), com título e corpo em reais formatados em `pt-BR` ("Você enviou R$ 25,00 para ...").
   - `enviar()` nunca derruba a requisição: se a notificação falhar, a transferência já é válida e não pode virar erro para o cliente.
   - A repetição por idempotência (mesma `Idempotency-Key`) não duplica a notificação.
   - A página de notificações ganhou ícones para os dois tipos.
   - O teste de transferência (`transferencia.test.js`) passou a conferir no banco que cada ponta recebeu uma notificação, e só uma.
2. **Dados pessoais em "Dados da conta"** (PR #78): o cartão em Configurações exibe CPF mascarado, nascimento, celular e endereço, lidos de `GET /api/conta/dados`. Contas sem os dados mostram "Não informado".
3. **Configurações em grade de duas colunas** (`feat/configuracoes-grid`): e-mail, chaves Pix, senha e verificação em duas etapas ficam lado a lado com a mesma altura; dispositivos e encerrar conta ocupam a linha inteira. Removi o limite de largura dos formulários e o espaço em branco ao lado do botão de encerrar conta (7 componentes).

### Limitações (o que isso não prova)

- Os cartões que organizei na grade (chaves Pix, troca de e-mail, MFA, dispositivos e encerrar conta) vêm dos PRs #68 a #80, do mesmo dia. Neste item eu cuidei só do layout.

## 15/10/2026: Formulários de edição em duas colunas

### Objetivo

Aproveitar melhor a largura da tela de Configurações, onde os campos dos formulários ficavam empilhados em uma coluna só.

### O que foi feito, passo a passo, com o motivo

1. **Grade de duas colunas** (PR #88, `feat/configuracoes-inputs-grid`): dados pessoais, troca de e-mail e troca de senha usam `grid-cols-1 sm:grid-cols-2`, ou seja, duas colunas em tela larga e uma no celular.
2. **Troca de senha**: "senha atual" sozinha na primeira linha, e "nova senha" ao lado de "repita a nova senha". Os avisos "mínimo de caracteres" e "as senhas não conferem" aparecem embaixo do campo a que se referem.
3. Arquivos alterados: `configuracoes/page.tsx`, `DadosPessoaisForm.tsx`, `EmailCard.tsx`, `ProfileCard.tsx` e `SenhaCard.tsx`.
