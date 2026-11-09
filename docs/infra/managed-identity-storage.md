<sub>[Documentação](../README.md) / Infra</sub>

# Identidade gerenciada no Storage (WB-18)

> Como trocar o acesso do app ao Blob Storage da **chave da conta** para a
> **identidade gerenciada** do App Service, e depois desligar a chave. Fecha a
> parte principal do WB-18 (`docs/seguranca/pontos-pentest-whitebox.md`).

> [!IMPORTANT]
> Os valores de chaves e segredos nunca entram neste documento.

## 1. Por que

Hoje o app lê `AZURE_STORAGE_CONNECTION_STRING`, que carrega a chave da conta
`tuxcoinstorage`. Essa chave dá controle total do Storage, ignora o RBAC por
container da matriz de acesso e aparece resolvida no `printenv` do console SSH
e do Kudu. Com a identidade gerenciada:

- não existe segredo nenhum para vazar: o App Service pede um token ao Azure
  na hora, e o token vale minutos;
- o que o app pode fazer passa a ser definido por papel RBAC, por container;
- dá para desligar o acesso por chave na conta inteira.

## 2. O que o código já faz

Desde a branch `feat/managed-identity-storage`, `backend/src/blob.js` escolhe a
autenticação pelas variáveis:

| Variável | Efeito |
|---|---|
| `AZURE_STORAGE_ACCOUNT_URL` | `https://tuxcoinstorage.blob.core.windows.net`. Liga a identidade gerenciada. Tem prioridade sobre a connection string |
| `AZURE_STORAGE_CLIENT_ID` | opcional. Só se o App Service tiver mais de uma identidade **atribuída ao usuário**; com a identidade do sistema, deixe vazia |
| `AZURE_STORAGE_CONNECTION_STRING` | chave da conta. Continua valendo para o Azurite local e para produção até a troca |

Em produção (`NODE_ENV` ausente) o código usa **só** a identidade gerenciada
(`ManagedIdentityCredential`). Em desenvolvimento usa `DefaultAzureCredential`,
que aceita `az login`; com o Azurite, continue usando a connection string.

Ao subir, o log do App Service mostra uma destas linhas:

```
Blob Storage: autenticacao por identidade gerenciada.
Blob Storage: autenticacao por chave da conta.
```

O deploy deste código **não muda nada sozinho**: enquanto
`AZURE_STORAGE_ACCOUNT_URL` não existir, o app segue com a chave.

## 3. Passo a passo no Azure

Quem faz: alguém com permissão de atribuir papéis no `tuxcoinstorage`
(Proprietário ou Administrador de Acesso do Usuário). Faça numa janela
combinada, porque os passos 3.4 e 3.6 reiniciam o app.

### 3.1 Ligar a identidade do App Service

1. Portal → **App Services** → `tuxcoin-app` → **Identidade**.
2. Aba **Atribuída pelo sistema** → Status **Ativado** → **Salvar**.
3. Anote o **ID do objeto (principal)** que aparece.

### 3.2 Dar o papel no Storage, container por container

A identidade é da aplicação, não de uma pessoa, e entra à parte da matriz
dos 5 operadores. Para manter o privilégio mínimo, o papel vai em cada
container, não na conta inteira.

Para cada container: `avatars`, `comprovantes` e `logs-auditoria`:

1. **Contas de armazenamento** → `tuxcoinstorage` → **Contêineres** → abra o
   container → **Controle de acesso (IAM)** → **Adicionar atribuição de função**.
2. Função: **Colaborador de Dados do Blob de Armazenamento**
   (Storage Blob Data Contributor).
3. Atribuir acesso a: **Identidade gerenciada** → **App Service** →
   `tuxcoin-app`.
4. **Revisar + atribuir**.

O app precisa de escrita nos três: avatar e comprovante sobem arquivo, e o
espelho de auditoria acrescenta linhas no `logs-auditoria`.

A atribuição de papel pode levar até uns 10 minutos para valer.

### 3.3 Conferir a rede

Nada muda: o tráfego continua pela VNet Integration e pelo Private Endpoint.
O token da identidade vem do endpoint interno do App Service, que não passa
pelo firewall do Storage.

### 3.4 Trocar a variável

1. `tuxcoin-app` → **Variáveis de ambiente** (Configuration) → **Configurações
   de aplicativo**.
2. **Adicionar** `AZURE_STORAGE_ACCOUNT_URL` =
   `https://tuxcoinstorage.blob.core.windows.net`.
3. **Ainda não apague** `AZURE_STORAGE_CONNECTION_STRING`: se algo falhar, é
   só remover a variável nova para voltar (seção 5).
4. **Aplicar**. O app reinicia.

### 3.5 Testar

1. Log de inicialização (**Fluxo de log**): deve aparecer
   `Blob Storage: autenticacao por identidade gerenciada.` e o aviso de que as
   duas variáveis estão definidas.
2. `GET /api/health` → `"blob": "ok"`.
3. No app: trocar a foto do perfil (sobe e mostra a miniatura), fazer uma
   transferência e baixar o comprovante, e conferir se surgiu linha nova no
   `logs-auditoria` do dia.

Se `blob` vier `erro`: espere a atribuição de papel propagar e reinicie. Se
continuar, confira o papel nos três containers (3.2).

### 3.6 Remover a chave

Depois que o 3.5 passar:

1. Apague a configuração `AZURE_STORAGE_CONNECTION_STRING` do App Service e
   aplique. Teste de novo o 3.5 (o aviso de duas variáveis some).
2. `tuxcoinstorage` → **Configuração** → **Permitir acesso à chave da conta de
   armazenamento** → **Desabilitado** → **Salvar**. A partir daqui, nenhuma
   chave ou SAS assinada por chave funciona mais.
3. Key Vault `kv-tuxcoin-sv01`: desabilite o segredo `app-storage-connection`
   (não precisa apagar; fica a versão antiga como histórico).
4. Rotacione as duas chaves da conta (**Chaves de acesso** → **Girar chave**),
   para a chave que já ficou exposta não valer nem se o acesso por chave for
   religado por engano.

## 4. Desenvolvimento local

Nada muda para quem usa o Azurite: mantenha
`AZURE_STORAGE_CONNECTION_STRING` no `backend/.env` e não defina
`AZURE_STORAGE_ACCOUNT_URL`. O Azurite não aceita Entra ID.

## 5. Voltar atrás

- **Antes do 3.6**: remova `AZURE_STORAGE_ACCOUNT_URL` e aplique. O app volta
  para a chave na hora.
- **Depois do 3.6**: religue o acesso por chave na conta, gere a connection
  string com a chave nova, grave no segredo `app-storage-connection`, reative a
  referência `AZURE_STORAGE_CONNECTION_STRING` e remova
  `AZURE_STORAGE_ACCOUNT_URL`.

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
