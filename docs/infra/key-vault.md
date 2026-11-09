<sub>[Documentação](../README.md) / Infra</sub>

# Key Vault do TuxCoin

> Como o cofre de segredos foi montado, o que está dentro dele, como o app o lê,
> como mexer nele no dia a dia e o que ele ainda não resolve. Montado em
> 11/10/2026. Atualizado em 12/10/2026 com a troca do banco do app.

> [!IMPORTANT]
> Os valores dos segredos nunca entram neste documento, nem no chat, nem no
> repositório.

## 1. O que existe

| Item | Valor |
|---|---|
| Cofre | `kv-tuxcoin-sv01` |
| Grupo de recursos e região | `rg-tuxcoin`, Brazil South |
| Camada | Standard |
| Modelo de permissão | Azure RBAC (não "política de acesso") |
| Proteções | exclusão reversível e proteção contra limpeza, retenção de 90 dias |
| Acesso de recurso (VMs, modelos, disco) | tudo desabilitado |

O nome do cofre fica preso por 90 dias se ele for excluído, por causa da
proteção contra limpeza.

## 2. Rede

O cofre tem endereço público, mas o firewall dele só aceita a sub-rede do app
e, por pouco tempo, o IP de quem está mexendo.

| Item | Configuração |
|---|---|
| Acesso público | só de redes virtuais e endereços IP específicos |
| Rede virtual permitida | `rg-tuxcoin-vnet`, sub-rede `app-service-outbound` (10.0.2.0/24), com o ponto de extremidade de serviço do `Microsoft.KeyVault` |
| Serviços Microsoft confiáveis | não ignoram o firewall |
| Ponto de extremidade privado | não existe (ver seção 8) |
| IP de operadores | só enquanto alguém trabalha no cofre, depois remover |

Do lado do app (`tuxcoin-app`, Configurações > Rede):

- Integração de rede virtual conectada a `rg-tuxcoin-vnet` / `app-service-outbound`.
- "Tráfego de saída da internet" (rotear tudo) ligado. Sem isso o tráfego para o
  cofre sai por um IP que o firewall do cofre não conhece.
- Os três itens de "Roteamento de configuração" (imagem de contêiner,
  armazenamento de conteúdo, backup) ficam desligados.

Custo: rede virtual, integração e ponto de extremidade de serviço não têm
cobrança. O cofre cobra por operação, em valor desprezível para este uso.

## 3. Identidade e papéis

| Quem | Papel (nome no Portal em português) | Nome em inglês | Escopo |
|---|---|---|---|
| Sara | Responsável pelos Segredos do Cofre de Chaves | Key Vault Secrets Officer | o cofre |
| `tuxcoin-app` (identidade gerenciada atribuída pelo sistema) | Usuário de Segredos do Cofre de Chaves | Key Vault Secrets User | o cofre |

O app só lê. Quem escreve é a pessoa que cuida dos segredos.

Papéis maiores, como Administrador do Cofre de Chaves, existem mas não foram
usados: cobrem também chaves e certificados, que ainda não temos.

## 4. Segredos

| Nome no cofre | Variável do app | Situação |
|---|---|---|
| `app-jwt-secret` | `JWT_SECRET` | em uso. Valor novo gerado em 11/10/2026 (48 bytes aleatórios em base64), não reaproveitou o antigo |
| `app-storage-connection` | `AZURE_STORAGE_CONNECTION_STRING` | em uso. Copiada das App Settings |
| `admin-database-url` | nenhuma (o app não lê) | em uso, de forma manual. Conexão do usuário administrador do Postgres (`tuxcoinadmin`), usada em migrações e scripts. Senha trocada em 12/10/2026 (seção 6.6) |
| `app-database-url` | `DATABASE_URL` | em uso desde 12/10/2026. Usuário `tuxcoin_app`, sem DDL (WB-19 fechado). Passo a passo na seção 6.5 |
| `dados-mfa-chave-v1` | `MFA_CHAVE_V1` | em uso desde 12/10/2026 (seção 6.7). 32 bytes aleatórios em base64, gerados no console SSH do app e colados pelo Portal. Cifra o segredo TOTP e assina os códigos de recuperação |
| chave de cifra do CPF | a definir | ainda não criado. Entra com o cadastro completo (4.1) |

