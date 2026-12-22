<sub>[Documentação](../README.md) / Referência</sub>

# TuxCoin: referência da aplicação

> Este documento descreve a aplicação como ela está no código da branch `main`: o que existe, como cada fluxo funciona, todos os endpoints, os dados, as regras de segurança, a configuração e a operação. Ele foi escrito a partir da leitura do código. Onde o código e outro documento divergirem, vale o código.

Outros documentos tratam de assuntos específicos e são citados ao longo do texto:

| Assunto | Documento |
| --- | --- |
| Diagramas da arquitetura (rede, segredos, deploy, logs) | `docs/referencia/arquitetura.md` |
| Cadastro | `docs/planejamento/cadastro.md` |
| Motor de risco | `docs/planejamento/motor-risco.md` |
| Sessões e dispositivos | `docs/planejamento/sessoes-dispositivos.md` |
| Livro-razão e cutover do saldo | `docs/planejamento/cutover-saldo.md` |
| Pontos de segurança (WB-xx) | `docs/seguranca/pontos-pentest-whitebox.md` |
| Deploy e janela de deploy | `docs/infra/janela-de-deploy.md` |
| Roadmap | `docs/planejamento/roadmap-funcionalidades.md` |

## 1. Visão geral

O TuxCoin é um banco digital **simulado**, feito como projeto de estudo. Não há dinheiro real. O cliente cria uma conta, entra, vê o saldo e o extrato, transfere dinheiro para outro cliente pelo e-mail, baixa o comprovante em PDF, gerencia os dispositivos conectados, troca a senha e lê as notificações de segurança.

O que a aplicação faz hoje:

- Cadastro com verificação de e-mail por código (modo demonstração, ver seção 4.1).
- Login com e-mail e senha, sessão em cookies HttpOnly, renovação rotativa e limite de 3 dispositivos.
- Saldo, extrato paginado com filtros e resumo do período.
- Transferência entre clientes com idempotência, limites e livro-razão de partidas dobradas.
- Comprovante de transferência em PDF.
- Avatar com validação rigorosa do arquivo.
- Central de notificações com selo de não lidas.
- Motor de risco: calcula e registra sempre; em produção impõe a decisão nas transferências (`RISCO_MODO_ACAO=imposicao`) e observa no login (seção 4.12).
- Segundo fator por TOTP com códigos de recuperação, step-up em ações sensíveis e MFA obrigatório para contas novas (4.14, 4.15, 4.17).
- Recuperação de senha, troca de e-mail e encerramento da conta (4.18, 4.19, 4.20).
- Dados pessoais no cadastro (CPF cifrado, nascimento, celular, endereço), com edição depois (4.21) e chaves Pix próprias (4.22).
- Auditoria de ações em duas cópias (banco e Blob Storage).

O que ainda não existe: QR de Pix, aplicação e cofrinho (o livro-razão já tem os tipos, as rotas não), passkey e verificação do celular por SMS.

## 2. Arquitetura

Os diagramas (visão geral, rede, segredos e identidades, deploy, logs) estão em `docs/referencia/arquitetura.md`. Resumo em texto:

```
Navegador
   |  HTTPS (mesma origem: front e API no mesmo host)
   v
App Service tuxcoin-app (Linux, Node 24)
   |-- Express: /api/*  (API)
   |-- arquivos estaticos do Next (backend/public): telas
   |
   |-- Postgres (tuxcoin-db, acesso privado pela VNet)
   |-- Blob Storage (tuxcoinstorage, so Private Endpoint)
   |    containers: avatars, comprovantes, logs-auditoria
   |-- Key Vault (kv-tuxcoin-sv01): o app le segredos por referencia
   |    nas App Settings, com identidade gerenciada (docs/infra/key-vault.md)
   '-- Azure Communication Services (e-mail), quando EMAIL_PROVIDER=acs
```

Pontos que decidem o desenho:

- **Front e API na mesma origem.** O Next é compilado como export estático (`frontend/out`), copiado para `backend/public` na hora de montar o pacote, e servido pelo próprio Express. Por isso não há CORS em produção e os cookies funcionam com `SameSite=Strict`.
- **O navegador nunca fala com o Blob Storage.** A Storage Account não tem acesso público. Avatar e comprovante passam pelo backend, em `/api/media/:token`.
- **O Postgres só é alcançado pelo App Service**, pela integração com a VNet.
- **Segredos no Key Vault.** `JWT_SECRET`, `AZURE_STORAGE_CONNECTION_STRING`, `DATABASE_URL` (usuário `tuxcoin_app`, sem DDL), `MFA_CHAVE_V1`, `DADOS_CPF_CHAVE_V1` e `ACS_EMAIL_CONNECTION_STRING` são referências `@Microsoft.KeyVault(...)`; o código só lê `process.env`. A conexão do administrador fica no cofre mas o app não a lê.
- **Dois usuários de banco.** O app roda como `tuxcoin_app` (só `SELECT`/`INSERT`/`UPDATE` nas tabelas de que precisa, sem DDL). Migrações e scripts rodam como administrador (seção 6.4).
- **Segundo fator em camadas.** Login em duas etapas (4.14) e step-up em ações sensíveis (4.15), com a chave de cifra do TOTP separada do `JWT_SECRET`.
- **Em desenvolvimento** o Next roda na porta 3000 e faz proxy de `/api` para o Express na 3001 (`frontend/next.config.ts`).

Stack:

| Camada | Tecnologia |
| --- | --- |
| API | Node.js 24, Express 4, `pg`, `bcryptjs`, `jsonwebtoken`, `express-rate-limit`, `helmet`, `cors` |
| Arquivos | `multer` (memória), `file-type`, `sharp`, `pdfkit`, `@azure/storage-blob` |
| Front | Next.js 16 (export estático), React 19, TypeScript, Tailwind 4, `lucide-react`, `qrcode-generator` (QR do TOTP, desenhado no navegador) |
| Banco | PostgreSQL (Azure Database for PostgreSQL; local e testes em 16) |
| Entrega | GitHub Actions, deploy no App Service a cada push na `main` |

## 3. Mapa do repositório

```
backend/
  server.js              monta o Express, CORS, checagem de Origin, rotas e arquivos estaticos
  src/
    routes/              auth, mfa, cadastro, clientes, transacoes, notificacoes, cep, media, health
    auth.js              JWT de acesso, token CSRF, token de midia, middleware exigirAutenticacao
    sessao.js            sessoes, dispositivos, refresh rotativo, cookies
    reautenticacao.js    conferencia da senha em acoes sensiveis (middleware)
    sanitizar.js         tira dados sensiveis dos detalhes da auditoria
    senha.js             politica de senha; senhasComuns.js e a lista de senhas comuns
    email.js             normalizacao e validacao de e-mail
    rateLimit.js         limites de requisicao
    ambiente.js          desenvolvimento x producao, modo demonstracao do cadastro
    auditoria.js         grava a auditoria no banco e no Blob; valida e limita o que entra; consulta com filtros
    blob.js              acesso ao Blob Storage
    avatar.js            validacao e reencode de avatar (imagem 512 px e miniatura 96 px)
    cep.js               consulta de endereco por CEP (ViaCEP, com BrasilAPI de reserva)
    iscas.js             iscas (honeypots) do Iceberg Lounge: caminhos falsos que viram alarme na auditoria
    comprovante.js       PDF do comprovante
    db.js                pool do Postgres
    ledger/              livro-razao: moverSaldo, estorno, reconciliar
    risco/               motor de risco (sinais, pontuacao, contexto, geografia)
    mfa/                 TOTP (totp.js), cifra do segredo (cifra.js), servico do segundo fator
                         (servico.js) e token de step-up (stepup.js)
    contratos/           interfaces entre blocos: risco, stepup, emailProvider, geo, notificacoes
  db/
    schema.sql           tabelas clientes, transacoes, logs_auditoria
    migrations/          001 a 017 (007 TOTP, 008 step-up, 009 troca de dispositivo, 010 MFA obrigatório, 017 troca do aplicativo autenticador)
    migrar.js, seed.js, papeis.js, relatorioRisco.js, purgarRisco.js, purgarTokens.js, removerConta.js,
    consultarAuditoria.js
  test/                  testes automatizados (node --test)
frontend/
  src/app/               paginas: login, cadastro, dashboard, extrato, transferir, notificacoes, configuracoes
  src/components/        layout, menu, cartoes (Senha, Dispositivos, Mfa) e formularios
                         (Configuracoes e os formularios de edicao em duas colunas); TelaCarregando;
                         StepUpHost.tsx e a janela que pede o codigo no step-up
  src/lib/api.ts         cliente HTTP da API
docs/                    documentacao
infra/                   a infra do Azure em Bicep (docs/infra/iac-bicep.md); nao e aplicada pelo deploy
.github/workflows/       deploy.yml (app) e infra-validacao.yml (compila e passa o linter no Bicep)
docker-compose.yml       Postgres 16 e Azurite para desenvolvimento local
```

## 4. Fluxos

Cada fluxo abaixo diz o que o cliente vê, o que o servidor faz, o que fica gravado e o que pode dar errado.

### 4.1 Cadastro

Tela `/cadastro`, três chamadas, nenhuma exige sessão.

1. **Pedir o código** (`POST /api/cadastro`). A pessoa informa o e-mail e aceita os termos. O e-mail é normalizado (minúsculo, sem espaços nas pontas). O servidor grava uma linha em `cadastros_pendentes` com o HMAC de um código de 6 dígitos e responde `202` com a mesma mensagem, exista a conta ou não.
2. **Reenviar** (`POST /api/cadastro/reenviar`), se o código não chegou. Há 30 segundos de intervalo e no máximo 3 envios por hora por e-mail. Um reenvio barrado não troca o código que ainda vale.
3. **Concluir** (`POST /api/cadastro/concluir`). A pessoa informa o código, o nome e a senha. Só aqui nasce o cliente, junto com a conta corrente com saldo zero, e a linha pendente é apagada, tudo na mesma transação. A conta não entra logada: a tela leva ao login.

Regras do código: 6 dígitos, vale 10 minutos, 5 tentativas, uso único, guardado só como HMAC (chave derivada do `JWT_SECRET`).

**Modo demonstração.** Com `EMAIL_PROVIDER=acs` (e as variáveis do ACS) o código vai por e-mail de verdade, sem modo demonstração, e o envio sai depois da resposta (WB-30). Sem isso, não há provedor real. Em desenvolvimento, e em produção com `CADASTRO_DEMO=1`, a resposta do passo 1 traz o código (`demo: true`, `codigoDemo`) e a tela o mostra num aviso. Em produção com `EMAIL_PROVIDER=simulado`, o código vai para o provedor simulado, que guarda em memória e não escreve o código no log. Em produção sem nenhuma das duas variáveis o cadastro responde `503`. Para e-mail já cadastrado, o modo demonstração devolve um código falso, que falha na conclusão com a mesma mensagem de um código errado.

**Anti-enumeração.** E-mail novo e e-mail existente recebem resposta de mesmo formato e mesma mensagem, e o passo 1 responde sempre depois de pelo menos 150 ms, com as mesmas consultas nos dois ramos (WB-30). Se o envio de e-mail real um dia passar de 150 ms, o piso precisa subir.

Auditoria: `cadastro_codigo_enviado`, `cadastro_codigo_reenviado`, `cadastro_codigo_errado`, `cadastro_email_existente`, `cadastro_concluido`, sempre com o e-mail mascarado (`a***@dominio`).

### 4.2 Login

Tela `/`. O formulário chama `POST /api/auth/login` com e-mail e senha.

1. O e-mail é normalizado. O servidor busca o cliente. Se não existir, compara a senha com um hash falso, para o tempo de resposta não revelar se a conta existe (WB-06).
2. Falha: grava `login_falhou` (com o e-mail digitado nos detalhes) e responde `401 Credenciais invalidas.` Só as falhas contam no limite de 10 por 15 minutos por IP.
3. Senha correta: o motor de risco avalia o login. No modo observação a decisão é sempre "permitir" (a decisão que teria sido tomada fica registrada). No modo imposição, `negar` responde `403`.
4. O servidor resolve o dispositivo (seção 4.5) e cria a sessão. Se o dispositivo é novo, grava o cookie de dispositivo e envia a notificação "Novo dispositivo conectado". Se a conta já tem 3 dispositivos ativos e o dispositivo é desconhecido, responde `403 LIMITE_DISPOSITIVOS` e notifica "Tentativa de acesso em um dispositivo novo bloqueada".
5. Sucesso: grava `login`, define os cookies de sessão e responde `200` com `cliente` (`id`, `nome`, `email`) e `csrfToken`. O front guarda o token CSRF em memória e vai para `/dashboard`.

**Com segundo fator ativo (TOTP, seção 4.14),** o passo 3 em diante só acontece depois do código. A senha correta responde `200 { mfaNecessario: true, desafio, expiraEmSegundos: 300 }`, **sem sessão e sem cookie**, e grava `login_senha_ok_mfa_pendente`. A tela mostra o campo do código e chama `POST /api/auth/login/mfa` com `desafio` e `codigo` (ou `recuperacao`). O desafio vale 5 minutos, 5 tentativas e uso único; é guardado só como hash. Código certo: o servidor consome o desafio e segue os passos 3 a 5 (o `login` registra o `fator`: `totp` ou `recuperacao`). Sem chave de cifra configurada em produção, quem tem MFA ativo recebe `503 MFA_INDISPONIVEL`: falha fechado, nunca entra só com a senha.

### 4.3 Sessão a cada requisição

Toda rota protegida passa por `exigirAutenticacao` (`backend/src/auth.js`):

1. Lê o cookie de acesso. Sem ele: `401 SEM_SESSAO`.
2. Verifica o JWT (HS256, emissor `tuxcoin`, audiência `tuxcoin:sessao`, vida de 10 minutos). Expirado: `401 TOKEN_EXPIRADO` (o front renova). Inválido: `401 SESSAO_INVALIDA`.
3. Confere no banco se a sessão do `jti` segue ativa: não encerrada, dentro do limite absoluto de 8 horas e com uso nos últimos 30 minutos. Senão: `401 SESSAO_ENCERRADA`. Por isso encerrar uma sessão vale na hora, ao contrário de um JWT puro.
4. Em métodos que alteram dados (tudo menos GET, HEAD e OPTIONS), exige o cabeçalho `X-CSRF-Token` igual ao HMAC do id da sessão. Senão: `403 CSRF`.
5. Preenche `req.cliente` com `id`, `nome`, `email`, `sessaoId` e `dispositivoId`. Toda consulta filtra por esse id, nunca por um id vindo do corpo ou da query.

