// E-mail real pelo Azure Communication Services: o código de verificação do
// cadastro, a recuperação de senha e os avisos de segurança.
//
// Domínio gerenciado pelo Azure (<guid>.azurecomm.net), sem domínio próprio.
// A cadeia de conexão do acs-tuxcoin vai para o segredo acs-email-connection
// do cofre, à mão, e o app lê pela referência @Microsoft.KeyVault.

param tags object

param nomeServicoEmail string = 'email-tuxcoin'
param nomeComunicacao string = 'acs-tuxcoin'

@description('Onde os dados ficam guardados. Escolhido na criação, não muda depois. Era Brazil em produção.')
param localDosDados string = 'Brazil'

resource servicoEmail 'Microsoft.Communication/emailServices@2023-04-01' = {
  name: nomeServicoEmail
  location: 'global'
  tags: tags
  properties: {
    dataLocation: localDosDados
  }
}

resource dominio 'Microsoft.Communication/emailServices/domains@2023-04-01' = {
  parent: servicoEmail
  name: 'AzureManagedDomain'
  location: 'global'
  tags: tags
  properties: {
    domainManagement: 'AzureManaged'
    userEngagementTracking: 'Disabled'
  }
}

resource comunicacao 'Microsoft.Communication/communicationServices@2023-04-01' = {
  name: nomeComunicacao
  location: 'global'
  tags: tags
  properties: {
    dataLocation: localDosDados
    linkedDomains: [
      dominio.id
    ]
  }
}

// Vai para ACS_EMAIL_REMETENTE: DoNotReply@<este domínio>.
output dominioRemetente string = dominio.properties.mailFromSenderDomain