Convenção de nomes: só letras, números e hífen. Prefixo `app-` para o que o
aplicativo lê no dia a dia, `dados-` para chaves de cifra e `admin-` para
credenciais que só uma pessoa usa (o app não as lê). Isso facilita separar em
outro cofre no futuro.

Nenhum segredo tem data de validade ainda. A validade só vale a pena depois que
existir um processo de rotação e um alerta, porque um segredo vencido sem
aviso derruba o app.

## 5. Como o app lê os segredos

Nas Application Settings do `tuxcoin-app`, o valor da variável é uma referência
no lugar do segredo:

```
@Microsoft.KeyVault(VaultName=kv-tuxcoin-sv01;SecretName=app-jwt-secret)
@Microsoft.KeyVault(VaultName=kv-tuxcoin-sv01;SecretName=app-storage-connection)
```

Sem versão na referência, o app usa sempre a versão mais recente do segredo.
O App Service atualiza as referências sozinho em até cerca de um dia. Para
valer na hora, reinicie o app.

O código não mudou: ele continua lendo `process.env.JWT_SECRET` e
`process.env.AZURE_STORAGE_CONNECTION_STRING`.

### Conferir se a referência resolveu

O Portal costuma mostrar "não pode confirmar o status" quando o cofre tem
firewall. Isso não indica erro. Conferir no console SSH do app, sem mostrar o
valor:

```
printenv AZURE_STORAGE_CONNECTION_STRING | cut -c1-12   # esperado: DefaultEndpo
printenv JWT_SECRET | wc -c                             # esperado: 65 (64 caracteres e a quebra de linha)
```

Se aparecer `@Microsoft.Ke` ou um número perto de 80, a referência não
resolveu e o app está vendo o texto dela. Causas, em ordem de probabilidade:
a função do app ainda propagando (esperar alguns minutos e reiniciar), a
integração de rede desligada ou sem "rotear tudo", ou o ponto de extremidade
de serviço ainda não ativo na sub-rede.

Também conferir `/api/health` (não pode ficar degradado) e entrar de novo.

## 6. Como mexer no cofre (manutenção)

### 6.1 Liberar o seu IP para criar ou trocar um segredo

O Proprietário (Owner) do Azure gerencia o cofre, mas **não lê nem escreve
segredos**: isso é plano de dados e exige o papel de Responsável pelos
Segredos. E o firewall vale para todo mundo, inclusive o dono.

1. Cofre > Configurações > Em Rede > Firewalls e redes virtuais.
2. Apagar qualquer IP antigo da lista.
3. Clicar em **Adicionar o endereço IP do cliente**. Ele preenche o IP público
   que o Azure enxerga. Não digitar nada à mão. Endereços 192.168.x.x, 10.x.x.x
   ou 172.16 a 31.x.x são da rede local e não funcionam.
4. **Aplicar** e esperar cerca de um minuto.
5. Fazer o que precisava em Objetos > Segredos.
6. **Remover o IP** e aplicar de novo. IP de casa ou de escola é reaproveitado
   por outras pessoas, e um IP esquecido deixa o cofre aberto para quem o
   receber depois.

Sintoma de IP errado ou ausente: a lista de segredos mostra "O firewall está
ativado e o endereço IP do cliente não está autorizado a acessar esse cofre de
chaves". Redes que trocam de IP a cada acesso (escola, empresa) falham de vez
em quando. Preferir uma rede estável ao mexer no cofre.

### 6.2 Criar um segredo

1. Gerar o valor fora do chat. No Windows, no PowerShell:
   ```
   $b = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)
   ```
   ou, no console SSH do app, `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"`.
2. Cofre > Objetos > Segredos > Gerar/importar. Nome, valor, sem datas,
   Habilitado: Sim.
3. Na variável do app, colocar a referência da seção 5 e aplicar (o app
   reinicia).
4. Conferir como na seção 5.

### 6.3 Trocar (rotacionar) um segredo

Criar uma **nova versão** do mesmo segredo (Segredos > o nome > Nova versão).
Como a referência não fixa versão, o app passa a usar a nova depois de
reiniciar. A versão antiga continua guardada e pode ser desabilitada.

Efeitos por segredo:

- `app-jwt-secret`: todas as sessões caem e os códigos de cadastro pendentes
  deixam de valer. Todo mundo faz login de novo.
