// App Service tuxcoin-app: Express (/api) e o front estático do Next no mesmo
// host, Node 24 em Linux, plano B1. O B1 é o menor plano com integração de
// VNet, que é o que deixa o app alcançar o Postgres e o Storage privados.
//
// Toda a saída do app passa pela sub-rede app-service-outbound ("rotear
// tudo"). Sem isso, o tráfego para o Key Vault sairia por um IP público que o
// firewall do cofre não conhece.

param local string
param tags object

param nomePlano string = 'ASP-rgtuxcoin'
param nomeApp string = 'tuxcoin-app'

param subnetSaidaAppId string

@description('Always On. Ficava desligado em produção.')
param sempreLigado bool = false

@description('Gerencia as Application Settings por aqui. ATENÇÃO: o deploy de appsettings substitui a lista inteira; qualquer variável que não estiver em configuracoes some. Fica false: as variáveis vão à mão, depois do deploy (docs/infra/iac-bicep.md).')
param gerenciarConfiguracoes bool = false

@description('Application Settings, quando gerenciarConfiguracoes for true. Segredos entram só como referência ao Key Vault, nunca o valor.')
param configuracoes object = {}

resource plano 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: nomePlano
  location: local
  tags: tags
  kind: 'linux'
  sku: {
    name: 'B1'
    tier: 'Basic'
    capacity: 1
  }
  properties: {
    reserved: true
  }
}

resource app 'Microsoft.Web/sites@2024-04-01' = {
  name: nomeApp
  location: local
  tags: tags
  kind: 'app,linux'
  identity: {
    // A identidade do sistema lê os segredos do cofre (referências
    // @Microsoft.KeyVault) e, depois do WB-18, acessa o Blob sem chave.
    type: 'SystemAssigned'
  }
  properties: {
    serverFarmId: plano.id
    httpsOnly: true
    clientAffinityEnabled: false
    virtualNetworkSubnetId: subnetSaidaAppId
    keyVaultReferenceIdentity: 'SystemAssigned'
    siteConfig: {
      linuxFxVersion: 'NODE|24-lts'
      appCommandLine: ''
      alwaysOn: sempreLigado
      vnetRouteAllEnabled: true
      ftpsState: 'Disabled'
      minTlsVersion: '1.2'
      scmMinTlsVersion: '1.2'
      http20Enabled: true
      remoteDebuggingEnabled: false
    }
  }
}

// Autenticação básica do FTP e do SCM (Kudu) desligada. O deploy é por OIDC,
// sem perfil de publicação nem senha guardada no GitHub.
resource semFtp 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2024-04-01' = {
  parent: app
  name: 'ftp'
  properties: {
    allow: false
  }
}

resource semScm 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2024-04-01' = {
  parent: app
  name: 'scm'
  properties: {
    allow: false
  }
}

resource appSettings 'Microsoft.Web/sites/config@2024-04-01' = if (gerenciarConfiguracoes) {
  parent: app
  name: 'appsettings'
  properties: configuracoes
}

output appId string = app.id
output nomeApp string = app.name
output principalId string = app.identity.principalId
output hostPadrao string = app.properties.defaultHostName