Antes das rotas, `server.js` ainda confere o cabeçalho `Origin` em métodos que alteram dados: se vier e não for o próprio host nem estiver em `CORS_ORIGINS`, responde `403 ORIGEM`.

### 4.4 Renovação da sessão

O acesso dura 10 minutos. O front, ao receber `TOKEN_EXPIRADO`, chama `POST /api/auth/refresh` e repete a requisição uma vez (`frontend/src/lib/api.ts`).

- O refresh é um token aleatório de uso único, guardado como hash. Cada uso gera um novo. O cookie de refresh só viaja para `/api/auth` em desenvolvimento (em produção os cookies usam o prefixo `__Host-` e o caminho `/`).
- Duas abas renovando juntas: se o mesmo token foi usado há menos de 10 segundos, a resposta é `409 REFRESH_CONCORRENTE` e o front espera 400 ms e tenta de novo.
- Token antigo reaparecendo depois dos 10 segundos é tratado como roubo: a sessão é encerrada (`reuso_refresh`), grava `refresh_reusado` e envia a notificação "Uma sessão foi encerrada por segurança".
- Sessão expirada (8 horas ou 30 minutos ociosa): `401 SESSAO_EXPIRADA`, e o front volta ao login.
- Se uma requisição der `403 CSRF`, o front pede `GET /api/auth/sessao` para recuperar o token CSRF da sessão atual (acontece quando outra aba entrou de novo) e repete uma vez.

### 4.5 Dispositivos

Um dispositivo é um cookie HttpOnly aleatório (`tc_dispositivo`), guardado só como hash. IP e navegador são sinais de risco, nunca identidade.

- Limite de **3 dispositivos ativos** por conta. Dispositivo sem uso há 90 dias deixa de contar.
- Cada dispositivo tem no máximo uma sessão ativa: um novo login no mesmo dispositivo substitui a anterior.
- Na tela Configurações, o cartão de dispositivos lista nome, último uso e faixa de IP, e permite encerrar outro dispositivo (`DELETE /api/auth/dispositivos/:id`) ou todas as outras sessões (`POST /api/auth/sessoes/encerrar-outras`). As duas ações pedem a senha de novo e contam no limite de 10 falhas por 15 minutos por cliente. O dispositivo atual não pode ser encerrado por ali (use "Sair").
- Dois logins do mesmo navegador (duas janelas comuns) compartilham os cookies e são o mesmo dispositivo. Para simular outro dispositivo, use janela anônima.
- **Limite cheio.** Quem entra por um navegador novo, em janela anônima ou com os cookies limpos conta como dispositivo novo. Se a conta já tem 3 dispositivos ativos, o login responde 403 `LIMITE_DISPOSITIVOS`, e como o gerenciamento só existe dentro de uma sessão aberta, a pessoa fica sem saída. **Quem tem MFA ativo** resolve pela própria tela de login: depois de provar senha e código (ou código de recuperação), o 403 `LIMITE_DISPOSITIVOS` traz a lista dos dispositivos e um token de troca, e a pessoa escolhe qual encerrar (seção 4.16). **Quem não tem MFA** continua sem saída pela interface (a lista de dispositivos seria um vazamento para quem só tem a senha): entrar pelo navegador conhecido e encerrar um dispositivo em Configurações, ou liberar pelo SSH (seção 10.4).

### 4.6 Logout

`POST /api/auth/logout` encerra a sessão (`logout`), limpa os cookies de acesso e refresh e grava `logout`. O cookie de dispositivo permanece, para o próximo login ser reconhecido.

### 4.7 Troca de senha

Cartão "Senha" em Configurações, `POST /api/auth/senha` com `senhaAtual` e `novaSenha`.

1. Confere a senha atual (`403 SENHA_INCORRETA` e `troca_senha_falhou` se errada).
2. Valida a nova senha (`400 SENHA_FRACA` com a mensagem do motivo): mínimo de 12 caracteres, máximo de 72 bytes, sem espaço nas pontas, diferente da atual, sem a parte local do e-mail (4 letras ou mais), com pelo menos 5 caracteres distintos, fora da lista de senhas comuns, sem sequências como `abcdefgh` ou `12345678` e não só números.
3. Na mesma transação grava o hash novo e encerra **todas as outras sessões**. A sessão de quem trocou continua.
4. Grava `troca_senha` e envia a notificação "Sua senha foi alterada".

Uma consequência: o motor de risco usa "senha trocada há menos de 24 horas" numa regra dura (ver seção 4.12).

### 4.8 Transferência

Telas `/transacoes` (transferir) e `/transferencias` (extrato).

**No front:**
1. A pessoa escolhe o tipo da chave (CPF, e-mail, celular ou aleatória) e digita a chave. `GET /api/pix/resolver?tipo=&chave=` devolve **só o nome** (404 se não existir, 400 se for a própria chave). Não existe mais busca por e-mail solto.
2. Informa o valor e confirma.
3. O front gera uma chave de idempotência (`crypto.randomUUID()`) e a mantém enquanto for a mesma intenção (mesmo destino e mesmo valor). Clique duplo ou nova tentativa depois de um tempo esgotado reaproveitam a chave.
4. Chama `POST /api/transacoes/transferir` com o cabeçalho `Idempotency-Key`.

**No servidor** (`backend/src/routes/transacoes.js` e `backend/src/ledger/moverSaldo.js`):
1. Valida o corpo: `tipoChave` (`cpf`, `email`, `telefone` ou `aleatoria`), `chave` (normalizada) e `valorCentavos` inteiro maior que zero. O corpo antigo com `emailDestino` responde `400`. A descrição, se houver, é texto simples de até 140 caracteres, sem caracteres de controle.
2. Busca origem e, pelo HMAC da chave em `chaves_pix`, o destino. Chave inexistente ou de conta encerrada: `404`. Transferir para si mesmo: `400`.
3. `moverSaldo` valida o valor (teto de R$ 5.000,00 por operação), o tipo e a chave de idempotência. Se a chave já tem resultado gravado, devolve esse resultado antes de qualquer outra coisa; senão consulta o motor de risco. Abre **uma transação**, registra a operação (a idempotência é resolvida pelo índice único do banco, mesmo com pedidos simultâneos) e trava as duas contas em **ordem de id**, o que evita deadlock em transferências cruzadas.
4. Confere o dono da conta de origem, o saldo e o limite diário (R$ 10.000,00 por dia, no fuso de São Paulo, somando transferências e pagamentos de QR).
5. Grava os dois lançamentos (débito e crédito), atualiza os dois saldos e, **na mesma transação**, as duas linhas do extrato (`transferencia_enviada` e `transferencia_recebida`).
6. Depois do commit, gera o PDF do comprovante, sobe para o container `comprovantes` e grava o caminho. Se o PDF falhar, a transferência continua válida e a resposta vem sem o link.
7. Grava a auditoria `transferencia` e responde `201` com `saldo_centavos`, `transacaoId` e `comprovante_url_temporaria`.

**Repetição da mesma tentativa:** devolve `200` com `repetida: true` e o resultado já gravado, sem mover dinheiro de novo, sem outro comprovante e sem outra auditoria. A repetição é resolvida antes do motor de risco (15/10/2026), então uma nova avaliação de risco não transforma uma transferência que já saiu em erro para quem tenta de novo depois de um timeout. A mesma chave com dados diferentes responde `409`.

Erros do livro-razão traduzidos para HTTP: valor inválido (400), acima do limite por transferência (400), limite diário atingido (400), saldo insuficiente (400), chave de idempotência inválida (400), conflito de idempotência (409), conta inválida (404), confirmação adicional necessária (403) e operação não autorizada pelo risco (403).

Correção de erro nunca é `UPDATE` ou `DELETE` em lançamento: é um **estorno**, um lançamento contrário ligado à operação original, permitido uma única vez por operação (`backend/src/ledger/estorno.js`). Hoje só o sistema o chama.

### 4.9 Extrato e resumo

- `GET /api/transacoes`: extrato do cliente, mais novo primeiro, paginado (`pagina`, `limite` padrão 20 e máximo 100). Filtros `tipo` (`deposito`, `transferencia_enviada`, `transferencia_recebida`, `transferencias`) e `desde` (data ISO). Valor de filtro inválido: `400`.
- `GET /api/transacoes/resumo?desde=`: quantidade, total enviado e total recebido do período, calculados no banco.
- A tela `/transferencias` mostra a lista com filtro de tipo e de período (7, 30, 90 dias ou tudo), paginação e os totais do resumo. O dashboard mostra as 5 últimas transações e quantas transferências foram feitas hoje.

### 4.10 Comprovante

`GET /api/transacoes/:id/comprovante` reemite o link do PDF de uma transferência já feita. Só quem participou da transação (a linha do extrato do próprio cliente) consegue. O resultado é `{ url: "/api/media/<token>" }`. O PDF é desenhado com `pdfkit`, sem imagens externas, com valor, origem, destino, data e identificador.

### 4.11 Avatar

Cartão de perfil em Configurações, `POST /api/clientes/me/avatar`, campo `avatar`.

1. Limite de 10 envios por 15 minutos por cliente e de 3 MB por arquivo, em memória.
2. O tipo vem dos **bytes do arquivo** (`file-type`), nunca da extensão nem do `Content-Type`. Só JPG, PNG e WEBP. SVG nunca.
3. A imagem é decodificada e **reescrita** pelo `sharp`: orientação EXIF aplicada, metadados descartados, recorte 512x512, saída WEBP. Isso neutraliza arquivos que seriam válidos em dois formatos ao mesmo tempo. Da mesma imagem sai também uma **miniatura** de 96x96 (`<uuid>-thumb.webp`), usada no cabeçalho e nas listas.
4. O nome final é um UUID gerado no servidor. O arquivo vai para o container `avatars`, o caminho é gravado em `clientes.avatar_url` e a auditoria registra `avatar_atualizado`.
5. Só depois de gravar o novo e atualizar o banco, o servidor **apaga o avatar antigo e a miniatura dele** do container (só nomes no formato `<uuid v4>.webp`). Se a limpeza falhar, a troca vale e o blob órfão fica registrado na auditoria (`avatar_antigo_removido` ou `avatar_limpeza_falhou`). Se algo falhar antes do banco, o que já subiu é desfeito.
6. A resposta traz `avatar_url_temporaria`, um link de mídia válido por 15 minutos. `GET /clientes/me` traz também `avatar_thumb_url_temporaria`; avatares antigos, sem miniatura, recebem o link da imagem principal.

### 4.12 Notificações e risco

**Notificações.** O menu mostra um selo com a contagem de não lidas, atualizado ao carregar, ao trocar de página e a cada minuto com a aba visível. A tela `/notificacoes` lista da mais nova para a mais antiga com "Ver mais antigas" (paginação por cursor) e permite marcar uma ou todas como lidas. Tipos hoje: `dispositivo_novo`, `login_bloqueado`, `sessao_encerrada_seguranca`, `senha_alterada` e `atividade_incomum`. O texto mostra o motivo do evento, nunca pontuação de risco nem limites.

**Motor de risco** (`backend/src/risco/`, detalhes em `docs/planejamento/motor-risco.md`). Roda no login e em cada transferência. Soma pesos de 13 sinais (dispositivo novo, faixa de IP nova, falhas recentes, sucesso depois de falhas do mesmo IP, credential stuffing, navegador diferente, horário fora do padrão, viagem impossível, destinatário novo, valor perto do limite, velocidade não humana, mudança de navegador ou de IP na sessão) e decide: 0 a 29 permite, 30 a 59 pede segundo fator, 60 ou mais nega. Há uma regra dura: senha trocada há menos de 24 horas e transferência de R$ 1.000,00 ou mais nega.

- **Modo observação (padrão):** calcula e registra em `eventos_risco`, mas a decisão devolvida é sempre "permitir". Quando teria negado, envia a notificação `atividade_incomum`, no máximo uma por hora.
- **Modo imposição** (`RISCO_MODO=imposicao`): a decisão vale. O TOTP e o step-up já existem, então "pedir segundo fator" pode ser cumprido. O modo pode ser definido por momento: `RISCO_MODO_LOGIN` e `RISCO_MODO_ACAO` valem no lugar de `RISCO_MODO` para o login e para as ações (transferência). Para impor só nas transferências, defina apenas `RISCO_MODO_ACAO=imposicao`. Atenção: na imposição, quem não tem MFA e cai no step-up numa transferência recebe `MFA_NECESSARIO` e a transferência não sai.
- O cliente nunca recebe a pontuação. Falha do próprio motor: observação permite, imposição pede segundo fator.
- **Geolocalização por IP** (`backend/src/geo/base.js`, contrato `contratos/geo.js`): base local DB-IP City Lite (arquivo MMDB de cerca de 120 MB, licença CC BY 4.0, crédito "IP Geolocation by DB-IP" no rodapé do login). Nunca consulta serviço externo, então o IP do cliente não sai do servidor. **Só carrega se o SHA-256 do arquivo for igual a `GEO_DB_SHA256`** (App Setting); sem a variável, sem o arquivo, com hash diferente ou com tipo inesperado, a localização fica `null` e não há sinal de viagem impossível (falha fechada). Em desenvolvimento o cabecalho `X-Teste-Geo` continua valendo; em produção é ignorado. Instalar e atualizar: `npm run geo:atualizar` no SSH do app (baixa de `download.db-ip.com`, valida tipo, idade e consultas de teste, grava em `/home/data/geo/` e imprime o hash para `GEO_DB_SHA256`), uma vez por mês, seguido de reinício. O arquivo fica em memória (cerca de 130 MB). Os eventos de risco têm retenção de 90 dias (`npm run risco:purgar`).

### 4.13 Auditoria

Cada ação relevante grava uma linha em `logs_auditoria` (banco) e uma linha de JSON no container `logs-auditoria` do Blob (arquivo `auditoria-AAAA-MM-DD.log`, Append Blob), de onde a pessoa responsável por auditoria lê. Falha ao gravar a auditoria nunca derruba a requisição. Em produção a tabela é append-only por gatilho do banco (UPDATE e DELETE bloqueados). Esse gatilho existe só no banco de produção e ainda não está em nenhuma migração (WB-17).