- `app-storage-connection`: ao trocar a chave da conta de armazenamento, gerar
  a nova chave primeiro, atualizar o segredo e só então invalidar a antiga.

### 6.4 Dar acesso a outra pessoa ou ao app

Sempre pelo **IAM do cofre** (topo da página `kv-tuxcoin-sv01 | IAM`), nunca
pelo IAM do App Service ou da assinatura. Nesses escopos o Azure só lista as
funções que se aplicam a eles, e as funções de segredo do Key Vault não
aparecem.

Para o app: Atribuir acesso a "Identidade gerenciada", tipo "Serviço de
Aplicativo", `tuxcoin-app`, função **Usuário de Segredos do Cofre de Chaves**.
Também dá para ir por `tuxcoin-app` > Identidade > Atribuições de função do
Azure e escolher o escopo "Cofre de Chaves".

Pegadinha da busca: a lista de funções traduz os nomes. Buscar por "Segredos".
A de leitura é "Usuário de Segredos do Cofre de Chaves". A de escrita é
"Responsável pelos Segredos do Cofre de Chaves".

### 6.5 Trocar o banco do app para o usuário `tuxcoin_app` (WB-19)

Feito em 12/10/2026. O passo a passo fica aqui para refazer o usuário ou
trocar a senha dele. Antes, o app conectava com o administrador do Postgres,
que cria e apaga tabelas. Agora usa o `tuxcoin_app`, sem DDL, e a credencial do
administrador saiu das App Settings.

Se rodar `npm run migrar` sem passar o administrador, o script avisa com
clareza ("esta conexão não é de administrador") em vez de só mostrar
`permission denied`. Também avisa quando a URL colada não é uma conexão Postgres
(sinal de que várias linhas foram coladas de uma vez: cole uma por vez). Esses
avisos nunca imprimem a URL nem a senha.

Pré-requisito: o deploy com o `papeis.js` atual precisa estar no ar (o console
SSH roda o código que está lá). Todos os comandos rodam no console SSH do app.
Ele abre em `/home`, então sempre começar com `cd /home/site/wwwroot`. Senhas e
URLs não vão para o chat nem para print.

1. **Guardar o administrador atual (também é a reversão).** Copiar o valor
   atual de `DATABASE_URL` e criar o segredo `admin-database-url` com ele
   (seção 6.2, com o IP liberado, seção 6.1).
2. **Gerar a senha, criar ou atualizar o usuário e imprimir a URL pronta**
   numa só execução, para não montar a URL na mão:
   ```
   cd /home/site/wwwroot
   export TUXCOIN_APP_DB_PASSWORD=$(node -e "console.log(require('crypto').randomBytes(24).toString('hex'))")
   npm run papeis 2>&1 | grep -i "pronto\|erro\|denied\|atributos"
   node -e 'const u=new URL(process.env.DATABASE_URL);u.username="tuxcoin_app";u.password=process.env.TUXCOIN_APP_DB_PASSWORD;console.log(u.toString())'
   unset TUXCOIN_APP_DB_PASSWORD
   ```
   Esperado: `Usuario tuxcoin_app pronto (criado)` ou `(atualizado)`, e uma
   linha `postgresql://tuxcoin_app:...`. Copiar essa linha na hora, sem print.
   Se a senha se perder, repetir este passo: gera outra e atualiza o usuário.
3. **Criar o segredo `app-database-url`** (ou nova versão, se já existir)
   com a linha impressa.
4. **Testar a URL do segredo antes de trocar.** O `read -s` não mostra o que
   foi colado:
   ```
   read -s -p "URL do app-database-url: " NOVA; echo
   node -e 'const {Pool}=require("pg");const p=new Pool({connectionString:process.argv[1],ssl:{rejectUnauthorized:false}});(async()=>{console.log((await p.query("select current_user")).rows[0]);try{await p.query("create table zz_teste(a int)");console.log("ERRO: criou tabela")}catch(e){console.log("DDL negado:",e.message)}await p.end()})()' "$NOVA" 2>&1 | grep -v -i "warning\|libpq\|prepare\|sslmode\|trace-warnings\|^$"
   unset NOVA
   ```
   Esperado: `current_user: 'tuxcoin_app'` e `DDL negado: permission denied...`.
   Se aparecer `ERRO: criou tabela`, ou `current_user` for `tuxcoinadmin`, a
   URL do segredo é a do administrador: corrigir antes de seguir, e apagar a
   `zz_teste` com o administrador.
