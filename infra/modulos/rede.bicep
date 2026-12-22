// Rede do TuxCoin: a VNet rg-tuxcoin-vnet com as três sub-redes e o NSG da
// sub-rede dos Private Endpoints.
//
// A VNet cresceu em três blocos /24, um por vez, conforme cada recurso
// privado entrou (Postgres, depois Storage, depois a saída do App Service).
// Por isso o espaço de endereços é uma lista de três /24 e não um /16.
//
// As sub-redes ficam declaradas dentro da VNet, e não como recursos filhos
// separados: num deploy incremental, uma VNet declarada sem as sub-redes
// tentaria apagá-las.

param local string
param tags object

@description('Nome da VNet.')
param nomeVnet string = 'rg-tuxcoin-vnet'

@description('Nome do NSG da sub-rede private-endpoints.')
param nomeNsgPrivateEndpoints string = 'nsg-tuxcoin-private-endpoints'

var faixaPostgres = '10.0.0.0/24'
var faixaPrivateEndpoints = '10.0.1.0/24'
var faixaSaidaApp = '10.0.2.0/24'

// Só o App Service entra no Private Endpoint do Storage. A regra 4000 existe
// porque a padrão AllowVnetInBound (65000) deixaria qualquer sub-rede da VNet,
// inclusive a do Postgres, chegar ao endpoint.
resource nsgPrivateEndpoints 'Microsoft.Network/networkSecurityGroups@2024-05-01' = {
  name: nomeNsgPrivateEndpoints
  location: local
  tags: tags
  properties: {
    securityRules: [
      {
        name: 'allow-appservice-https'
        properties: {
          priority: 100
          direction: 'Inbound'
          access: 'Allow'
          protocol: 'Tcp'
          sourceAddressPrefix: faixaSaidaApp
          sourcePortRange: '*'
          destinationAddressPrefix: faixaPrivateEndpoints
          destinationPortRange: '443'
        }
      }
      {
        name: 'deny-all-inbound'
        properties: {
          priority: 4000
          direction: 'Inbound'
          access: 'Deny'
          protocol: '*'
          sourceAddressPrefix: '*'
          sourcePortRange: '*'
          destinationAddressPrefix: '*'
          destinationPortRange: '*'
        }
      }
    ]
  }
}

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: nomeVnet
  location: local
  tags: tags
  properties: {
    addressSpace: {
      addressPrefixes: [
        faixaPostgres
        faixaPrivateEndpoints
        faixaSaidaApp
      ]
    }
    subnets: [
      {
        // Delegada ao Postgres Flexible Server. Sem NSG ainda (WB-20).
        name: 'default'
        properties: {
          addressPrefix: faixaPostgres
          delegations: [
            {
              name: 'postgres'
              properties: {
                serviceName: 'Microsoft.DBforPostgreSQL/flexibleServers'
              }
            }
          ]
        }
      }
      {
        // Private Endpoint do Blob. A política de rede do endpoint precisa
        // estar ligada, senão o Private Endpoint ignora o NSG.
        name: 'private-endpoints'
        properties: {
          addressPrefix: faixaPrivateEndpoints
          privateEndpointNetworkPolicies: 'Enabled'
          networkSecurityGroup: {
            id: nsgPrivateEndpoints.id
          }
        }
      }
      {
        // Saída do App Service (integração de VNet). O ponto de extremidade
        // de serviço do Key Vault é o que deixa o firewall do cofre
        // reconhecer o tráfego do app. Sem NSG ainda (WB-20).
        name: 'app-service-outbound'
        properties: {
          addressPrefix: faixaSaidaApp
          delegations: [
            {
              name: 'appservice'
              properties: {
                serviceName: 'Microsoft.Web/serverFarms'
              }
            }
          ]
          serviceEndpoints: [
            {
              service: 'Microsoft.KeyVault'
            }
          ]
        }
      }
    ]
  }
}

output vnetId string = vnet.id
output subnetPostgresId string = resourceId('Microsoft.Network/virtualNetworks/subnets', vnet.name, 'default')
output subnetPrivateEndpointsId string = resourceId('Microsoft.Network/virtualNetworks/subnets', vnet.name, 'private-endpoints')
output subnetSaidaAppId string = resourceId('Microsoft.Network/virtualNetworks/subnets', vnet.name, 'app-service-outbound')
