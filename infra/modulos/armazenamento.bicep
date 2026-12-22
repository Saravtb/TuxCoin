// Storage tuxcoinstorage: avatares, comprovantes em PDF e o espelho da
// auditoria. Sem acesso público; o app chega pelo Private Endpoint
// pep-tuxcoinstorage-blob, na sub-rede private-endpoints.
//
// O navegador nunca fala com o Blob: avatar e comprovante passam pelo backend,
// em /api/media/:token. O app entra pela identidade gerenciada, com um papel
// por container (modulos/acessos.bicep), sem chave da conta.

param local string
param tags object

param nomeConta string = 'tuxcoinstorage'

@description('Acesso por chave da conta. Desligado: o app acessa o Blob pela identidade gerenciada (WB-18). Só volta a true se o app voltar a usar connection string.')
param permitirChaveDaConta bool = false

param subnetPrivateEndpointsId string
param vnetId string

var containers = [
  'avatars'
  'comprovantes'
  'logs-auditoria'
]

resource conta 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: nomeConta
  location: local
  tags: tags
  kind: 'StorageV2'
  sku: {
    name: 'Standard_LRS'
  }
  properties: {
    accessTier: 'Hot'
    publicNetworkAccess: 'Disabled'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: permitirChaveDaConta
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowCrossTenantReplication: false
    networkAcls: {
      defaultAction: 'Deny'
      // Era assim em produção. Com o acesso público desligado, a exceção
      // só vale para serviços confiáveis do Azure com identidade própria.
      bypass: 'AzureServices'
    }
    encryption: {
      // Criptografia de infraestrutura (dupla camada). Só pode ser escolhida
      // na criação da conta; mudar aqui num recurso existente falha.
      requireInfrastructureEncryption: true
      keySource: 'Microsoft.Storage'
      services: {
        blob: {
          enabled: true
          keyType: 'Account'
        }
        file: {
          enabled: true
          keyType: 'Account'
        }
      }
    }
  }
}

resource servicoBlob 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: conta
  name: 'default'
  properties: {
    deleteRetentionPolicy: {
      enabled: true
      days: 7
    }
    containerDeleteRetentionPolicy: {
      enabled: true
      days: 7
    }
  }
}

resource container 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = [for nome in containers: {
  parent: servicoBlob
  name: nome
  properties: {
    publicAccess: 'None'
  }
}]

// DNS privado: dentro da VNet, tuxcoinstorage.blob.core.windows.net resolve
// para o IP do Private Endpoint, não para o endereço público.
resource zonaDnsBlob 'Microsoft.Network/privateDnsZones@2024-06-01' = {
  name: 'privatelink.blob.${environment().suffixes.storage}'
  location: 'global'
  tags: tags
}

resource linkZonaDnsBlob 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = {
  parent: zonaDnsBlob
  name: 'link-rg-tuxcoin-vnet'
  location: 'global'
  properties: {
    registrationEnabled: false
    virtualNetwork: {
      id: vnetId
    }
  }
}

resource privateEndpoint 'Microsoft.Network/privateEndpoints@2024-05-01' = {
  name: 'pep-${nomeConta}-blob'
  location: local
  tags: tags
  properties: {
    subnet: {
      id: subnetPrivateEndpointsId
    }
    privateLinkServiceConnections: [
      {
        name: 'pep-${nomeConta}-blob'
        properties: {
          privateLinkServiceId: conta.id
          groupIds: [
            'blob'
          ]
        }
      }
    ]
  }
}

resource grupoDnsEndpoint 'Microsoft.Network/privateEndpoints/privateDnsZoneGroups@2024-05-01' = {
  parent: privateEndpoint
  name: 'default'
  properties: {
    privateDnsZoneConfigs: [
      {
        name: 'privatelink-blob'
        properties: {
          privateDnsZoneId: zonaDnsBlob.id
        }
      }
    ]
  }
}

output contaId string = conta.id
output nomeConta string = conta.name
output urlBlob string = conta.properties.primaryEndpoints.blob