5. **Trocar a variável**: em `tuxcoin-app` > Variáveis de ambiente, colocar em
   `DATABASE_URL`
   ```
   @Microsoft.KeyVault(VaultName=kv-tuxcoin-sv01;SecretName=app-database-url)
   ```
   e aplicar (o app reinicia).
6. **Conferir**: `printenv DATABASE_URL | cut -c1-24` deve mostrar
   `postgresql://tuxcoin_app`. Depois `/api/health`, login, uma transferência
   (o comprovante PDF precisa abrir) e as notificações. Conferido em
   12/10/2026.
7. **Se algo quebrar**: voltar o valor do segredo `admin-database-url` para
   `DATABASE_URL` (texto simples, só enquanto investiga), aplicar e anotar a
   mensagem de erro.

Depois da troca, scripts administrativos (`migrar`, `risco:purgar`,
`risco:relatorio`, `conta:remover`) precisam do administrador passado na hora,
já que `DATABASE_URL` agora é o `tuxcoin_app`:

```
read -s -p "URL do admin-database-url: " ADM; echo
DATABASE_ADMIN_URL="$ADM" npm run migrar
unset ADM
```

Não gravar `DATABASE_ADMIN_URL` nas App Settings: o objetivo é o app não ter
essa credencial no ambiente dele. Comandos que só mexem em tabelas onde o
`tuxcoin_app` já tem permissão (como liberar dispositivos, seção 10.4 de
`docs/referencia/aplicacao.md`) continuam funcionando com o `DATABASE_URL`.

Tropeços da troca, para não repetir:

- O console SSH abre em `/home`. Sem o `cd`, o `npm` não acha o `package.json`.
- `<url>` e `<senha>` nos comandos são marcadores. Colar o texto literal gera
  erro de endereço (`ENOTFOUND base`).
- Se a URL colada no teste for a do administrador, o teste cria a tabela
  `zz_teste` de verdade. Por isso a saída mostra o `current_user`: conferir
  antes de confiar no resultado.