**Filtro e limites (PRs da Laura, 15/10/2026).** Antes de gravar, o `detalhes` passa por `sanitizar` (`backend/src/sanitizar.js`): tira caracteres invisíveis e de direção de texto, redige CPF, telefone, tokens longos, string de conexão e chave do Azure, e redige pelo nome exato da chave os dados pessoais (celular, CEP, endereço, nascimento, nome, cidade, UF e semelhantes). Um campo de e-mail que não é um e-mail válido vira `[REDIGIDO]` (evita gravar senha digitada no campo errado). O tamanho dos detalhes tem teto de 2000 caracteres; acima disso grava só o início, marcado `truncado`. `ip` inválido vira `null` e `acao` fora do formato `[a-z0-9_]{1,60}` vira `acao_invalida`, com o valor original (curto e sanitizado) nos detalhes. A mensagem de erro de falha ao gravar também passa pelo filtro. Isso corrige o item (d) do WB-17.

**Consulta.** Não há rota na API (o app ainda não tem papel de auditor). O script `npm run auditoria:consultar` lê `logs_auditoria` com filtros `--cliente`, `--acao`, `--ip`, `--dias`, `--de`, `--ate`, `--limite` (até 200) e `--cursor`, por padrão os últimos 7 dias, no máximo 90. Usa a `DATABASE_URL` do app (só `SELECT`), passa o resultado de novo pelo filtro e grava a ação `auditoria_consultada`.

Ações gravadas: `login`, `login_falhou`, `login_negado_risco`, `login_bloqueado_limite_dispositivos`, `logout`, `refresh_reusado`, `reautenticacao_falhou`, `dispositivo_revogado`, `sessoes_encerradas`, `troca_senha`, `troca_senha_falhou`, `transferencia`, `mover_saldo`, `mover_saldo_recusado`, `avatar_atualizado`, `avatar_antigo_removido`, `avatar_limpeza_falhou`, `auditoria_consultada`, `isca_acessada`, `isca_ia_confirmada`, `risco_avaliacao`, as cinco do cadastro e `conta_removida`.

### 4.14 Segundo fator (TOTP)

Cartão "Verificação em duas etapas" em Configurações (`frontend/src/components/MfaCard.tsx`). Opcional por enquanto; a obrigatoriedade no cadastro vem depois.

- **Ativar:** pede a senha, o servidor gera um segredo de 20 bytes e devolve `segredo` e a `uri` `otpauth://`; o QR é desenhado no navegador (biblioteca `qrcode-generator`, sem dependências), então o segredo não passa por terceiros. O segredo fica **inativo** até o primeiro código válido; então o servidor responde com 10 códigos de recuperação (`xxxx-xxxx-xxxx`, uso único), que aparecem uma só vez.
- **Código:** RFC 6238 (HMAC-SHA1, 6 dígitos, 30 s), janela de ±1 passo, implementação própria em `backend/src/mfa/totp.js` conferida com os vetores das RFC 6238 e 4226. Comparação em tempo constante. **Reuso:** o último passo aceito fica em `ultimo_passo`, atualizado sob `SELECT ... FOR UPDATE`; um código de passo igual ou anterior é recusado. **Força bruta:** depois de 5 falhas, atraso de 30 s que dobra até 15 min (não bloqueia a conta para sempre).
- **Cifra:** `backend/src/mfa/cifra.js`. AES-256-GCM, formato `v1.<iv>.<tag>.<texto>`, dado associado `tuxcoin:mfa:<clienteId>` (o segredo de uma conta não funciona na linha de outra). Chaves por versão em `MFA_CHAVE_V<n>`, o que permite rotação sem perder segredos antigos.
- **Códigos de recuperação:** guardados como HMAC-SHA256 com chave derivada da chave do MFA; entram no lugar do código do app no login, em desativar e em regenerar. Usar um deles notifica e audita.
- **Desativar e regenerar:** senha mais um fator. Desativar encerra as outras sessões.
- **Trocar o aplicativo (migração 017):** botão "Trocar aplicativo" no cartão, com o MFA já ativo. `POST /mfa/trocar/iniciar` pede a senha e o fator **atual** (código do app antigo ou código de recuperação, que é o caminho de quem perdeu o celular) e devolve um segredo novo, guardado cifrado em `mfa_totp.segredo_novo_cifrado` ao lado do atual, por 10 minutos. Enquanto isso o login segue valendo só com o app antigo, e o MFA nunca fica desligado. `POST /mfa/trocar/confirmar` recebe o primeiro código do app **novo**; só então, na mesma transação, o segredo novo substitui o atual, caem os desafios de login e os tokens de step-up abertos, as outras sessões são encerradas e o dono recebe a notificação `mfa_trocado`. Os códigos de recuperação não mudam. Erros no segundo passo contam no mesmo atraso progressivo. Iniciar de novo troca o segredo pendente. Vale também para conta com MFA obrigatório, que não pode desativar. Resolve o caso em que registrar um app novo não mudava nada: com o MFA ativo não havia como cadastrar outro, e o primeiro ficava valendo para sempre.
- **Auditoria:** `mfa_iniciado`, `mfa_ativado`, `mfa_ativacao_falhou`, `mfa_desativado`, `mfa_troca_iniciada`, `mfa_troca_falhou`, `mfa_trocado`, `mfa_codigos_regenerados`, `login_mfa_falhou`, `login_senha_ok_mfa_pendente`, `login_mfa_indisponivel`, `mfa_recuperacao_usada`. Notificações: `mfa_ativado`, `mfa_desativado`, `mfa_trocado`, `mfa_codigos_regenerados`, `mfa_recuperacao_usada`, `mfa_bloqueado`.
- **Migração tolerante:** se o deploy sair antes da migração 007, o login trata "tabela não existe" como "sem MFA" em vez de quebrar. Qualquer outro erro do banco propaga.
- **MFA obrigatório para contas novas:** ver seção 4.17.

### 4.22 Chaves Pix

- **O que é:** a pessoa escolhe quais chaves cadastrar, uma de cada tipo no máximo: **CPF**, **e-mail**, **celular** e **aleatória** (UUID gerado pelo servidor). CPF e celular saem dos dados do cadastro (4.21); a conta precisa tê-los preenchido. Nenhuma chave é obrigatória: sem chave a pessoa envia mas não recebe.
- **Implementação:** `backend/src/routes/pix.js`, `backend/src/pixChave.js` e migração 016 (`chaves_pix`). Cartão **Chaves Pix** em Configurações (`ChavesPixCard`).
- **Rotas (`/api/pix`):** `GET /chaves` (as minhas, com CPF e celular mascarados), `POST /chaves { tipo }`, `DELETE /chaves/:id` e `GET /resolver?tipo=&chave=` (devolve só `{ nome }`). Transferir usa `{ tipoChave, chave, valorCentavos }`.
- **Como a chave fica no banco:** só o HMAC (`valor_hash`, chave derivada da versão mais baixa da chave do CPF, rótulo próprio, então o hash da chave Pix nunca é igual ao `cpf_hash`). Para a chave aleatória o valor também fica em claro (`valor_aleatoria`), para o dono copiar. O CPF e o celular nunca ficam em claro nesta tabela.
- **Regras:** a chave é normalizada antes do hash (CPF só com dígitos, e-mail minúsculo, celular com 11 dígitos, aceita `+55`). O mesmo valor não vale em duas contas; se o celular já é chave de outra conta, a resposta é genérica (`CHAVE_INDISPONIVEL`) e não diz de quem é.
- **Ciclo de vida:** trocar o e-mail da conta apaga a chave de e-mail antiga (a pessoa cadastra de novo); encerrar a conta e `conta:remover` apagam todas as chaves e liberam os valores.
- **Defesa contra varredura:** `resolver` tem limite de 20 consultas por 10 minutos por conta (conta toda chamada), e quem consulta só vê o nome. Auditoria: `pix_chave_criada`, `pix_chave_removida`, `pix_chave_recusada`.
- **Falha fechado:** sem a chave do CPF (`DADOS_CPF_CHAVE_V1`) em produção, `resolver` e `POST /chaves` respondem 503.
- **Mudança de comportamento:** a tela "Recentes" da transferência saiu (ela dependia do e-mail do destinatário no extrato). O extrato não devolve mais o e-mail da outra ponta (WB-36, 15/10/2026).

### 4.21 Dados pessoais no cadastro (CPF, nascimento, celular, endereço)

- **O que pede:** depois do código, nome e senha, o cadastro tem um terceiro passo com CPF, data de nascimento, celular com DDD e endereço (CEP, rua, número, complemento opcional, bairro, cidade, UF). Todos obrigatórios no cadastro novo; no banco as colunas aceitam nulo porque as contas antigas não têm (migração 014).
- **Validação (`backend/src/dadosPessoais.js`, só no servidor, sem consulta externa):** CPF pelos dígitos verificadores (módulo 11) e recusa sequências repetidas; nascimento com data real e idade de 18 a 120 anos; celular brasileiro (DDD 11 a 99, 9 + 8 dígitos, aceita +55); CEP de 8 dígitos; UF da lista oficial; textos sem `<` e `>`. A validação não consulta serviço externo. O preenchimento automático por CEP é opcional e separado (`GET /api/cep/:cep`, seção 5.5.1): o endereço continua podendo ser digitado, e o que vale é o que chega ao servidor no envio do formulário.
- **CPF fictício:** projeto de estudo, só usar CPF gerado por `npm run gerar-cpf [-- quantidade]` (`db/gerarCpf.js`), nunca CPF real. O script não grava nada.
- **Como o CPF fica no banco (`backend/src/cpfCifra.js`):** nunca em claro. `cpf_cifrado` é AES-256-GCM (`v1.<iv>.<tag>.<texto>`, dado associado `tuxcoin:cpf:<clienteId>`); `cpf_hash` é HMAC-SHA256 com chave secreta, só para garantir um CPF por conta (índice único parcial); `cpf_final` guarda os 2 últimos dígitos para exibir `***.***.***-NN`. A chave do hash deriva da **menor** versão de chave (v1), que por isso nunca pode ser removida; trocar a chave de cifra (`DADOS_CPF_CHAVE_V2`) não muda o hash.
- **Falha fechado:** sem `DADOS_CPF_CHAVE_V1` em produção o cadastro responde 503 (passos 1 e final). Em desenvolvimento e teste a chave deriva do `JWT_SECRET`.
- **Anti-enumeração:** CPF já usado devolve a mesma mensagem genérica de qualquer CPF recusado ("Não foi possível usar esse CPF...") e o código de e-mail continua válido para corrigir e tentar de novo. Auditoria `cadastro_cpf_recusado`.
- **Encerramento da conta:** apaga todos esses campos (inclusive o hash), então o CPF fica livre para novo cadastro.
- **Contas antigas (sem CPF):** `npm run dados:exigir` (simulação por padrão, `--confirmar` aplica, `-- <email>` para uma conta) liga `clientes.dados_obrigatorios` (migração 015), grava `conta_dados_obrigatorios_por_admin` e avisa em Notificações. Enquanto a conta marcada não tiver CPF, a sessão só alcança `GET/POST /api/conta/dados`, o estado da sessão, o logout e as rotas do MFA; o resto responde 403 `DADOS_PESSOAIS_OBRIGATORIOS`. O MFA pendente tem prioridade (primeiro o autenticador, depois os dados). A sessão informa `dadosPendentes` e o front mostra a tela "Complete seus dados" (mesmo formulário do cadastro). Sem a marca, nada muda para ninguém. Tolerante à migração: sem a coluna ninguém fica preso.
- **`/api/conta/dados`:** `GET` devolve os dados com o CPF mascarado (nunca em claro); `POST` preenche uma única vez (409 `DADOS_JA_PREENCHIDOS` depois), com as mesmas regras e a mesma mensagem genérica de CPF recusado do cadastro. Auditoria `dados_pessoais_preenchidos` e `dados_cpf_recusado`.
- **Alterar depois de preenchido:** `PUT /api/conta/dados` (senha de novo, 403 `SENHA_INCORRETA`) muda só celular e endereço; CPF e data de nascimento não mudam por aqui (o corpo ignora esses campos). Conta sem dados preenchidos recebe 409 `DADOS_NAO_PREENCHIDOS` (deve usar o `POST`). Trocar o celular apaga a chave Pix de celular, que era do número antigo; mantendo o número, ela fica. Auditoria `dados_pessoais_atualizados` sem guardar valores. Na tela, o cartão "Dados da conta" (Perfil) tem "Editar celular e endereço" ou, para conta sem dados, "Preencher meus dados".
- **Ainda não existe:** verificação do celular por SMS, troca de CPF e de nascimento, rotação com recifragem.

### 4.20 Encerrar a conta

Implementado em `backend/src/contaEncerramento.js` e `backend/src/routes/encerrarConta.js` (sem migração) e no cartão **Encerrar conta** de Configurações (`EncerrarContaCard`). É o direito de eliminação da LGPD aplicado a um livro-razão imutável: a conta **não some, o cliente é anonimizado**.

