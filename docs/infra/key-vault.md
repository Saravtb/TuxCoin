# Key Vault do TuxCoin

Como o cofre de segredos foi montado, o que está dentro dele, como o app o lê,
como mexer nele no dia a dia e o que ele ainda não resolve. Montado em
11/10/2026.

Os valores dos segredos nunca entram neste documento, nem no chat, nem no
repositório.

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
| `admin-database-url` | nenhuma (o app não lê) | ainda não criado. Guarda a conexão do usuário administrador do banco, para migrações e scripts, e serve de reversão na troca da seção 6.5 |
| `app-database-url` | `DATABASE_URL` | ainda não criado. Entra na troca para o usuário `tuxcoin_app` (WB-19), passo a passo na seção 6.5 |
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

Hoje o app conecta com o usuário administrador do Postgres, que cria e apaga
tabelas. Depois desta troca, o app usa o `tuxcoin_app`, sem DDL, e o administrador
sai das App Settings.

**Antes de começar**: o PR com a permissão de `comprovante_url` (coluna de
`transacoes`) precisa estar mesclado e o deploy concluído. Sem isso o
`tuxcoin_app` não consegue gravar o link do comprovante, e as transferências
ficam sem PDF. O console SSH roda o código que está no ar.

Valores como senha e URL não vão para o chat. Os comandos abaixo usam
`<senha>` e `<url>` como lugares a preencher.

1. **Guardar o administrador atual (também é a reversão).** Copiar o valor
   atual de `DATABASE_URL` nas App Settings e criar o segredo
   `admin-database-url` com ele, como na seção 6.2 (liberar o IP antes, seção
   6.1, e removê-lo no fim).
2. **Gerar a senha do novo usuário** (console SSH do app, pasta
   `/home/site/wwwroot`). Hexadecimal não precisa de escape dentro da URL:
   ```
   node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
   ```
   Copiar a saída.
3. **Criar o usuário** (mesmo console). Sem `DATABASE_ADMIN_URL`, o script
   usa a `DATABASE_URL` atual, que ainda é a do administrador:
   ```
   TUXCOIN_APP_DB_PASSWORD='<senha>' npm run papeis
   ```
   Esperado: `Usuario tuxcoin_app pronto (criado).` ou `(atualizado)`, se o
   usuário já existia. Nos dois casos a senha passa a ser a nova. O script
   roda numa transação: se falhar, nada fica pela metade.
4. **Criar o segredo `app-database-url`**: a mesma URL do administrador,
   trocando só o usuário por `tuxcoin_app` e a senha pela do passo 2, e
   mantendo `?sslmode=require` no final. Sem isso o app deixa de usar SSL.
5. **Testar a URL nova antes de trocar** (console SSH). Deve mostrar o
   usuário e negar a criação de tabela:
   ```
   node -e 'const {Pool}=require("pg");const p=new Pool({connectionString:process.argv[1],ssl:{rejectUnauthorized:false}});(async()=>{console.log((await p.query("select current_user")).rows[0]);try{await p.query("create table zz_teste(a int)");console.log("ERRO: criou tabela")}catch(e){console.log("DDL negado:",e.message)}await p.end()})()' '<url>'
   ```
   Esperado: `current_user: 'tuxcoin_app'` e `DDL negado: permission denied...`.
   Se aparecer `ERRO: criou tabela`, parar e não seguir.
6. **Trocar a variável**: em `tuxcoin-app` > Variáveis de ambiente, colocar em
   `DATABASE_URL` a referência
   ```
   @Microsoft.KeyVault(VaultName=kv-tuxcoin-sv01;SecretName=app-database-url)
   ```
   e aplicar (o app reinicia).
7. **Conferir**: no console SSH, `printenv DATABASE_URL | cut -c1-24` deve
   mostrar `postgresql://tuxcoin_app`. Depois `/api/health`, login, uma
   transferência (confirmar que o comprovante PDF abre), uma notificação lida
   e um cadastro de teste, se o demo estiver ligado.
8. **Se algo quebrar**: voltar o valor do segredo `admin-database-url` para
   `DATABASE_URL` (texto simples, temporariamente), aplicar, e me contar a
   mensagem do erro.

Depois da troca, scripts administrativos (`migrar`, `risco:purgar`,
`risco:relatorio`, `conta:remover`) precisam do administrador passado na hora,
já que `DATABASE_URL` agora é o `tuxcoin_app`:

```
DATABASE_ADMIN_URL='<valor do segredo admin-database-url>' npm run migrar
```

Não gravar `DATABASE_ADMIN_URL` nas App Settings: o objetivo é o app não ter
essa credencial no ambiente dele.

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
- O `DATABASE_URL` ainda está em texto nas App Settings e ainda usa o usuário
  administrador (WB-19).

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

## 9. Próximos passos

1. Trocar `DATABASE_URL` para o usuário `tuxcoin_app` (fecha o WB-19), pelo
   passo a passo da seção 6.5.
2. Identidade gerenciada no Storage e remoção da chave de conta (WB-18).
3. Ligar logs de diagnóstico do cofre e um alerta de leitura anormal.
4. Definir validade e rotina de rotação dos segredos.
5. Criar a chave de cifra do CPF quando o cadastro completo for implementado.
6. Exigir MFA nas contas com papel de dados.
7. Reavaliar o ponto de extremidade privado.