- `ALTER ROLE` com `NOSUPERUSER` falha no Azure (`permission denied to alter
  role`), porque ninguém é superusuário lá. Corrigido no `papeis.js` (PR #29).
  O papel já existia no banco, e o administrador tem direito de administrá-lo.
- O `tuxcoin_app` precisava de `UPDATE` na coluna `transacoes.comprovante_url`
  (PR #28), senão as transferências ficariam sem comprovante.
- Redefinir a senha do administrador não exige reiniciar o servidor.
- A senha do administrador apareceu num print durante o teste. Foi trocada
  depois (seção 6.6). Regra: nunca mandar print com URL de conexão.

### 6.6 Trocar a senha do administrador do Postgres

O app não usa essa senha desde a seção 6.5, então trocá-la não derruba nada.

1. Portal: servidor `tuxcoin-db` > Visão geral > **Redefinir senha**. Usar
   uma senha longa. Anotar antes de salvar.
2. Montar a URL nova e testar numa só execução (o host e o banco vêm do
   `DATABASE_URL`; o programa codifica caracteres especiais sozinho):
   ```
   cd /home/site/wwwroot
   read -s -p "Senha nova do admin do Postgres: " PW; echo
   ADM_PW="$PW" node -e 'const u=new URL(process.env.DATABASE_URL);u.username="tuxcoinadmin";u.password=process.env.ADM_PW;const url=u.toString();const {Pool}=require("pg");const p=new Pool({connectionString:url,ssl:{rejectUnauthorized:false}});p.query("select current_user").then(r=>{console.log("OK",r.rows[0]);console.log(url)}).catch(e=>console.log("FALHOU:",e.message)).finally(()=>p.end())' 2>&1 | grep -v -i "warning\|libpq\|prepare\|sslmode=\|trace-warnings\|^$"
   unset PW
   ```
3. Se der `OK`, criar uma nova versão do `admin-database-url` com a linha
   impressa. Se der `FALHOU`, a senha digitada não é a do Portal: redefinir de
   novo e repetir.
4. Remover o IP do operador do firewall do cofre (seção 6.1).

Feito em 12/10/2026.

### 6.8 Criar a chave do CPF (`dados-cpf-chave-v1`)

Mesmo procedimento da 6.7, com outro valor (**nunca reutilizar a chave do MFA**).

1. No console SSH do `tuxcoin-app`: `node -e 'console.log(require("crypto").randomBytes(32).toString("base64"))'`. Copiar a linha inteira, inclusive o `=` final.
2. Key Vault > Segredos > Gerar/Importar, nome `dados-cpf-chave-v1`, colar o valor. Fechar a aba do SSH. Sem print dessa tela.
3. App Service > Variáveis de ambiente > `DADOS_CPF_CHAVE_V1` = `@Microsoft.KeyVault(VaultName=kv-tuxcoin-sv01;SecretName=dados-cpf-chave-v1)`. Aplicar (reinicia).
4. Em um console SSH **novo**: `node -e 'console.log(Buffer.from(process.env.DADOS_CPF_CHAVE_V1,"base64").length)'` deve dar `32`.

> [!CAUTION]
> **A v1 nunca sai do cofre:** o hash que garante um CPF por conta deriva dela. Rotação da cifra: criar `dados-cpf-chave-v2`, adicionar `DADOS_CPF_CHAVE_V2` (e `DADOS_CPF_CHAVE_ATUAL=2` se quiser); CPFs novos usam a v2 e os antigos continuam abrindo com a v1. **Perder a chave** = não conseguir mais ler os CPFs (o cadastro e o login continuam funcionando; o CPF só seria lido por tela futura).

### 6.7 Criar a chave do MFA (`dados-mfa-chave-v1`)

Sem esta chave, o app sobe, mas o segundo fator fica indisponível: quem já o tem ativo não consegue entrar (falha fechado, `503 MFA_INDISPONIVEL`) e ninguém consegue ativá-lo.

1. Liberar o seu IP no cofre (seção 6.1).
2. Gerar e gravar sem mostrar o valor. **Com `az` (Cloud Shell ou outro terminal):**
   ```
   az keyvault secret set --vault-name kv-tuxcoin-sv01 --name dados-mfa-chave-v1 \
     --value "$(openssl rand -base64 32)" --query id -o tsv
   ```
   O comando imprime só o endereço do segredo. **Não anotar o valor em lugar nenhum**: o cofre é a única cópia, e é isso que se quer.

   **Sem acesso ao Cloud Shell (foi o caso em 12/10/2026):** abrir o console SSH do `tuxcoin-app` e rodar `node -e 'console.log(require("crypto").randomBytes(32).toString("base64"))'`. Copiar a linha inteira, **inclusive o `=` final**, e colar no Portal em Key Vault > Segredos > Gerar/Importar, com o nome `dados-mfa-chave-v1`. Fechar a aba do SSH em seguida. Sem print dessa tela.
3. App Service > Variáveis de ambiente > adicionar `MFA_CHAVE_V1` com o valor `@Microsoft.KeyVault(VaultName=kv-tuxcoin-sv01;SecretName=dados-mfa-chave-v1)`. Aplicar (reinicia o app).
4. Conferir no SSH sem imprimir o valor: `node -e 'console.log(Buffer.from(process.env.MFA_CHAVE_V1,"base64").length)'` deve dar `32`.
5. Remover o IP do operador do firewall do cofre.

Tropeços de 12/10/2026, para não repetir:
- `undefined` na conferência: o console SSH tinha sido aberto antes de a variável existir. O ambiente de um console não se atualiza; abrir um novo (e o comando com `||""` imprime `0` em vez de erro).
- Na migração, o que foi colado em `ADM` era o **identificador** do segredo (`https://kv-...vault.azure.net/secrets/...`), não o **valor**. O `migrar` tentou conectar no cofre pela porta 5432 e deu `ETIMEDOUT`. Para evitar isso, montar a URL a partir da senha do administrador, como na seção 6.6, em vez de copiar do cofre.

**Perder ou apagar esta chave inutiliza todos os segredos TOTP já cadastrados** (as pessoas teriam de refazer o cadastro, e os códigos de recuperação também deixam de valer). O cofre tem proteção contra exclusão e recuperação de itens apagados; conferir que está ligada.

**Rotação:** criar `dados-mfa-chave-v2` com outro valor, adicionar `MFA_CHAVE_V2` e, se quiser, `MFA_CHAVE_ATUAL=2`. Segredos novos passam a ser cifrados com a v2 e os antigos continuam abrindo com a v1. Só remover a v1 depois de recifrar tudo (script ainda não existe) ou de aceitar o recadastro.

## 7. O que a referência resolve e o que não resolve

Resolve:

- O valor deixa de ficar escrito em texto nas Application Settings e no
  repositório de quem configura.
- O `JWT_SECRET` foi trocado por um valor novo, porque o antigo passou por
  texto nas configurações.
- Há registro de quem leu e mudou segredos, se ligarmos os logs de diagnóstico
  do cofre (pendente).

Não resolve:

- Quem abre o console SSH do app, o Kudu, ou executa código no app enxerga o
  valor já resolvido. O `printenv` mostra isso. A referência esconde o segredo
  da lista de configurações, não do processo que o usa.
- A string de conexão do Blob continua sendo uma chave de conta, com poder
  total sobre o armazenamento. O ganho real vem da identidade gerenciada no
  Storage (WB-18), que elimina a chave.
- O `admin-database-url` guarda a credencial do administrador do Postgres. Quem
  tiver papel de leitura de segredos no cofre a lê, por isso o cofre e as contas
  com papel nele precisam de MFA (seção 8).

## 8. Limitações conhecidas

- **O cofre tem endereço público**, fechado por firewall e por RBAC. Só quem
  sai pela sub-rede do app, ou por um IP liberado, chega nele. Não é o mesmo
  que estar fora da internet.
- **Ponto de extremidade privado** deixaria o cofre sem endereço público.
  Custa por volta de US$ 7 a 8 por mês, mais tráfego, e pede zona de DNS
  privado. Adiado por custo. Revisar junto com a decisão do doc de custo.
- **Conta com papel no cofre sem MFA** é o caminho mais provável para um
  vazamento. Quem tem papel de dados deve entrar no Azure com MFA.
- **Sem logs de diagnóstico** ligados no cofre, não há trilha de quem leu cada
  segredo.
- **IP de operador** muda com a rede e precisa ser readicionado a cada sessão
  de trabalho (seção 6.1).
- **Sem rotação nem validade** definidas.

### 8.0 Papéis no cofre (15/10/2026)

- Atribuições diretas: operadora (Responsável pelos Segredos do Cofre de Chaves) e `tuxcoin-app` (Usuário de Segredos, identidade gerenciada).
- Herdadas: Proprietário da assinatura (operadora) e Administrador de Acesso do Usuário no escopo Raiz (tenant da escola). Exceção temporária de Proprietário no `rg-tuxcoin` para quatro integrantes, prevista até 16/10/2026 (WB-32).
- Firewall: sem IP de operador, só a sub-rede `app-service-outbound`; serviços confiáveis da Microsoft desmarcados.

### 8.1 Logs e alerta (15/10/2026)

- Configuração de diagnóstico `diag-kv-auditoria` no cofre: categoria **Audit Logs**, destino workspace `log-tuxcoin` (Brazil South, `rg-tuxcoin`). Os eventos caem na tabela `AzureDiagnostics`.
- Regra de alerta `alerta-kv-acesso-recusado` (Monitor > Alertas, pesquisa de log, a cada 15 minutos, gravidade 2, custo estimado de US$ 0,50 por mês). Consulta: `httpStatusCode_d >= 400`, sem o `Authentication` com 401, que o Key Vault devolve de propósito no primeiro contato de qualquer cliente. Aviso por e-mail pelo grupo de ação `ag-tuxcoin-seguranca` (só e-mail, sem SMS).
- Ainda não existe o alerta de leitura de segredo por identidade inesperada: falta observar `SecretGet` do app (identidade gerenciada) para separar o app da operadora.

## 9. Próximos passos

Feito em 12/10/2026: `DATABASE_URL` no usuário `tuxcoin_app` (WB-19 fechado)
e senha do administrador trocada.

1. Identidade gerenciada no Storage e remoção da chave de conta (WB-18).
2. Ligar logs de diagnóstico do cofre e um alerta de leitura anormal.
3. Definir validade e rotina de rotação dos segredos.
4. Criar a chave de cifra do CPF (`dados-cpf-chave-v1`, seção 6.8) **antes** de subir o cadastro com dados pessoais; sem ela o cadastro fica fechado. A `dados-mfa-chave-v1` (seção 6.7) já existe.
5. Exigir MFA nas contas com papel de dados.
6. Reavaliar o ponto de extremidade privado.

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