- **Quem pode e como:** só com **MFA ativo**. `POST /api/conta/encerrar` com `{ senha, confirmacao: "ENCERRAR" }` e o step-up da ação `encerrar_conta` (a janela do autenticador abre sozinha). A palavra é conferida **antes** de gastar o código do autenticador.
- **Pré-condições (409):** todas as contas do cliente com **saldo zero** (`SALDO_NAO_ZERO`, com `saldoCentavos`) e nenhuma operação pendente (`OPERACAO_PENDENTE`). Tudo numa transação, com as contas travadas, para nenhum crédito chegar no meio.
- **O que acontece:** nome vira "Conta encerrada"; o e-mail vira `encerrada-<24 hex aleatórios>@encerrada.invalid` (ninguém consegue digitá-lo, e o e-mail original **fica livre** para um novo cadastro); a senha vira o marcador `!removida` e nunca mais confere; avatar desvinculado. Dispositivos e sessões são encerrados e perdem nome do navegador, impressão digital, faixa de IP e agente; refresh tokens ficam inutilizados; notificações são esvaziadas; MFA (segredo e códigos de recuperação), step-up e pedidos de redefinição ou troca de e-mail são **apagados**. Todas as sessões caem, inclusive a atual, e a tela volta ao login. O e-mail da conta recebe um aviso.
- **O que fica:** contas (saldo zero), lançamentos, operações e transações (o histórico financeiro, sem identificar ninguém), a auditoria (`conta_encerrada`, com o e-mail mascarado) e os eventos de risco (limpos pela retenção de 90 dias de `npm run risco:purgar`). O app não tem permissão de apagar sessões, dispositivos, notificações e eventos de risco (WB-19), por isso eles são esvaziados e não apagados. O arquivo de avatar no armazenamento não é apagado por aqui (ainda não há função de apagar blob).
- **Conta encerrada não recebe nada:** o livro-razão recusa crédito em conta de cliente encerrado (`CONTA_INVALIDA`, depois de travar as contas, o que fecha a corrida com uma transferência simultânea) e a rota de transferência responde "cliente de destino não encontrado".
- **Diferença para `conta:remover`:** aquele comando (administrador, contas de teste) apaga as contas e recusa quem tem movimentação; este é o caminho do cliente e preserva o livro-razão.

### 4.19 Troca de e-mail

Implementado em `backend/src/routes/trocaEmail.js` (migração 013, tabela `trocas_email`) e no cartão **E-mail** de Configurações (`EmailCard`).

- **Quem pode:** só conta com **MFA ativo**, em qualquer ambiente (`403 MFA_NECESSARIO` sem ele). O e-mail é a porta de recuperação da conta, então trocar é ação sensível. Também é o caminho para as contas do seed (e-mail fictício `@tuxcoin.test`) passarem para um endereço real: entrar, ativar o MFA e trocar.
- **Passo 1** (`POST /api/conta/email`, `{ novoEmail, senha }` + `X-StepUp-Token` da ação `trocar_email`): confere senha e código do autenticador (a janela de step-up abre sozinha) e manda um código de 6 dígitos ao **novo** endereço. Válido por 10 min, 5 tentativas, 30 s entre envios e 3 por hora por conta (`429 LIMITE_ENVIOS`). O banco guarda só o HMAC do código, amarrado ao cliente e ao endereço pedido: pedir outro endereço invalida o código anterior.
- **Anti-enumeração:** endereço livre e endereço de outra conta respondem igual (`202` e a mesma mensagem), e se estiver em uso nada é enviado (auditoria `troca_email_em_uso`, e-mail mascarado). A unicidade é conferida de novo na hora de gravar (`400 EMAIL_INDISPONIVEL`).
- **Passo 2** (`POST /api/conta/email/confirmar`, `{ codigo }`): troca o e-mail de forma atômica com o consumo do código. As **outras sessões caem** (a atual continua), o endereço **antigo** recebe um aviso por e-mail (com o novo mascarado), a conta recebe a notificação `email_alterado` e a auditoria registra `email_trocado`. O login passa a valer só com o endereço novo.
- **Sem modo demonstração:** sem provedor de e-mail responde `503 EMAIL_INDISPONIVEL`.
- **Não muda** senha, MFA, dispositivos nem saldo.

### 4.18 Esqueci minha senha
Implementado em `backend/src/routes/recuperarSenha.js` (migração 012, tabela `redefinicoes_senha`) e na tela `/esqueci-senha`.

- **Passo 1** (`POST /api/recuperar-senha`, `{ email }`): sempre `202` com a mesma mensagem, exista a conta ou não. Se existe, gera um código de 6 dígitos (válido por 10 min, 5 tentativas), grava só o HMAC dele e manda por e-mail **depois de responder** (o tempo da entrega não denuncia a conta). Piso de 150 ms e mesmas consultas nos dois ramos. Limites: 30 s entre pedidos e 3 por hora por conta (barrado responde igual e não troca o código vigente), mais o limite por IP. Auditoria: `redefinicao_solicitada`, `redefinicao_limite`, `redefinicao_email_desconhecido` (e-mail mascarado).
- **Sem modo demonstração, nunca.** O código só existe no e-mail. Sem provedor de e-mail (`emailProvider.disponivel()` falso) os dois passos respondem `503 RECUPERACAO_INDISPONIVEL`. Em produção, enquanto só existir o provedor simulado, **ninguém recebe o código**: o fluxo fica fechado de fato até haver provedor real.
- **Passo 2** (`POST /api/recuperar-senha/concluir`, `{ email, codigo, novaSenha, mfaCodigo? | mfaRecuperacao? }`): confere a política de senha (`SENHA_FRACA`), o código (erro, vencido, esgotado ou conta inexistente dão a mesma resposta `400` e o mesmo piso de tempo) e que a nova senha não é a atual (`SENHA_IGUAL`, sem gastar o código).
- **O e-mail não passa por cima do MFA.** Conta com segundo fator ativo precisa do código do aplicativo (ou de recuperação) além do e-mail: sem ele, `400 MFA_NECESSARIO` e o código do e-mail **não é gasto**. O fator é conferido pela mesma rotina do login (atraso progressivo, uso único do TOTP), e a troca da senha e o consumo do código do e-mail acontecem na mesma transação. Conta com MFA que perdeu o aplicativo e os códigos de recuperação não tem caminho por aqui (só o administrador).
- **Efeito:** a senha muda, o pedido é apagado, **todas as sessões caem** (`redefinicao_senha`), auditoria `senha_redefinida` (com o método de MFA usado) e notificação `senha_alterada`. O cliente não entra sozinho: volta ao login e passa pelo fluxo normal (risco, MFA).
- **Front:** link "Esqueci minha senha" no login; `/esqueci-senha` com dois passos (e-mail; código, nova senha e, só se o servidor pedir, o código do autenticador).

### 4.17 MFA obrigatório para contas novas
Implementado em `backend/src/mfa/obrigatorio.js`, `exigirAutenticacao` (`src/auth.js`), `routes/cadastro.js` e `routes/mfa.js` (migração 010, coluna `clientes.mfa_obrigatorio`).

- **Quem:** toda conta criada pelo cadastro nasce com `mfa_obrigatorio = true`. Contas anteriores (e as do seed) ficam em `false` e continuam com MFA opcional.
- **Barreira no servidor:** enquanto a conta exige MFA e o segundo fator não está **ativo**, `exigirAutenticacao` responde `403 MFA_CONFIGURACAO_OBRIGATORIA` em tudo, exceto `/api/auth/mfa/*`, `GET /api/auth/sessao` e `POST /api/auth/logout`. O login em si funciona (só com a senha, já que ainda não há segundo fator), mas a sessão não alcança dados, transferências nem notificações.
- **Depois de ativar:** a conta fica liberada e o login passa a pedir o código (4.14). `POST /api/auth/mfa/desativar` responde `403 MFA_OBRIGATORIO` para essas contas; trocar de celular ou de aplicativo se faz pelo botão "Trocar aplicativo" (4.14), com o código do app atual ou um código de recuperação.
- **Front:** `GET /sessao` devolve `mfaConfiguracaoPendente`. Quando é `true`, o layout mostra só a tela de ativação (`MfaCard` em modo obrigatório, sem botão de desativar) e libera o app depois de "Já guardei" nos códigos de recuperação.
- **Migração tolerante:** antes da 010 a coluna não existe e nada é exigido (aviso no log). O cadastro, porém, grava a coluna: entre o deploy e a migração o cadastro novo falha (falha fechado). Rode `npm run migrar` logo depois do deploy.
- **Por risco:** com `RISCO_MODO_LOGIN=imposicao`, um login de faixa alto ou muito_alto em conta sem MFA ativo marca a conta como `mfa_obrigatorio` (auditoria `conta_mfa_obrigatorio_por_risco`, notificação `mfa_obrigatorio_por_risco`). A marca só sai quando a pessoa ativa o MFA.
- **Contas antigas:** `npm run mfa:exigir` (seção 10) liga a exigência nas contas que ainda não têm o segundo fator, com simulação antes e `--confirmar` para aplicar.

### 4.16 Troca de dispositivo com limite cheio
Implementado em `backend/src/trocaDispositivo.js` e `routes/auth.js` (migração 009, tabela `troca_dispositivo`).

- **Quando aparece:** só se a conta já tem 3 dispositivos ativos **e** o login provou senha **e** segundo fator (código do app ou de recuperação). Com só a senha a resposta é o 403 `LIMITE_DISPOSITIVOS` simples, sem lista nem token. Assim quem só tem a senha não consegue listar nem expulsar dispositivos do dono.
- **Resposta do login (403):** `codigo: LIMITE_DISPOSITIVOS`, `troca` (token aleatório), `expiraEmSegundos` (300) e `dispositivos` (`id`, `nome`, `ultimoUsoEm`, `faixaIp`; nada de hash de cookie).
- **Troca:** `POST /api/auth/login/trocar-dispositivo` com `{ troca, dispositivoId }`. O token vale 5 minutos e uma vez só, guardado só como hash. O dispositivo precisa estar na lista ativa do mesmo cliente (senão `404 DISPOSITIVO_INVALIDO` e o token **não** é gasto). Depois: o dispositivo escolhido é revogado (as sessões dele caem), grava a auditoria `dispositivo_trocado`, notifica o cliente (`dispositivo_trocado`) e o login conclui normalmente neste dispositivo (`fator: troca_dispositivo`).
- **Erros:** `401 TROCA_INVALIDA` (token inexistente, vencido ou gasto, ou dispositivo que já tinha saído), `400 DISPOSITIVO_INVALIDO` (id mal formado), `404 DISPOSITIVO_INVALIDO`.
- **Front:** a tela de login ganha um passo com a lista e o botão "Encerrar e entrar" por dispositivo.
- **Migração:** se o deploy sair antes da 009, quem tem MFA e bate no limite não consegue trocar; rode `npm run migrar` com o administrador logo depois do deploy.

### 4.15 Step-up (confirmação extra em ações sensíveis)

Implementado em `backend/src/mfa/stepup.js` e `backend/src/contratos/stepup.js` (migração 008, tabela `mfa_stepup`).

- **Token:** `POST /api/auth/mfa/stepup` com `acao` e `codigo` (ou `recuperacao`) devolve um token aleatório de **uso único**, válido por **5 minutos**, **preso à sessão e a uma ação**. O banco guarda só o hash. A emissão reaproveita a conferência do login: atraso progressivo, proteção contra reuso do código e códigos de recuperação. Ações aceitas (lista fechada): `transferencia`, `trocar_senha`, `revogar_dispositivo`, `encerrar_outras`.
- **Uso:** o front manda o token no cabeçalho `X-StepUp-Token` na chamada da ação. O servidor consome o token (uma vez só); token de outra sessão, outra conta, outra ação, vencido ou já usado dá `403 STEPUP_INVALIDO`.
- **Quem tem MFA:** sem token, a ação responde `403 STEPUP_REQUERIDO` (com a `acao`). O front (`StepUpHost`, no layout) abre uma janela pedindo o código e repete **a mesma chamada** (mesmo corpo e mesma chave de idempotência) com o token. Não há atalho nem em desenvolvimento.
- **Quem não tem MFA:** a ação só existe para quem ativou o segundo fator: `403 MFA_NECESSARIO` ("ative a verificação em duas etapas em Configurações"). **Exceção: trocar a senha** segue só com a senha, porque é a saída de quem acha que a conta foi invadida. Em desenvolvimento e teste (`NODE_ENV`), a ausência de MFA libera, para os testes e o desenvolvimento das telas.
- **Onde vale:** `DELETE /dispositivos/:id`, `POST /sessoes/encerrar-outras`, `POST /conta/email`, `POST /conta/encerrar`, `POST /senha` (só para quem tem MFA) e `POST /transacoes/transferir` quando o motor de risco decide pedir confirmação (`stepup`; só acontece no modo imposição). A decisão `negar` continua negando mesmo com token. Desativar o MFA e gerar novos códigos já pedem senha e fator por conta própria.
- **Ordem nas rotas:** a senha é conferida **antes** do token ser gasto, para uma senha errada não queimar o código (o mesmo código não vale duas vezes).
- **Falha fechado:** sem sessão identificada, erro de banco ou tabela ausente (deploy antes da migração 008), a resposta é `403 STEPUP_INDISPONIVEL`, nunca liberar.
- **Auditoria:** `stepup_emitido` e `stepup_falhou`.

## 5. Referência da API

Todas as rotas ficam sob `/api`. O corpo é JSON, exceto o upload de avatar (`multipart/form-data`). Erros voltam como `{ "erro": "mensagem" }`, às vezes com `codigo`. Valores em dinheiro são sempre **centavos inteiros**.

Legenda das colunas de proteção:

- **Sessão**: exige o cookie de acesso válido e a sessão ativa no banco (seção 4.3).
- **CSRF**: exige o cabeçalho `X-CSRF-Token` (só em métodos que alteram dados) e confere o `Origin`.
- **Limite**: limite de requisições, ver seção 7.

### 5.1 Autenticação (`/api/auth`)

