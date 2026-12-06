// Quem acessa o quê: as atribuições de papel do projeto, cada uma no menor
// escopo que resolve. É a matriz de docs/projeto/matriz-acesso.md em código.
//
// Pessoas entram pelo objectId no Entra ID. objectId vazio pula a pessoa, para
// o template validar sem ninguém preencher identificador de colega.
//
// Os nomes das atribuições são determinísticos (guid de escopo, pessoa e
// papel). As atribuições feitas no Portal têm nomes aleatórios, então aplicar
// este módulo sobre elas dá RoleAssignmentExists: ver "Adoção" em
// docs/infra/iac-bicep.md.

param nomeApp string
param principalIdApp string
param nomeCofre string
param nomeConta string
param nomeServidorBanco string

@description('Liga o acesso do app ao Blob por identidade gerenciada (WB-18): papel por container, não na conta inteira.')
param storagePorIdentidade bool = false

@description('objectId de cada pessoa no Entra ID. Vazio pula.')
param equipe object = {
  sara: ''
  giovanni: ''
  yasmin: ''
  luiz: ''
  laura: ''
}

// IDs fixos dos papéis internos do Azure.
var papel = {
  contribuidor: 'b24988ac-6180-42a0-ab88-20f7382dd24c'
  contribuidorSite: 'de139f84-1756-47ae-9be6-808fbbe84772'
  usuarioSegredosCofre: '4633458b-17de-408a-b874-0445c86b69e6'
  responsavelSegredosCofre: 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'
  colaboradorDadosBlob: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
  leitorDadosBlob: '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1'
}

resource app 'Microsoft.Web/sites@2024-04-01' existing = {
  name: nomeApp
}

resource cofre 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: nomeCofre
}

resource banco 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' existing = {
  name: nomeServidorBanco
}

resource conta 'Microsoft.Storage/storageAccounts@2023-05-01' existing = {
  name: nomeConta
}

resource servicoBlob 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' existing = {
  parent: conta
  name: 'default'
}

resource containerAvatars 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' existing = {
  parent: servicoBlob
  name: 'avatars'
}

resource containerComprovantes 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' existing = {
  parent: servicoBlob
  name: 'comprovantes'
}

resource containerLogs 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' existing = {
  parent: servicoBlob
  name: 'logs-auditoria'
}

// ---------- A aplicação ----------

// O app só lê segredos. Quem cria e troca é a operadora do cofre.
resource appLeSegredos 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(cofre.id, principalIdApp, papel.usuarioSegredosCofre)
  scope: cofre
  properties: {
    principalId: principalIdApp
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', papel.usuarioSegredosCofre)
  }
}

// WB-18: um papel por container, para o app nunca ganhar a conta inteira.
resource appBlobAvatars 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (storagePorIdentidade) {
  name: guid(containerAvatars.id, principalIdApp, papel.colaboradorDadosBlob)
  scope: containerAvatars
  properties: {
    principalId: principalIdApp
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', papel.colaboradorDadosBlob)
  }
}

resource appBlobComprovantes 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (storagePorIdentidade) {
  name: guid(containerComprovantes.id, principalIdApp, papel.colaboradorDadosBlob)
  scope: containerComprovantes
  properties: {
    principalId: principalIdApp
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', papel.colaboradorDadosBlob)
  }
}

resource appBlobLogs 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (storagePorIdentidade) {
  name: guid(containerLogs.id, principalIdApp, papel.colaboradorDadosBlob)
  scope: containerLogs
  properties: {
    principalId: principalIdApp
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', papel.colaboradorDadosBlob)
  }
}

// ---------- A equipe (matriz-acesso.md) ----------

// Sara: cria e troca segredos. Owner e Contributor não leem segredo, porque
// isso é plano de dados.
resource saraSegredos 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(equipe.sara)) {
  name: guid(cofre.id, equipe.sara, papel.responsavelSegredosCofre)
  scope: cofre
  properties: {
    principalId: equipe.sara
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', papel.responsavelSegredosCofre)
  }
}

// Giovanni: deploy e configuração do app, só nele.
resource giovanniApp 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(equipe.giovanni)) {
  name: guid(app.id, equipe.giovanni, papel.contribuidorSite)
  scope: app
  properties: {
    principalId: equipe.giovanni
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', papel.contribuidorSite)
  }
}

// Yasmin: o servidor do banco, só ele.
resource yasminBanco 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(equipe.yasmin)) {
  name: guid(banco.id, equipe.yasmin, papel.contribuidor)
  scope: banco
  properties: {
    principalId: equipe.yasmin
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', papel.contribuidor)
  }
}

// Luiz: grava e lê comprovantes e avatares, por container.
resource luizAvatars 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(equipe.luiz)) {
  name: guid(containerAvatars.id, equipe.luiz, papel.colaboradorDadosBlob)
  scope: containerAvatars
  properties: {
    principalId: equipe.luiz
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', papel.colaboradorDadosBlob)
  }
}

resource luizComprovantes 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(equipe.luiz)) {
  name: guid(containerComprovantes.id, equipe.luiz, papel.colaboradorDadosBlob)
  scope: containerComprovantes
  properties: {
    principalId: equipe.luiz
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', papel.colaboradorDadosBlob)
  }
}

// Laura: só lê a auditoria. Mesmo recurso que o Luiz, outro escopo e outro
// papel.
resource lauraLogs 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(equipe.laura)) {
  name: guid(containerLogs.id, equipe.laura, papel.leitorDadosBlob)
  scope: containerLogs
  properties: {
    principalId: equipe.laura
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', papel.leitorDadosBlob)
  }
}
