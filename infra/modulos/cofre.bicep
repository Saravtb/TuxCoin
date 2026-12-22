// Key Vault kv-tuxcoin-sv01. Modelo de permissão RBAC, proteção contra limpeza
// e firewall que só aceita a sub-rede do app. O endereço é público, fechado
// por firewall e por papel: o ponto de extremidade privado foi adiado por
// custo (docs/projeto/custo-estimado.md).
//
// Este módulo cria o cofre, não os segredos. Valor de segredo não entra em
// template, em repositório nem em chat (docs/infra/key-vault.md).

param local string
param tags object

param nomeCofre string = 'kv-tuxcoin-sv01'

param subnetSaidaAppId string

@description('IPs de operador liberados no firewall. Fica vazio: um IP entra só enquanto alguém mexe no cofre e sai depois (docs/infra/key-vault.md, seção 6.1).')
param ipsOperadores array = []

resource cofre 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: nomeCofre
  location: local
  tags: tags
  properties: {
    tenantId: tenant().tenantId
    sku: {
      family: 'A'
      name: 'standard'
    }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
    enablePurgeProtection: true
    enabledForDeployment: false
    enabledForTemplateDeployment: false
    enabledForDiskEncryption: false
    publicNetworkAccess: 'Enabled'
    networkAcls: {
      defaultAction: 'Deny'
      // Serviços confiáveis da Microsoft não passam pelo firewall.
      bypass: 'None'
      virtualNetworkRules: [
        {
          id: subnetSaidaAppId
          ignoreMissingVnetServiceEndpoint: false
        }
      ]
      ipRules: [for ip in ipsOperadores: {
        value: ip
      }]
    }
  }
}

output cofreId string = cofre.id
output nomeCofre string = cofre.name
output uri string = cofre.properties.vaultUri