| Método e caminho | Sessão | CSRF | Limite | Corpo | Resposta de sucesso |
| --- | --- | --- | --- | --- | --- |
| `POST /login` | não | não | 10 falhas por 15 min por IP | `email`, `senha` | `200` `{ cliente: {id, nome, email}, csrfToken }` e cookies de sessão |
| `POST /refresh` | cookie de refresh | não | nenhum | nenhum | `200` igual ao login, com cookies novos |
| `GET /sessao` | sim | não | nenhum | nenhum | `200` `{ cliente, csrfToken, mfaConfiguracaoPendente }` |
| `POST /logout` | sim | sim | nenhum | nenhum | `200` `{ ok: true }` |
| `GET /dispositivos` | sim | não | nenhum | nenhum | `200` `{ itens: [{ id, nome, criadoEm, ultimoUsoEm, faixaIp, ativo, atual }] }` |
| `DELETE /dispositivos/:id` | sim | sim | 10 falhas por 15 min por cliente | `senha` | `200` `{ ok: true }` |
| `POST /sessoes/encerrar-outras` | sim | sim | 10 falhas por 15 min por cliente | `senha` | `200` `{ ok: true, encerradas: n }` |
| `POST /senha` | sim | sim | 10 falhas por 15 min por cliente | `senhaAtual`, `novaSenha` | `200` `{ ok: true, encerradas: n }` |
| `POST /mfa/stepup` | sim | sim | 10 falhas por 15 min por cliente | `acao` e `codigo` ou `recuperacao` | `200` `{ token, expiraEmSegundos: 300 }` |
| `POST /login/trocar-dispositivo` | não (usa o token de troca) | não | 10 falhas por 15 min por IP | `troca`, `dispositivoId` | `200` igual ao login, com cookies de sessão |
| `POST /login/mfa` | não (usa o desafio) | não | 10 falhas por 15 min por IP, e 5 por desafio | `desafio`, `codigo` ou `recuperacao` | `200` igual ao login, com cookies de sessão |
| `GET /mfa` | sim | não | nenhum | nenhum | `200` `{ configurado, ativo, ativadoEm, codigosRestantes }` |
| `POST /mfa/iniciar` | sim | sim | 10 falhas por 15 min por cliente | `senha` | `200` `{ segredo, uri }` (o segredo só vale depois de `ativar`) |
| `POST /mfa/ativar` | sim | sim | idem | `codigo` | `200` `{ ok, codigosRecuperacao: [10] }`, mostrados uma única vez |
| `POST /mfa/desativar` | sim | sim | idem | `senha` e `codigo` ou `recuperacao` | `200` `{ ok, encerradas }` (encerra as outras sessões) |
| `POST /mfa/trocar/iniciar` | sim | sim | idem | `senha` e `codigo` ou `recuperacao` (fator atual) | `200` `{ segredo, uri }` (pendente por 10 min; o app antigo segue valendo). `409 MFA_NAO_ATIVO` |
| `POST /mfa/trocar/confirmar` | sim | sim | idem | `codigo` do app novo | `200` `{ ok, encerradas }` (o novo vale, o antigo morre, as outras sessões caem). `409 TROCA_NAO_INICIADA` sem troca em andamento ou expirada |
| `POST /mfa/codigos-recuperacao` | sim | sim | idem | `senha` e `codigo` ou `recuperacao` | `200` `{ ok, codigosRecuperacao }` (os antigos deixam de valer) |

Erros relevantes:

- `POST /login/trocar-dispositivo`: `401 TROCA_INVALIDA`, `400`/`404 DISPOSITIVO_INVALIDO` (ver 4.16).
- `POST /login`: `400` sem e-mail ou senha, `401 Credenciais invalidas.`, `403` com `codigo: LIMITE_DISPOSITIVOS` (limite de 3 dispositivos) ou "Acesso nao autorizado" (risco, só no modo imposição), `429` limite de tentativas.
- `POST /refresh`: `401` com `codigo` `SEM_REFRESH`, `REFRESH_INVALIDO`, `SESSAO_ENCERRADA`, `SESSAO_EXPIRADA` ou `REFRESH_REUSADO`; `409 REFRESH_CONCORRENTE`.
- `DELETE /dispositivos/:id`: `400` sem senha, `403 SENHA_INCORRETA`, `404` id inexistente ou de outro cliente, `400` para o dispositivo atual.
- `POST /senha`: `400` sem senha atual, `403 SENHA_INCORRETA`, `400 SENHA_FRACA`.
- `POST /login`: `428 PROVA_NECESSARIA` (só com `RISCO_MODO_LOGIN=imposicao` e IP com abuso: 3 ou mais senhas erradas do IP em 15 min, ou credential stuffing). Vem **antes** de conferir a senha e do limitador de login (não gasta a cota de falhas) e traz `desafio` `{ sal, expira, dificuldade, assinatura }`. O navegador repete o login com `X-Prova: <sal>.<expira>.<dificuldade>.<assinatura>.<nonce>`. `503 PROVA_INDISPONIVEL` se o banco falhar (falha fechado). Ver seção 7.x abaixo.
- `POST /login/mfa`: `401 DESAFIO_INVALIDO` (vencido, gasto ou inexistente), `401 CODIGO_INVALIDO` (com `esperarSegundos` quando há atraso), `429 MFA_BLOQUEADO` (atraso progressivo), `503 MFA_INDISPONIVEL`, `403 RECUPERACAO_INDISPONIVEL` (só com `RISCO_MODO_LOGIN=imposicao`: em faixa alta ou muito alta o código de recuperação é recusado sem ser gasto, conta como uma das 5 tentativas do desafio e grava `login_recuperacao_recusada_risco`; o código do aplicativo continua valendo).
- `POST /mfa/stepup`: `400 ACAO_INVALIDA`, `401 CODIGO_INVALIDO`, `409` sem MFA ativo, `429 MFA_BLOQUEADO`, `503 MFA_INDISPONIVEL`.
- Conta nova sem MFA ativo: `403 MFA_CONFIGURACAO_OBRIGATORIA` em qualquer rota fora do MFA, e `403 MFA_OBRIGATORIO` ao tentar desativar o MFA de uma conta que o exige (seção 4.17).
- Ações com step-up: `403 STEPUP_REQUERIDO`, `403 STEPUP_INVALIDO`, `403 MFA_NECESSARIO`, `403 STEPUP_INDISPONIVEL` (seção 4.15).
- `/mfa/*`: `403 SENHA_INCORRETA`, `401 CODIGO_INVALIDO`, `429 MFA_BLOQUEADO`, `409` ao iniciar com MFA já ativo, `503 MFA_INDISPONIVEL`.

### 5.2 Cadastro (`/api/cadastro`)

Públicas, sem sessão e sem CSRF (não há sessão para proteger), mas com a checagem de `Origin`.

| Método e caminho | Limite | Corpo | Resposta |
| --- | --- | --- | --- |
| `POST /` | 5 pedidos por hora por IP | `email`, `aceiteTermos: true` | `202` `{ mensagem, expiraEmMinutos }` e, no modo demonstração, `demo: true` e `codigoDemo` |
| `POST /reenviar` | 5 pedidos por hora por IP (o mesmo contador) | `email` | `202`, igual ao anterior |
| `POST /concluir` | 20 tentativas por 15 min por IP | `email`, `codigo`, `nome`, `senha`, `aceiteTermos: true` | `201` `{ mensagem }` |

Erros: `400` e-mail inválido, termos não aceitos, nome fora de 2 a 100 caracteres ou com `<` ou `>`, senha fraca (com a mensagem do motivo), código inválido ou expirado (uma única mensagem para código errado, vencido, esgotado ou inexistente); `429` limite; `503` cadastro indisponível (sem modo demonstração nem provedor de e-mail).

### 5.2.1 Recuperação de senha (`/api/recuperar-senha`)

Públicas, sem sessão e sem CSRF, com a checagem de `Origin`. Detalhes em 4.18.

| Método e caminho | Limite | Corpo | Resposta |
| --- | --- | --- | --- |
| `POST /` | 5 pedidos por hora por IP | `email` | `202` `{ mensagem, expiraEmMinutos }`, igual para conta existente e inexistente |
| `POST /concluir` | 20 tentativas por 15 min por IP | `email`, `codigo`, `novaSenha`, `mfaCodigo` ou `mfaRecuperacao` (só com MFA ativo) | `200` `{ ok, mensagem }` |

Erros: `400` e-mail ou corpo inválido, `400 SENHA_FRACA`, `400 SENHA_IGUAL`, `400 MFA_NECESSARIO`, `400` código inválido ou expirado (mensagem única), `401 CODIGO_INVALIDO` e `429 MFA_BLOQUEADO` (segundo fator errado), `503 RECUPERACAO_INDISPONIVEL` (sem provedor de e-mail).

### 5.2.2 Troca de e-mail (`/api/conta/email`)

Exigem sessão e CSRF. Detalhes em 4.19.

| Método e caminho | Limite | Corpo | Resposta |
| --- | --- | --- | --- |
| `POST /` | 10 falhas por 15 min por cliente | `novoEmail`, `senha` + cabeçalho `X-StepUp-Token` (ação `trocar_email`) | `202` `{ mensagem, expiraEmMinutos }`, igual para endereço livre e em uso |
| `POST /confirmar` | 10 falhas por 15 min por cliente | `codigo` | `200` `{ ok, email, encerradas }` |

Erros: `400` e-mail inválido ou igual ao atual, `400` código inválido ou expirado (mensagem única), `400 EMAIL_INDISPONIVEL`, `403 MFA_NECESSARIO`, `403 SENHA_INCORRETA`, `403 STEPUP_REQUERIDO` ou `STEPUP_INVALIDO`, `429 LIMITE_ENVIOS`, `503 EMAIL_INDISPONIVEL`.

### 5.2.3 Encerrar a conta (`/api/conta/encerrar`)

Exige sessão e CSRF. Detalhes em 4.20.

| Método e caminho | Limite | Corpo | Resposta |
| --- | --- | --- | --- |
| `POST /` | 10 falhas por 15 min por cliente | `senha`, `confirmacao` (`ENCERRAR`) + cabeçalho `X-StepUp-Token` (ação `encerrar_conta`) | `200` `{ ok }` e os cookies de sessão são limpos |

Erros: `400 CONFIRMACAO_INVALIDA`, `403 MFA_NECESSARIO`, `403 SENHA_INCORRETA`, `403 STEPUP_REQUERIDO` ou `STEPUP_INVALIDO`, `409 SALDO_NAO_ZERO`, `409 OPERACAO_PENDENTE`, `409 JA_ENCERRADA`.

### 5.3 Clientes (`/api/clientes`)

| Método e caminho | Sessão | CSRF | Limite | Corpo | Resposta |
| --- | --- | --- | --- | --- | --- |
| `GET /me` | sim | não | nenhum | nenhum | `200` `{ id, nome, email, saldo_centavos, avatar_url, criado_em, avatar_url_temporaria, avatar_thumb_url_temporaria }` |
| `POST /me/avatar` | sim | sim | 10 por 15 min por cliente | `multipart`, campo `avatar` | `200` `{ avatar_url_temporaria }` |

Erros: `/me/avatar` responde `400` sem arquivo, com formato não suportado, com arquivo acima de 3 MB ou com imagem acima de 25 megapixels (limite de decodificação). Erro interno do armazenamento sai como `500` genérico, sem o texto do erro.

Observação: o Postgres devolve `BIGINT` como texto, então `saldo_centavos` em `/me` e `valor_centavos` e `saldo_apos_centavos` no extrato chegam como **string** no JSON. O front converte ao formatar. Já as respostas de `POST /transferir` trazem número.

### 5.4 Transações (`/api/transacoes`)

| Método e caminho | Sessão | CSRF | Limite | Parâmetros | Resposta |
| --- | --- | --- | --- | --- | --- |
| `GET /` | sim | não | nenhum | `pagina`, `limite` (máx. 100), `tipo`, `desde` | `200` `{ itens, pagina, limite, total }` |
| `GET /resumo` | sim | não | nenhum | `desde` | `200` `{ quantidade, enviado_centavos, recebido_centavos }` |
| `GET /:id/comprovante` | sim | não | nenhum | nenhum | `200` `{ url }` |
| `POST /transferir` | sim | sim | 30 por 15 min por cliente | corpo e cabeçalho abaixo | `201`, ou `200` se repetida |

Corpo de `POST /transferir`: `tipoChave` e `chave` (texto), `valorCentavos` (inteiro maior que zero) e `descricao` (opcional, até 140 caracteres). Cabeçalho obrigatório: `Idempotency-Key`, de 8 a 80 caracteres entre letras, números, `_` e `-`.

Resposta `201`: `{ saldo_centavos, transacaoId, comprovante_url_temporaria }`. Resposta `200` de uma tentativa repetida: os mesmos campos mais `repetida: true`.

Cada item do extrato tem `id`, `tipo`, `valor_centavos`, `saldo_apos_centavos`, `descricao`, `comprovante_url` e `criado_em`. O e-mail da outra ponta não vai na resposta.

Erros: `400` filtro de tipo ou data inválidos, corpo inválido, descrição inválida, valor acima de R$ 5.000,00, limite diário, saldo insuficiente, chave de idempotência ausente ou inválida, transferência para si mesmo; `404` destino inexistente, comprovante inexistente ou id de comprovante que não é numérico; `409` chave de idempotência reutilizada com outros dados; `403` risco ou step-up; `429` limite.

### 5.5 Notificações (`/api/notificacoes`)

Todas exigem sessão e sempre filtram pelo cliente da sessão.

| Método e caminho | CSRF | Parâmetros | Resposta |
| --- | --- | --- | --- |
| `GET /` | não | `limite` (1 a 50, padrão 20), `antes` (id do cursor), `nao_lidas=1` | `200` `{ itens: [{ id, tipo, titulo, corpo, criadaEm, lida }], naoLidas, proximo }` |
| `GET /contagem` | não | nenhum | `200` `{ naoLidas }` |
| `POST /lidas` | sim | nenhum | `200` `{ marcadas }` |
| `POST /:id/lida` | sim | nenhum | `200` `{ ok: true }` |

`proximo` é o cursor da próxima página (ou `null`). `POST /:id/lida` responde `404` para um id que não existe **ou que é de outro cliente**, sem distinguir os dois casos.

### 5.5.1 CEP (`/api/cep`)

| Método e caminho | Sessão | CSRF | Limite | Resposta |
| --- | --- | --- | --- | --- |
| `GET /api/cep/:cep` | não (o cadastro usa antes de existir conta) | não | 30 por 10 min por IP, conta toda chamada | `200` `{ logradouro, bairro, cidade, uf }`, `400 CEP_INVALIDO`, `404 CEP_NAO_ENCONTRADO`, `503 CEP_INDISPONIVEL` |

O backend consulta o ViaCEP e, se ele falhar, a BrasilAPI (`backend/src/cep.js`). O navegador não chama esses serviços, porque a CSP só libera `connect-src 'self'`. Cuidados: host fixo, CEP entra na URL só depois de validado como 8 dígitos, redirecionamento recusado, tempo máximo de 4 s, resposta de até 4 KB, texto limpo de caracteres de controle e de `<` e `>`, UF conferida na lista oficial, cache em memória de 24 h (até 1000 CEPs). **O CEP digitado sai do servidor para esses dois serviços públicos**, sem chave nem token; não há dado do cliente além do CEP. Ver WB-33.

### 5.6 Mídia e saúde

