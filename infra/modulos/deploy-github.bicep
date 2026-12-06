// Identidade do deploy pelo GitHub Actions, sem senha guardada.
//
// O GitHub apresenta um token OIDC de curta duração; o Azure confere emissor,
// repositório e branch contra a credencial federada e devolve um token da
// identidade id-tuxcoin-github-deploy. Foi usada identidade gerenciada
// atribuída ao usuário, e não registro de aplicativo, porque o tenant da
// escola não deixa criar registro de aplicativo.
//
// A identidade só pode publicar no tuxcoin-app (Contribuidor do Site no
// próprio app), nada mais no grupo de recursos.

param local string
param tags object

param nomeIdentidade string = 'id-tuxcoin-github-deploy'
param nomeApp string

@description('Repositório no formato dono/nome.')
param repositorio string = 'Saravtb/TuxCoin'

@description('Só esta branch consegue o token.')
param branch string = 'main'

@description('Cria a atribuição de papel. As do Portal têm nome aleatório; ver "Adoção" em docs/infra/iac-bicep.md.')
param criarAtribuicao bool = false

var papelContribuidorSite = 'de139f84-1756-47ae-9be6-808fbbe84772'

resource identidade 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: nomeIdentidade
  location: local
  tags: tags
}

resource credencialFederada 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2023-01-31' = {
  parent: identidade
  name: 'github-deploy-${branch}'
  properties: {
    issuer: 'https://token.actions.githubusercontent.com'
    subject: 'repo:${repositorio}:ref:refs/heads/${branch}'
    audiences: [
      'api://AzureADTokenExchange'
    ]
  }
}

resource app 'Microsoft.Web/sites@2024-04-01' existing = {
  name: nomeApp
}

resource podePublicar 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (criarAtribuicao) {
  name: guid(app.id, identidade.id, papelContribuidorSite)
  scope: app
  properties: {
    principalId: identidade.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', papelContribuidorSite)
  }
}

// Vão para os secrets AZURE_CLIENT_ID e AZURE_TENANT_ID do repositório. São
// identificadores, não senhas.
output clientId string = identidade.properties.clientId
output tenantId string = identidade.properties.tenantId
