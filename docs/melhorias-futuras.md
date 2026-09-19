# Melhorias futuras — um checklist por pessoa

Ideias de evolução do projeto, organizadas pela mesma divisão de
responsabilidade da `matriz-acesso.md` (cada um mexe principalmente na
própria área, mas nada aqui é obrigatório pro aceite da sprint — é lista
de próximos passos, não pendência). Alguns itens já estavam registrados
como "deferred" em `docs/divisao-equipe.md`; outros são ideias novas.

Prioridade sugerida: os itens marcados **(segurança)** valem mais a pena
antes do pentest; o resto é melhoria de produto/qualidade, pode vir depois.

## Sara — infra geral

- [ ] **(segurança)** Adicionar NSG (Network Security Group) na sub-rede
      `private-endpoints`, filtrando explicitamente quem pode falar com o
      Private Endpoint do Storage (já planejado, só falta executar).
- [ ] **(segurança)** Revisar se dá pra também colocar o Postgres atrás de
      Managed Identity/Entra ID em vez de senha, já que a autenticação
      Entra ID foi habilitada no servidor mas a app ainda usa
      usuário/senha na `DATABASE_URL`.
- [ ] Configurar um alerta de orçamento no Azure (Cost Management) pra
      avisar antes de estourar o crédito de estudante.
- [ ] Desenhar um diagrama da arquitetura (VNet, sub-redes, Private
      Endpoint, App Service) pra colocar na doc — ajuda muito na hora de
      apresentar/defender o projeto.
- [ ] Documentar um plano de disaster recovery simples: se o App Service
      cair, quanto tempo leva pra recriar tudo do zero seguindo a doc?

## Giovanni — App Service / API

- [ ] Configurar CI/CD via GitHub Actions (ficou desabilitado de
      propósito no provisionamento inicial) — automatiza o deploy a cada
      push, mas cuidado: isso cria um secret novo (Publish Profile) pra
      proteger.
- [ ] Adicionar Application Insights (monitoramento) no App Service, pra
      ter métricas de erro/latência sem precisar ficar lendo log bruto no
      Kudu.
- [ ] Endpoint de health check (`/api/health`) já existe — dá pra
      melhorar retornando também o status da conexão com o Postgres e o
      Blob Storage, não só "ok" fixo.
- [ ] **(segurança)** Revisar rate limiting: hoje só o upload de avatar
      tem limite (10/15min). Vale considerar rate limit também no login
      (evitar força bruta) e na transferência.
- [ ] Paginação no extrato (`GET /api/transacoes`) — hoje devolve tudo de
      uma vez; com muitas transações isso cresce sem limite.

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
      4 passos já detalhado em `docs/divisao-equipe.md`) — tira a
      dependência da connection string com chave de conta.
- [ ] Lifecycle policy no container `avatars`: hoje um avatar antigo fica
      pra sempre no Storage mesmo depois de trocado (`src/blob.js` não
      apaga o anterior ao subir um novo) — ou implementa a limpeza no
      código, ou configura uma regra de ciclo de vida no Azure.
- [ ] Gerar uma miniatura (thumbnail) do avatar além da imagem original,
      pra não carregar o arquivo grande toda vez que só precisa do ícone
      pequeno no cabeçalho.
- [ ] Melhorar o layout do comprovante em PDF (`src/comprovante.js`) —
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
      cliente?).

## Time inteiro — antes do pentest

- [ ] **(segurança)** Trocar as credenciais de seed (`tuxcoin123` igual
      pra todo mundo) por senhas fortes e distintas — já registrado como
      aviso em `docs/divisao-equipe.md`.
- [ ] **(segurança)** Avaliar MFA nos logins dos clientes, se der tempo.
- [ ] Cada um criar e manter o próprio `docs/diario-<nome>.md`.

## Transversais — não são de uma pessoa só

Itens que cruzam mais de uma área (código + infra), então cabe ao time
decidir quem puxa cada um.

### Segurança da API

- [ ] **(segurança)** CORS está totalmente aberto (`app.use(cors())` em
      `server.js`, sem restringir origem) — qualquer site consegue chamar
      a API do navegador de alguém. Restringir pro domínio real do
      `tuxcoin-app` (`cors({ origin: 'https://tuxcoin-app...' })`).
- [ ] **(segurança)** Adicionar `helmet` (`npm install helmet`) —
      configura de uma vez vários headers HTTP de segurança
      (`X-Content-Type-Options`, `X-Frame-Options` etc.) que hoje faltam.
- [ ] **(segurança)** Não existe bloqueio de conta após várias tentativas
      de senha erradas — abre espaço pra força bruta no login. Rate limit
      (como o que já existe no upload de avatar) ou lockout temporário
      resolveriam.
- [ ] **(segurança)** O JWT não tem revogação: se um token vazar, ele
      continua válido até expirar (8h) mesmo que a senha seja trocada
      depois. Pra um projeto que vai ser pentestado, é um achado bem
      provável — vale pelo menos documentar essa limitação conhecida, se
      não der tempo de implementar uma blocklist/versão de token.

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
      rodar `npm audit` manualmente.

### Dados pessoais / LGPD (exercício válido mesmo sendo simulado)

- [ ] Pensar em por quanto tempo os dados dos "clientes" ficam guardados,
      se faria sentido ter um endpoint de exclusão de conta, e se os logs
      de auditoria guardam dado sensível demais (ex: IP completo pra
      sempre) sem necessidade.

### Produto / UX (mais cosmético)

- [ ] Responsividade mobile do front — hoje é bem simples, sem nenhum
      ajuste pra tela pequena.
- [ ] Mensagens de erro mais amigáveis pro cliente final, em vez de texto
      cru vindo direto da API.