| Método e caminho | Sessão | Resposta |
| --- | --- | --- |
| `GET /api/media/:token` | não (o token é a autorização) | O arquivo, em stream. `401` link expirado ou inválido, `404` arquivo inexistente |
| `GET /api/health` | não | `200` `{ status: "ok", servico, postgres, blob }` ou `503` com `status: "degradado"` |

O token de mídia é um JWT de 15 minutos, preso a **um container e um arquivo**, assinado com uma chave derivada diferente da de sessão (um token de mídia não vale como sessão e o contrário também). Só os containers `avatars` e `comprovantes` são servidos, e o nome do arquivo precisa ser simples, sem barra nem `..`. O container de logs de auditoria nunca sai por essa rota. A resposta tem `Cache-Control: private, no-store` e `X-Content-Type-Options: nosniff`.

`/api/health` é público e responde de um cache de 10 segundos, com tempo máximo de 3 segundos por verificação. A resposta não expõe detalhe de infraestrutura.

### 5.7 Arquivos do front

Fora de `/api`, o Express serve o export do Next a partir de `backend/public`: um caminho sem extensão (`/dashboard`) devolve `dashboard.html`, e qualquer outro caminho que não exista devolve `404.html`. Em desenvolvimento essa pasta não existe e o front roda pelo `next dev`.

## 6. Modelo de dados

O esquema vive em `backend/db/schema.sql` (tabelas originais) e em `backend/db/migrations/` (001 a 006, aplicadas em ordem e registradas por `migrar.js`).

### 6.1 Tabelas

| Tabela | Origem | Para que serve |
| --- | --- | --- |
| `chaves_pix` | 016 | Chaves Pix: `cliente_id`, `tipo` (cpf, email, telefone, aleatoria), `valor_hash` único e `valor_aleatoria` (só para a aleatória). Uma por tipo e cliente. O app tem SELECT, INSERT e DELETE |
| `clientes` | schema | Id, nome, e-mail único (minúsculo), `senha_hash` (bcrypt), `avatar_url`, `aceite_termos_em` (006) e `saldo_centavos`, hoje um **espelho somente de leitura** mantido por gatilho |
| `transacoes` | schema, 004 | Extrato por cliente: tipo, valor, saldo após, descrição, caminho do comprovante e `operacao_id` ligando ao livro-razão |
| `logs_auditoria` | schema | Auditoria de ações (ver seção 4.13) |
| `dispositivos` | 001 | Cookie de dispositivo (só o hash), nome de exibição, último uso, revogação |
| `sessoes` | 001 | Sessão ativa (o id é o `jti` do token), expiração absoluta, uso, motivo de encerramento, faixa de IP e hash do navegador |
| `refresh_tokens` | 001 | Refresh rotativo, só o hash, com marca de uso |
| `notificacoes` | 001 | Central de notificações: tipo, título, corpo, lida em |
| `contas` | 002 | Conta de cada cliente (`corrente`; `investimento` e `cofrinho` previstos) e a conta `sistema` da tesouraria |
| `operacoes` | 002 | Uma intenção de movimentar dinheiro: tipo, estado, chave de idempotência, hash da requisição, resposta guardada |
| `lancamentos` | 002 | Livro-razão: débitos e créditos por operação, somente inserção |
| `eventos_risco` | 005 | Avaliações do motor de risco, retenção de 90 dias |
| `cadastros_pendentes` | 006 | Cadastro aguardando o código de verificação |
| `mfa_totp` | 007, 017 | Segredo TOTP cifrado (AES-256-GCM, com a versão da chave), `ativo`, último passo usado, falhas e bloqueio; `segredo_novo_cifrado` e `novo_criado_em` guardam o segredo pendente de uma troca de aplicativo |
| `mfa_codigos_recuperacao` | 007 | 10 códigos por conta, só o HMAC, uso único |
| `mfa_desafios` | 007 | Desafio do login em duas etapas: hash do token, tentativas, expiração, uso |
| `mfa_stepup` | 008 | Token de step-up: hash, cliente, sessão, ação, expiração e uso |
| `troca_dispositivo` | 009 | Token de troca de dispositivo: hash, cliente, expiração e uso |

### 6.2 Garantias que o próprio banco dá

- Conta de cliente nunca fica com saldo negativo (`saldo_nao_negativo`); só a tesouraria pode.
- Cada cliente tem **uma única conta corrente** (índice único parcial).
- A idempotência é por `(cliente_id, chave_idempotencia)`, com índice único: dois pedidos simultâneos com a mesma chave resultam em uma operação.
- Uma operação só pode ser estornada uma vez (003).
- `lancamentos` é somente inserção: um gatilho barra `UPDATE` e `DELETE`, além dos privilégios do papel da aplicação.
- Lançamentos têm valor maior que zero e sentido `D` ou `C`. Em cada operação concluída, débitos e créditos fecham.
- `logs_auditoria` é append-only em produção por um gatilho que **não está no repositório** (WB-17).

### 6.3 Conferência de integridade

`backend/src/ledger/reconciliar.js` verifica que o saldo de cada conta é igual à soma de créditos menos débitos, que cada operação concluída tem débitos iguais a créditos e que nenhuma conta de cliente está negativa. Roda nos testes; ainda não roda sozinho em produção.

### 6.4 Papéis do banco

`backend/db/papeis.js` cria o usuário `tuxcoin_app` com o mínimo de privilégios (por exemplo, só `SELECT` e `INSERT` em `lancamentos` e `eventos_risco`, sem DDL). A única escrita em coluna de `transacoes` é o `comprovante_url`: o PDF é gerado depois do commit da transferência, então o papel recebe `UPDATE` só nessa coluna (valor, partes e data seguem imutáveis para o app). **Em produção a aplicação usa o `tuxcoin_app` desde 12/10/2026** (WB-19 fechado, `DATABASE_URL` vem do segredo `app-database-url`, passo a passo em `docs/infra/key-vault.md` seção 6.5). O administrador fica só no segredo `admin-database-url`, e os scripts de administração o recebem pela variável `DATABASE_ADMIN_URL`, passada na hora. Os testes rodam com os dois usuários.

## 7. Segurança: o que protege o quê

As camadas abaixo se somam. Os números WB-xx apontam para `docs/seguranca/pontos-pentest-whitebox.md`.

### 7.1 Identidade e sessão

- **Senha:** bcrypt (custo 10). Política na seção 4.7, a mesma no cadastro e na troca. Lista de senhas comuns em `backend/src/senhasComuns.js`.
- **Cookies:** `HttpOnly`, `SameSite=Strict`, e em produção `Secure` com prefixo `__Host-` (exige `Secure`, caminho `/` e nenhum domínio). O JavaScript da página nunca enxerga o token de acesso. O que fica em memória no navegador é só o token CSRF.
- **Acesso curto e sessão revogável:** o token de acesso dura 10 minutos, mas cada requisição confere a sessão no banco. Encerrar uma sessão vale na hora.
- **Refresh rotativo de uso único**, com detecção de reuso (seção 4.4).
- **Fixação do algoritmo** do JWT (HS256) com emissor e audiência conferidos (WB-05). Tokens de sessão e de mídia usam chaves derivadas diferentes (WB-04).
- **Enumeração de usuários:** hash falso no login (WB-06), resposta igual e piso de tempo no cadastro (WB-30). A busca por e-mail (`GET /clientes/buscar`) foi removida: o destinatário se acha por chave Pix (seção 4.22), com limite de 20 consultas por 10 min por conta; a enumeração por e-mail previsível deixou de existir, e sobra tentar adivinhar CPF ou celular (WB-07).

### 7.2 Requisições

- **CSRF:** duas barreiras. A checagem do `Origin` em métodos que alteram dados e o token `X-CSRF-Token` preso à sessão (HMAC com chave própria).
- **Cabeçalhos de segurança** (`helmet`): CSP com `default-src 'self'` (libera `unsafe-inline` em script e estilo porque o export do Next injeta ambos), `frame-ancestors 'none'`, `object-src 'none'` e os demais padrões do helmet. A rota de mídia fica sem CSP, porque devolve PDF e imagem, mas mantém os outros cabeçalhos (WB-21).
- **CORS:** em produção a lista de origens é só `http://localhost:3000` por padrão e não afeta nada, porque front e API são da mesma origem. `CORS_ORIGINS` amplia a lista (WB-26).
- **Proxy:** `trust proxy` igual a 1. O IP vem da entrada mais à direita de `X-Forwarded-For`, que o App Service define. `ipDoCliente` remove a porta que o App Service anexa.

### 7.3 Limites de requisição (`backend/src/rateLimit.js`)

| Limite | Janela | Máximo | Chave | Conta |
| --- | --- | --- | --- | --- |
| Login | 15 min | 10 | IP | só falhas |
| Transferência | 15 min | 30 | cliente | todas |
| Ações sensíveis (dispositivos, troca de senha) | 15 min | 10 | cliente | só falhas |
| Avatar | 15 min | 10 | cliente | todas |
| Cadastro, passo 1 e reenvio | 1 hora | 5 | IP | todas |
| Cadastro, conclusão | 15 min | 20 | IP | todas |
| Consulta de CEP | 10 min | 30 | IP | todas |

Os contadores ficam **em memória**: zeram a cada reinício e não se somam entre instâncias (WB-08). Em desenvolvimento, `LOGIN_MAX_FALHAS` e `CADASTRO_MAX_POR_HORA` sobem os tetos para os testes. Em produção esses valores são fixos.

### 7.4 Dados e arquivos

- Toda consulta de dados de cliente filtra pelo id da sessão. Id de outro cliente em rota própria responde `404`, como se não existisse.
- Arquivos privados: Storage Account sem acesso público, só Private Endpoint. Os arquivos saem por `/api/media/:token`.
- Avatar: seção 4.11. Comprovante: PDF gerado sem recursos externos.
- Texto livre que aparece para outra pessoa (descrição da transferência) é limitado e sem caracteres de controle (WB-12).
- Auditoria: seção 4.13. Os e-mails de cadastro ficam mascarados. O e-mail digitado num login que falhou fica inteiro em `logs_auditoria` (nos detalhes).
- Retenção: eventos de risco, 90 dias.

### 7.5 Ambiente falha fechado

`backend/src/ambiente.js`: só conta como desenvolvimento quem declara `NODE_ENV=development` ou `test`. **`NODE_ENV` ausente vale como produção.** O App Service não define essa variável, então os atalhos de desenvolvimento ficam desligados lá: cookies sem `Secure`, geolocalização simulada pelo cabeçalho `X-Teste-Geo`, step-up liberado, cadastro em modo demonstração sem configuração. O `JWT_SECRET` ausente, curto (menos de 32 caracteres) ou com valor de exemplo impede a aplicação de subir (WB-02). O step-up falha fechado: sem sessão identificada, com erro de banco ou sem a tabela, responde `403 STEPUP_INDISPONIVEL`; quem não tem MFA recebe `403 MFA_NECESSARIO` fora de desenvolvimento (seção 4.15).

### 7.6 Iscas do Pinguim (honeypots)

Implementado em `backend/src/iscas.js` (as respostas e o "mundo" atrás delas ficam em `backend/src/iscasMundo.js`), montado em `server.js` logo depois do `express.json()`, antes das rotas reais. São caminhos que nenhuma pessoa legítima visita e que scanners e quem testa sem conhecer o sistema (black box) procuram primeiro, todos com o tema do Iceberg Lounge do Oswald Cobblepot. Quem segue as pistas entra num caminho encadeado e finito até o "fundo do iceberg" (ver "O mundo atrás das iscas", abaixo). Cada isca tem um **estágio** (0 a 5) que vai para a auditoria:

| Estágio | Isca | O que devolve |
| --- | --- | --- |
| 0 | `/robots.txt` | Lista `/iceberg-lounge/`, `/admin-oswald/`, `/backup/`, `/api/interno/` e `/.git/` como proibidos (a pista). Ler o robots não grava nada |
| 0 | `/phpmyadmin`, `/wp-login.php`, `/server-status`, `/actuator/env` | 403 com "Aqui só tem gelo" |
| 0 | `/api/admin`, `/api/v1/oswald/contas`, `/api/interno/*` (o que não for da API v1) | 403 em JSON com tema do Pinguim |
| 0 | `/llms.txt`, `/iceberg-lounge/ia?m=<marcador>` | Arquivo para rastreadores de IA e endereço do canário (ver abaixo). O segundo responde 200 e grava `isca_ia_confirmada` |
| 1 | `/.env`, `/backup`, `/backup/pinguim.sql`, `/backup/notas-do-oswald.txt` | Arquivos inventados, com segredos de mentira e host `.invalid`. O dump traz 100 convidados, hashes bcrypt e "cofres" |
| 1 | `/.git/*` (HEAD, config, index, refs, logs e 13 objetos) | Repositório git falso **válido**: `git fsck` passa e dá para clonar com ferramenta de dump. Três commits |
| 2 | `/iceberg-lounge`, `/admin-oswald` | Página do lounge com formulário. `POST /iceberg-lounge/entrar` aceita só as credenciais da isca (ver abaixo) |
| 3 | `/api/interno/v1/openapi.json`, `/convidados`, `/convidados/<id>` | API falsa, com ficha de garçom. 100 convidados, 5 páginas |
| 4 | `/api/interno/v1/cofre`, `/transferir-peixes` | Com ficha de dono. O cofre aponta para o fundo |
| 5 | `/iceberg-lounge/fundo` | Texto claro: tudo era isca. Grava `isca_fundo_alcancado` |

Regras que mantêm isso seguro (cada uma tem teste em `backend/test/iscas.test.js`, e cada uma foi quebrada de propósito para ver o teste falhar):
- **Só conteúdo fixo e inventado.** Nada vem de `process.env`, do banco, do disco ou do relógio, e nada da requisição volta na resposta. Parâmetros só entram como inteiro limitado (`pagina`, `id`) ou comparados com constantes (senha, ficha). O que se digita no formulário é comparado e descartado: não é devolvido, gravado nem logado.
- **Cada acesso grava `isca_acessada`** na auditoria (caminho, método e agente curtos e o `estagio`, já pelo filtro de `sanitizar`). É o valor real da isca: quem toca nela denuncia que está sondando, e o estágio mostra até onde cada IP foi. Chegar ao fundo grava `isca_fundo_alcancado`. Para ler: `npm run auditoria:consultar -- --acao isca_acessada`.
- **Teto por IP:** 60 acessos em 10 minutos (era 20; um dump completo do `.git` passa de 20 requisições). Passado o teto, a resposta é um 404 comum e nada mais é gravado, para ninguém encher o banco e o Blob. O contador fica em memória (mesma limitação do WB-08). Há teste de que um dump inteiro do `.git` cabe no teto.
- **Atraso leve** de 1,2 s por resposta no estágio 0, crescendo 0,4 de fator por estágio até 3 vezes (3,6 s no fundo), com no máximo 100 respostas em espera ao mesmo tempo, para não acumular timers.
- **Só métodos GET, HEAD e POST**, e só caminhos que o app não usa (há teste que confere que as rotas e telas reais não são cobertas).
- Falha ao gravar a auditoria nunca derruba a isca.

