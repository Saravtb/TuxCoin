// PostgreSQL Flexible Server tuxcoin-db, com acesso privado (integração de
// VNet) e sem endereço público. O guia original mandava abrir o firewall para
// 0.0.0.0-255.255.255.255; foi recusado no primeiro dia.
//
// A zona de DNS privado é a que o Portal criou junto com o servidor. O app
// resolve o nome do servidor por ela, de dentro da VNet.

param local string
param tags object

param nomeServidor string = 'tuxcoin-db'

@description('Versão principal do PostgreSQL. A de produção era a 18 (conferida no export de 22/12/2026).')
param versao string = '18'

@description('Usuário administrador do Postgres (usado só em migrações e scripts; o app usa tuxcoin_app, sem DDL).')
param usuarioAdmin string = 'tuxcoinadmin'

@secure()
@description('Senha do administrador. Obrigatória ao criar o servidor. Num servidor que já existe, vazia não mexe na senha atual.')
param senhaAdmin string = ''

@description('Administrador Entra ID do Postgres. objectId vazio pula a atribuição.')
param adminEntra object = {
  objectId: ''
  nome: ''
  tipo: 'User'
}

param subnetId string
param vnetId string

@description('Nome da zona de DNS privado do servidor, como o Portal criou.')
param nomeZonaDns string = '${nomeServidor}.private.postgres.database.azure.com'

resource zonaDns 'Microsoft.Network/privateDnsZones@2024-06-01' = {
  name: nomeZonaDns
  location: 'global'
  tags: tags
}

resource linkZonaDns 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = {
  parent: zonaDns
  name: 'link-rg-tuxcoin-vnet'
  location: 'global'
  properties: {
    registrationEnabled: false
    virtualNetwork: {
      id: vnetId
    }
  }
}

resource servidor 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: nomeServidor
  location: local
  tags: tags
  sku: {
    name: 'Standard_B1ms'
    tier: 'Burstable'
  }
  properties: {
    version: versao
    administratorLogin: usuarioAdmin
    administratorLoginPassword: empty(senhaAdmin) ? null : senhaAdmin
    storage: {
      storageSizeGB: 32
      autoGrow: 'Disabled'
    }
    backup: {
      backupRetentionDays: 14
      geoRedundantBackup: 'Disabled'
    }
    highAvailability: {
      mode: 'Disabled'
    }
    network: {
      publicNetworkAccess: 'Disabled'
      delegatedSubnetResourceId: subnetId
      privateDnsZoneArmResourceId: zonaDns.id
    }
    authConfig: {
      activeDirectoryAuth: 'Enabled'
      passwordAuth: 'Enabled'
      tenantId: tenant().tenantId
    }
  }
  dependsOn: [
    linkZonaDns
  ]
}

// O banco da aplicação. As tabelas vêm de `npm run migrar`, e o usuário
// tuxcoin_app, de `npm run papeis`: são objetos de dentro do Postgres.
resource bancoApp 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: servidor
  name: 'tuxcoin'
  properties: {
    charset: 'UTF8'
    collation: 'en_US.utf8'
  }
}

resource adminEntraId 'Microsoft.DBforPostgreSQL/flexibleServers/administrators@2024-08-01' = if (!empty(adminEntra.objectId)) {
  parent: servidor
  name: empty(adminEntra.objectId) ? 'nenhum' : adminEntra.objectId
  properties: {
    principalName: adminEntra.nome
    principalType: adminEntra.tipo
    tenantId: tenant().tenantId
  }
}

output servidorId string = servidor.id
output fqdn string = servidor.properties.fullyQualifiedDomainName