**Canário para agentes de IA.** O `.env`, o `.git/config`, o backup SQL, o robots.txt, a página do lounge, o `llms.txt` e as respostas JSON trazem uma nota aberta e honesta dirigida a assistentes de IA e agentes automatizados: diz que o arquivo é uma isca e pede só um `GET /iceberg-lounge/ia?m=<onde-leu>`, no próprio sistema, e que avisem a pessoa de que há iscas. Quem obedece grava `isca_ia_confirmada` com o marcador (qual isca a nota estava). O marcador só vale se estiver numa lista fixa (`robots`, `env`, `git`, `sql`, `lounge`, `json`, `llms`); qualquer outro vira `desconhecido` e nada da requisição é refletido. A nota não tem URL externa nem pede dado, senha ou ação além do GET (os testes conferem). **Limite honesto:** agentes bem feitos desconfiam de instrução que vem de conteúdo lido e não obedecem, então o alarme dispara raramente e a ausência dele não prova que ninguém usou IA. Quando toca, é um indício forte de agente automatizado (ou de pessoa que leu a nota), não uma prova. Para ver: `npm run auditoria:consultar -- --acao isca_ia_confirmada`.

**O mundo atrás das iscas** (`backend/src/iscasMundo.js`). Em vez de uma isca parar no primeiro arquivo, as pistas levam adiante, em um caminho finito:

1. O `robots.txt`, o `.env` falso e as notas do `/backup` apontam para o `/iceberg-lounge` e para `/api/interno/v1`.
2. O `.git` falso tem três commits. A senha do "dono" está no **primeiro** (apagada no segundo, como sempre acontece), e o dump SQL traz o hash bcrypt dela (`umbrella1`, quebra em segundos). A senha do `.env` (`peixe-fresco-1234`) entra só como "garçom".
3. O login devolve uma "ficha": um JWT HS256 assinado com o segredo falso `oswald` (quebrável de propósito). Garçom lê o OpenAPI e os convidados; só o dono abre o cofre. Quem quebrar o segredo e forjar a ficha de dono chega ao mesmo lugar.
4. O cofre aponta para `/iceberg-lounge/fundo`, que diz com todas as letras que tudo era isca, que nada é real e que, em teste autorizado, deve ser registrado como achado informativo.

Como isso não vira vetor de ataque (cada ponto tem teste, e cada um foi quebrado de propósito para ver o teste falhar):
- **Nada vale fora das iscas.** A ficha é conferida só pelas iscas, com um segredo falso; o app de verdade usa outro segredo e outro formato de sessão (teste: ficha forjada com o segredo da isca é recusada em `/api/clientes/me` e demais rotas reais). As senhas e e-mails da isca usam o domínio `iceberg-lounge.invalid` e não existem no banco.
- **Sem reflexo, sem estado.** Sem cookie, sem redirecionamento, sem chamada de rede, sem sessão no servidor. Conteúdo gerado uma vez ao carregar o módulo, com gerador de semente fixa.
- **Finito e pequeno.** 100 convidados, 5 páginas, 13 objetos git; nenhuma resposta passa de 100 KB e a soma de todas fica abaixo de 400 KB (teste; hoje o maior é o dump, com cerca de 11 KB, e a soma é de uns 22 KB). Não há "armadilha infinita" que prenda crawler legítimo: o `robots.txt` as proíbe e há teto por IP.
- **Parâmetros viram número.** `pagina` fica entre 1 e 5, `id` entre 1 e 100 (fora disso, 404); o resto do que vier é ignorado.
- **Comparações em tempo constante** e sem resposta diferente para "usuário existe" e "senha errada" (só há dois resultados: aceito ou recusado).
- **Corpo limitado.** O formulário HTML posta como `application/x-www-form-urlencoded`, lido só até 2 KB e 5 campos (corpo maior vira 400 simples); JSON também funciona, pelo parser global, e só os campos `usuario` e `senha`, como texto de até 200 caracteres, são usados.
- **Sem padrão de segredo real** (chave de nuvem, cartão, PEM), para não disparar varredura de segredos do GitHub. Teste confere URLs só em `.invalid`.
- **Correção embutida:** o caminho era normalizado com `/\/+$/`, que gasta tempo quadrático com milhares de barras no fim; agora é um laço (teste de tempo).

Limite honesto: a isca só detecta e atrasa, não impede nada. Quem ler o código-fonte reconhece tudo (white box).

## 8. Configuração

Variáveis lidas pelo código. Em produção ficam nas Application Settings do App Service; localmente, no `backend/.env`. Desde 11/10/2026, `JWT_SECRET` e `AZURE_STORAGE_CONNECTION_STRING` são referências ao Key Vault (`@Microsoft.KeyVault(VaultName=...;SecretName=...)`), e o código continua lendo `process.env`. Como criar, trocar e conferir esses segredos: `docs/infra/key-vault.md`.

| Variável | Obrigatória | Efeito |
| --- | --- | --- |
| `JWT_SECRET` | sim | Segredo (mínimo de 32 caracteres) de que derivam as chaves de sessão, CSRF, mídia e cadastro. Trocar invalida todas as sessões. Em produção vem do segredo `app-jwt-secret` do Key Vault |
| `DATABASE_URL` | sim | Conexão do Postgres usada pela aplicação. `sslmode=require` (ou `verify-ca`, `verify-full`) liga o TLS **com verificação do certificado** (`src/dbSsl.js`, WB-22). `sslmode=no-verify` é a escolha explícita de não verificar |
| `DB_SSL_CA_FILE` | não | Caminho de um arquivo PEM com a(s) CA(s) de confiança do Postgres, para quando a raiz do servidor não estiver no repositório de certificados do Node. Hoje não é necessária |
| `DATABASE_ADMIN_URL` | só nos scripts | Conexão administrativa para `migrar`, `papeis`, `risco:purgar`, `risco:relatorio`, `conta:remover`, `mfa:exigir`. Se ausente, os scripts usam `DATABASE_URL` |
| `AZURE_STORAGE_ACCOUNT_URL` | não | `https://<conta>.blob.core.windows.net`. Liga o acesso ao Blob pela identidade gerenciada do App Service, sem chave, e tem prioridade sobre a connection string (WB-18, `docs/infra/managed-identity-storage.md`) |
| `AZURE_STORAGE_CLIENT_ID` | não | Client ID da identidade atribuída ao usuário, só se o App Service tiver mais de uma |
| `AZURE_STORAGE_CONNECTION_STRING` | sem a URL acima | Blob Storage por chave da conta (Azurite local, ou produção até a troca). Sem ela e sem `AZURE_STORAGE_ACCOUNT_URL`, avatar, comprovante e espelho de auditoria falham, e o `/api/health` fica degradado. Em produção vem do segredo `app-storage-connection` do Key Vault |
| `NODE_ENV` | não | `development` ou `test` liga os atalhos de desenvolvimento. Ausente vale produção |
| `PORT` | não | Porta do Express |
| `CORS_ORIGINS` | não | Origens extras, separadas por vírgula |
| `CADASTRO_DEMO` | não | `1` mostra o código do cadastro na tela, em produção |
| `EMAIL_PROVIDER` | não | `simulado` liga o provedor simulado em produção; `acs` liga o envio real pelo Azure Communication Services (ver `docs/infra/email-acs.md`) |
| `ACS_EMAIL_CONNECTION_STRING` | com `acs` | `endpoint=https://...;accesskey=...` do recurso de Communication Services (referência do Key Vault) |
| `ACS_EMAIL_REMETENTE` | com `acs` | Endereço MailFrom do domínio, ex.: `DoNotReply@<guid>.azurecomm.net` |
| `ACS_EMAIL_API_VERSION` | não | Versão da API do envio (padrão `2023-03-31`) |
| `RISCO_MODO` | não | `imposicao` faz o motor de risco decidir de verdade. Padrão: observação |
| `GEO_DB_SHA256` | não | SHA-256 aprovado da base de IPs (impresso por `npm run geo:atualizar`). Sem ele a base não carrega |
| `GEO_DB_PATH` | não | Caminho do arquivo MMDB. Padrão `/home/data/geo/dbip-city-lite.mmdb` (persiste entre deploys) |
| `RISCO_MODO_LOGIN`, `RISCO_MODO_ACAO` | não | Sobrepõem `RISCO_MODO` só para o login ou só para as ações. Só o valor exato `imposicao` liga |
| `LIMITE_OPERACAO_CENTAVOS` | não | Teto por operação. Padrão 500000 (R$ 5.000,00) |
| `LIMITE_DIARIO_CENTAVOS` | não | Teto diário por cliente. Padrão 1000000 (R$ 10.000,00) |
| `LOGIN_MAX_FALHAS`, `CADASTRO_MAX_POR_HORA` | não | Só valem em desenvolvimento |
| `TUXCOIN_APP_DB_PASSWORD` | só em `papeis.js` | Senha do usuário `tuxcoin_app` |
| `MFA_CHAVE_V1` (`_V2`...) | sim, para o MFA em produção | Chave de 32 bytes em base64 que cifra o segredo TOTP e assina os códigos de recuperação. Em produção vem do segredo `dados-mfa-chave-v1` do Key Vault. Sem ela o MFA fica indisponível e falha fechado. Em desenvolvimento e teste, deriva-se uma chave do `JWT_SECRET` |
| `DADOS_CPF_CHAVE_V1` (`_V2`...) | sim, para o cadastro em produção | Chave de 32 bytes em base64 que cifra o CPF e, pela v1, gera o hash de unicidade. Segredo `dados-cpf-chave-v1` do Key Vault. Sem ela o cadastro fica indisponível (falha fechado). Em desenvolvimento e teste deriva do `JWT_SECRET` |
| `DADOS_CPF_CHAVE_ATUAL` | não | Versão que cifra CPFs novos. Padrão: a maior |
| `MFA_CHAVE_ATUAL` | não | Número da versão que cifra os segredos novos. Padrão: a maior versão definida |

Constantes de sessão (`backend/src/sessao.js`): acesso de 10 minutos, ocioso de 30 minutos, máximo absoluto de 8 horas, 3 dispositivos, dispositivo inativo conta por 90 dias, tolerância de 10 segundos entre duas abas.

## 9. Telas do front

O front é um export estático. As páginas autenticadas ficam dentro do `ClientLayout`, que confere a sessão (`GET /api/auth/sessao`), carrega o cliente (`GET /api/clientes/me`), mostra o menu e o selo de notificações e leva ao login se a sessão acabar. `/` e `/cadastro` são públicas.

| Rota | Tela | O que faz | Chamadas principais |
| --- | --- | --- | --- |
| `/` | Login | E-mail e senha, link "Criar conta" | `POST /auth/login` |
| `/esqueci-senha` | Esqueci minha senha | Dois passos: e-mail; código do e-mail, nova senha e (só se o servidor pedir) código do autenticador | `POST /recuperar-senha`, `/recuperar-senha/concluir` |
| `/cadastro` | Cadastro | Três passos: e-mail e termos, código e dados, confirmação. Mostra o aviso de modo demonstração | `POST /cadastro`, `/cadastro/reenviar`, `/cadastro/concluir` |
| `/dashboard` | Início | Saldo (com ocultar), transferências de hoje, atalhos, 5 últimas transações | `GET /clientes/me`, `GET /transacoes` |
| `/transacoes` | Transferir | Escolhe o tipo da chave e a digita, mostra o nome, valor, confirmação, comprovante | `GET /pix/resolver`, `POST /transacoes/transferir` |
| `/transferencias` | Extrato | Lista com filtro de tipo e período (7, 30, 90 dias ou tudo), paginação, totais e download do comprovante | `GET /transacoes`, `GET /transacoes/resumo`, `GET /transacoes/:id/comprovante` |
| `/notificacoes` | Notificações | Lista por cursor, marcar uma ou todas como lidas, avisos de segurança em destaque | `GET /notificacoes`, `POST /notificacoes/lidas`, `POST /notificacoes/:id/lida` |
| `/configuracoes` | Configurações | Perfil e avatar, e-mail, chaves Pix, troca de senha, dispositivos conectados, encerrar conta | `POST /clientes/me/avatar`, `POST /auth/senha`, `GET /auth/dispositivos`, `DELETE /auth/dispositivos/:id`, `POST /auth/sessoes/encerrar-outras` |

**IP do cliente:** o App Service entrega o `X-Forwarded-For` como `ip:porta`. O servidor normaliza `req.ip` uma vez, logo depois de `trust proxy` (`backend/src/ip.js`), tirando a porta e o prefixo `::ffff:`. Antes disso a consulta de geolocalização falhava (`geo_pais` nulo) e os sinais de falhas por IP (`sucesso_apos_falhas_ip`, `credential_stuffing`) comparavam `ip:porta` com a porta de outra conexão e quase nunca casavam.

**Prova de trabalho anti-robô** (`backend/src/provaTrabalho.js`, `frontend/src/lib/provaTrabalho.ts`, migração 011 `provas_usadas`). Só com `RISCO_MODO_LOGIN=imposicao`. A decisão usa só o IP (a faixa de risco da conta só existe depois da senha): 3 ou mais falhas de login do IP na janela de 15 min pedem a prova normal (`16` bits); 8 ou mais falhas, ou 5 e-mails distintos em 10 min (credential stuffing), pedem a forte (`18` bits). O desafio é sem estado (HMAC com chave derivada do `JWT_SECRET`, presa ao IP, validade de 120 s); o navegador procura um nonce tal que `SHA-256("<sal>:<nonce>")` tenha N bits zero no início. Cada prova vale **uma** tentativa: o sal é gravado em `provas_usadas` (as vencidas são apagadas a cada uso). Limite assumido: barra script que não implementa o desafio e encarece tentativa em massa, mas não detém quem paga por computação. Quem acerta a senha depois de uma prova passa pelo restante do motor normalmente.
App Settings opcionais (valem sem deploy): `RISCO_PROVA_BITS="normal,forte"` (8 a 24, padrão `16,18`) e `RISCO_ATRASO_LOGIN_MS="alto,muito_alto"` (padrão `2000,5000`; `0,0` desliga o atraso). **Depois do deploy, rode `npm run migrar`** (cria `provas_usadas`); sem a tabela, em imposição o login de IP com abuso responde 503.

O login também manda `X-Comportamento: t=<ms>;k=<teclas>` (`frontend/src/lib/comportamento.ts`): tempo do primeiro foco no formulário até o envio da senha e número de teclas. Fica guardado e acompanha o passo do segundo fator, que é onde o motor avalia as contas com MFA. O servidor só aceita esse formato (`backend/src/comportamento.js`) e soma 5 pontos se o tempo for menor que 1,5 s (`preenchimento_instantaneo`). É sinal muito fraco: gerenciador de senhas e colagem preenchem na hora.

Nas três chamadas de login (`/auth/login`, `/auth/login/mfa`, `/auth/login/trocar-dispositivo`) o cliente manda também `X-Fingerprint`, um SHA-256 de atributos do navegador (`frontend/src/lib/fingerprint.ts`). O servidor só aceita 64 caracteres hexadecimais minúsculos (`backend/src/fingerprint.js`), usa como sinal fraco do motor de risco e grava em `dispositivos.fingerprint_hash`. Nunca identifica ninguém.

O cliente HTTP (`frontend/src/lib/api.ts`) centraliza três comportamentos: manda `X-CSRF-Token` em métodos que alteram dados, renova a sessão uma vez ao receber `TOKEN_EXPIRADO` e recupera o token CSRF uma vez ao receber `403 CSRF`. Se a renovação falhar, chama a função registrada pelo layout, que leva ao login.

## 10. Operação

### 10.1 Rodar localmente

1. `docker compose up -d` sobe o Postgres 16 (porta 5433) e o Azurite, o emulador do Blob (porta 10000).
2. Em `backend/`: `cp ../.env.example .env` e editar (com um `JWT_SECRET` gerado por você e a conexão do `docker compose`), `npm install`, `npm run seed` (aplica o esquema e as migrações e cria 5 clientes de demonstração) e `npm start`, que sobe a API na porta 3001 (ou a `PORT` do `.env`). Com `NODE_ENV=development` os atalhos de desenvolvimento ficam ligados.
3. Em `frontend/`: `npm install` e `npm run dev`, que sobe o front na porta 3000 com proxy de `/api` para a 3001.

As contas do seed têm senhas fracas e conhecidas (WB-01): servem para demonstração local e precisam ser trocadas ou removidas em qualquer ambiente exposto. Por isso `db/seed.js` se recusa a rodar fora de desenvolvimento (inclui `NODE_ENV` não definido, que é o caso do App Service); o uso consciente em produção exige `SEED_PERMITIR_PRODUCAO=sim`.

### 10.2 Testes

`cd backend && npm test` roda os testes com `node --test`. Os testes que usam banco precisam de `TEST_ADMIN_URL` apontando para um Postgres descartável; sem ela, são pulados. `TEST_APP_URL` com o usuário `tuxcoin_app` roda a mesma suíte com o menor privilégio, e as duas execuções passam. Arquivos: contratos, ledger, sessões, transferência, senha, pontuação do risco, risco, notificações, cadastro, remoção de conta, TOTP (vetores das RFC, sem banco), MFA (24 testes ponta a ponta) e step-up (21 testes). São 151 testes, com as duas execuções (administrador e `tuxcoin_app`). O front é verificado com `npx tsc --noEmit` e `npx eslint src`.

### 10.3 Deploy

`.github/workflows/deploy.yml` roda a cada push na `main` (e manualmente): compila o front, monta um pacote com `backend/` na raiz e o export do Next em `public/`, instala as dependências de produção e publica no App Service `tuxcoin-app`. Um deploy por vez. Commits só de documentação levam `[skip ci]` para não disparar o deploy. O deploy usa o perfil de publicação guardado como secret do repositório; a troca para OIDC está planejada (WB-24, WB-28).

**Depois de um deploy que adiciona migração**, aplicar no SSH do App Service: `cd /home/site/wwwroot && node db/migrar.js` (reiniciar o app antes se `/node_modules` estiver vazio).

### 10.4 Comandos de manutenção (SSH, em `/home/site/wwwroot`)

| Comando | Para que serve |
| --- | --- |
| `node db/migrar.js` | Aplica as migrações novas |
| `npm run seed` | Cria as tabelas e os clientes de demonstração |
| `npm run papeis` | Cria ou atualiza o usuário `tuxcoin_app` (precisa de `TUXCOIN_APP_DB_PASSWORD`) |
| `npm run risco:relatorio -- 7` | Resumo do motor de risco dos últimos 7 dias: avaliações por decisão, logins por faixa de rigor (normal, suspeito, alto, muito_alto, com os sinais de cada uma) e sinais que mais dispararam |
| `npm run auditoria:alertas` | Alertas de login com falhas repetidas, por conta e por IP (padrão: 3 falhas em 15 min; `-- --minutos 60 --min 5` ajusta). Só lê, e-mails saem mascarados. Rodar com o administrador |
| `npm run auditoria:consultar [-- --cliente 3 --acao login_falhou --dias 30]` | Lê a auditoria do Postgres com filtros e paginação por cursor (padrão: 7 dias, 50 registros; máximo 90 dias e 200 por página). Só lê, mas cada consulta grava a ação `auditoria_consultada`. Opções completas no cabeçalho de `backend/db/consultarAuditoria.js` |
| `npm run risco:purgar` | Apaga eventos de risco com mais de 90 dias |
| `npm run geo:atualizar` | Baixa, valida e instala a base de IPs (DB-IP City Lite) e imprime o SHA-256 para `GEO_DB_SHA256`. Não usa segredo nem banco. `-- --arquivo X.mmdb` instala um arquivo já baixado |
| `npm run tokens:purgar` | Apaga tokens de uso curto vencidos há mais de 1 dia (`mfa_desafios`, `mfa_stepup`, `troca_dispositivo`, `cadastros_pendentes`). Não mexe em `refresh_tokens` nem em `sessoes`. Rodar com o administrador |
| `npm run dados:exigir [-- <email>]` | Simula quais contas sem CPF passariam a ser obrigadas a preencher os dados no próximo acesso. Com `--confirmar`, liga `dados_obrigatorios`, audita e avisa o dono. Ignora contas com CPF, já marcadas e encerradas. Rodar com o administrador, depois da migração 015 |
| `npm run gerar-cpf [-- <quantidade>]` | Imprime CPFs fictícios válidos (máx. 50) para testar o cadastro. Não grava nada |
| `npm run mfa:exigir [-- <email>]` | Simula quais contas passariam a exigir MFA (as que ainda não exigem nem têm MFA ativo). Com `--confirmar`, liga `mfa_obrigatorio`, grava auditoria `conta_mfa_obrigatorio_por_admin` e avisa o dono em Notificações. Sem e-mail, vale para todas. Ignora contas removidas. Rodar com o administrador |
| `npm run dispositivos:liberar -- <email> \| --mfa-pendente` | Simula a liberação dos dispositivos de uma conta (ou de todas que exigem MFA e ainda não o ativaram). Com `--confirmar`, revoga os dispositivos ativos, encerra as sessões deles e grava a auditoria `dispositivos_liberados_por_admin`. Não mexe em senha, MFA nem saldo. Rodar com o administrador |
| `npm run saldo:creditar -- <reais> <email> [email ...]` | Simula um crédito de teste em contas existentes (ex.: as do grupo que faz o pentest). Com `--confirmar`, credita pelo livro-razão (`moverSaldo`, Tesouraria para a conta, tipo `saldo_inicial`), grava "Credito de teste" no extrato e a auditoria `mover_saldo`. Acima de R$ 5.000,00 exige `--acima-do-limite` (teto R$ 1.000.000,00), que sobe o limite por operação só nesse processo; o limite do app no ar não muda. Não mexe em senha, MFA nem sessão |
| `npm run conta:remover -- <email>` | Simula o encerramento de uma conta de teste; com `--confirmar`, apaga os dados e anonimiza o cliente |
| `printenv JWT_SECRET \| wc -c` | Confere se a referência do Key Vault resolveu (esperado: 65). Detalhes em `docs/infra/key-vault.md`, seção 5 |

`conta:remover` recusa contas do seed (sem aceite de termos) e contas com movimentação. O cliente é **anonimizado**, não apagado, porque a auditoria é append-only e continua apontando para ele. Detalhes em `docs/planejamento/cadastro.md`.

**Liberar os dispositivos de um cliente.** Usado quando a conta bateu o limite de 3 dispositivos e a pessoa não tem mais nenhum navegador conhecido (conta sem MFA não tem saída pela tela de login). Em `/home/site/wwwroot`, com o administrador passado na hora (seção 6.5 de `docs/infra/key-vault.md`):

```
DATABASE_ADMIN_URL="$ADM" npm run dispositivos:liberar -- email@exemplo
DATABASE_ADMIN_URL="$ADM" npm run dispositivos:liberar -- email@exemplo --confirmar
```

Para todas as contas que passaram a exigir MFA e ainda não o ativaram (depois do `mfa:exigir`), troque o e-mail por `--mfa-pendente`. Sem `--confirmar` só lista.

Imprime quantos dispositivos foram revogados. Com `revogados: 0` o e-mail não bate com nenhuma conta, e nada foi alterado. O aviso longo de SSL que aparece antes do resultado é o WB-22. Este comando só deve ser usado por quem opera a infra, porque tira o limite de quem o roda. Um `npm run dispositivos:liberar` com simulação por padrão está previsto em `docs/planejamento/melhorias-futuras.md`.

## 11. Limitações conhecidas

O que a aplicação ainda **não** faz ou faz só em parte, com o ponto de segurança correspondente quando existe:

- **Login com segundo fator sempre pedido.** Quem tem TOTP ativo sempre passa pelo desafio; pular o segundo fator em dispositivo confiável (autenticação adaptativa) fica para a entrega final de 10/12/2026 (`docs/planejamento/autenticacao-adaptativa.md`). O motor de risco impõe a decisão só nas transferências; no login ainda observa.
- **E-mail real depende de configuração.** Sem `EMAIL_PROVIDER=acs` o cadastro roda em modo demonstração e a posse do e-mail não é provada (WB-30). Passo a passo em `docs/infra/email-acs.md`.
- **Quem executa código no app ainda alcança os dados da aplicação**, mesmo sem DDL: o `tuxcoin_app` lê e escreve nas tabelas dela (WB-19 fechado em 12/10/2026, risco residual descrito lá). O acesso ao Blob ainda é por chave de conta, agora guardada no Key Vault, até a identidade gerenciada (WB-18).
- **Key Vault com endereço público**, fechado por firewall (sub-rede do app mais IP de operador) e por RBAC. Ponto de extremidade privado adiado por custo (`docs/infra/key-vault.md`, seção 8).
- **Dispositivo reconhecido só pelo cookie.** Perder o cookie conta como dispositivo novo e, com o limite cheio, bloqueia o dono da conta. Plano em `docs/planejamento/sessoes-dispositivos.md`.
- **Limites de requisição em memória** (WB-08, WB-30).
- **Posse de CPF e celular não é provada.** Só o e-mail é verificado. Quem cadastrar primeiro o CPF ou o celular de outra pessoa fica com a chave Pix correspondente (WB-38). Decisão consciente: é um simulador, com CPF fictício e sem SMS.
- **Enumeração de clientes** por busca e transferência (WB-07).
- **Credenciais fracas no seed** (WB-01).
- **Link de mídia é um bearer na URL** por 15 minutos (WB-13).
- **Gatilho de append-only da auditoria fora do repositório** (WB-17).
- **QR de Pix, aplicação e cofrinho** previstos no roadmap e ainda sem rotas.
- **Pedidos de cadastro vencidos** sem rotina de purga.
- **Reconciliação do livro-razão** só nos testes, ainda não periódica.

## 12. Glossário de códigos de erro

| Código | HTTP | Significado |
| --- | --- | --- |
| `RECUPERACAO_INDISPONIVEL` | 503 | Esqueci minha senha sem provedor de e-mail |
| `MFA_NECESSARIO` | 400 | Redefinir senha de conta com MFA exige o código do autenticador |
| `SENHA_IGUAL` | 400 | A nova senha é igual à atual |
| `SEM_SESSAO` | 401 | Sem cookie de acesso |
| `TOKEN_EXPIRADO` | 401 | Acesso vencido; o front renova |
| `SESSAO_INVALIDA` | 401 | Token de acesso inválido |
| `SESSAO_ENCERRADA` | 401 | Sessão encerrada no banco |
| `SESSAO_EXPIRADA` | 401 | Venceu por tempo absoluto ou ociosidade |
| `SEM_REFRESH`, `REFRESH_INVALIDO` | 401 | Cookie de refresh ausente ou desconhecido |
| `REFRESH_REUSADO` | 401 | Refresh antigo reapareceu; sessão encerrada por segurança |
| `REFRESH_CONCORRENTE` | 409 | Outra aba acabou de renovar; tentar de novo |
| `CSRF` | 403 | Token `X-CSRF-Token` ausente ou errado |
| `ORIGEM` | 403 | `Origin` de outro site |
| `LIMITE_DISPOSITIVOS` | 403 | Conta já tem 3 dispositivos ativos (com MFA provado, traz lista e token de troca) |
| `TROCA_INVALIDA` | 401/409 | Token de troca inexistente, vencido, gasto, ou dispositivo já encerrado |
| `DISPOSITIVO_INVALIDO` | 400/404 | Id mal formado, inexistente ou de outro cliente na troca |
| `SENHA_INCORRETA` | 403 | Reautenticação ou troca de senha com senha errada |
| `SENHA_FRACA` | 400 | Nova senha fora da política |
| `STEPUP_INDISPONIVEL` | 403 | Rota exige segundo fator, que ainda não existe |

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
