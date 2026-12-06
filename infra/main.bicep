// TuxCoin: a infraestrutura do grupo de recursos rg-tuxcoin em Bicep.
//
// Descreve o que foi montado à mão pelo Portal entre 19/09 e 16/10/2026, do
// jeito que está hoje. Não é aplicado por nenhum pipeline: o deploy do app
// continua sendo o deploy.yml. Antes de qualquer `az deployment group create`,
// o what-if tem que mostrar zero mudanças nos recursos que já existem
// (docs/infra/iac-bicep.md).
//
// Escopo: o grupo de recursos. Região: Brazil South.

targetScope = 'resourceGroup'

@description('Região dos recursos.')
param local string = resourceGroup().location

@description('Tags aplicadas a tudo. Cada recurso pode somar a dele (responsavel).')
param tags object = {
  projeto: 'tuxcoin'
  gerenciado: 'bicep'
}

// ---------- Nomes (iguais aos do Portal) ----------

param nomeApp string = 'tuxcoin-app'

@description('Nome do plano do App Service. CONFERIR no Portal: o nome padrão leva um sufixo aleatório.')
param nomePlano string = 'ASP-rgtuxcoin'

param nomeCofre string = 'kv-tuxcoin-sv01'
param nomeConta string = 'tuxcoinstorage'
param nomeServidorBanco string = 'tuxcoin-db'

// ---------- Banco ----------

@description('Versão principal do Postgres. CONFERIR no Portal.')
param versaoPostgres string = '16'

@secure()
@description('Senha do administrador do Postgres. Vazia não mexe na senha atual.')
param senhaAdminPostgres string = ''

param adminEntraPostgres object = {
  objectId: ''
  nome: ''
  tipo: 'User'
}

// ---------- Interruptores ----------
// Tudo que pode quebrar o que está no ar começa desligado.

@description('WB-18: app no Blob por identidade gerenciada. Ligar junto com AZURE_STORAGE_ACCOUNT_URL no app e, depois de conferido, permitirChaveDaConta = false.')
param storagePorIdentidade bool = false

@description('Acesso por chave da conta de armazenamento. true enquanto o app usar a connection string.')
param permitirChaveDaConta bool = true

@description('Cria as atribuições de papel (app, equipe e GitHub). As do Portal têm nomes aleatórios e dariam RoleAssignmentExists: ver "Adoção" em docs/infra/iac-bicep.md.')
param criarAtribuicoes bool = false

@description('objectId de cada pessoa no Entra ID, para as atribuições de papel. Vazio pula.')
param equipe object = {
  sara: ''
  giovanni: ''
  yasmin: ''
  luiz: ''
  laura: ''
}

@description('Gerencia as Application Settings do app por aqui. O deploy substitui a lista inteira.')
param gerenciarConfiguracoes bool = false

param configuracoes object = {}

param incluirEmail bool = true

param emailsAlerta array = []

param incluirOrcamento bool = false
param inicioOrcamento string = ''

// ---------- Módulos ----------

module rede 'modulos/rede.bicep' = {
  name: 'rede'
  params: {
    local: local
    tags: union(tags, { responsavel: 'sara' })
  }
}

module banco 'modulos/banco.bicep' = {
  name: 'banco'
  params: {
    local: local
    tags: union(tags, { responsavel: 'sara' })
    nomeServidor: nomeServidorBanco
    versao: versaoPostgres
    senhaAdmin: senhaAdminPostgres
    adminEntra: adminEntraPostgres
    subnetId: rede.outputs.subnetPostgresId
    vnetId: rede.outputs.vnetId
  }
}

module armazenamento 'modulos/armazenamento.bicep' = {
  name: 'armazenamento'
  params: {
    local: local
    tags: union(tags, { responsavel: 'sara' })
    nomeConta: nomeConta
    permitirChaveDaConta: permitirChaveDaConta
    subnetPrivateEndpointsId: rede.outputs.subnetPrivateEndpointsId
    vnetId: rede.outputs.vnetId
  }
}

module app 'modulos/app.bicep' = {
  name: 'app'
  params: {
    local: local
    tags: union(tags, { responsavel: 'giovanni' })
    nomePlano: nomePlano
    nomeApp: nomeApp
    subnetSaidaAppId: rede.outputs.subnetSaidaAppId
    gerenciarConfiguracoes: gerenciarConfiguracoes
    configuracoes: configuracoes
  }
}

module cofre 'modulos/cofre.bicep' = {
  name: 'cofre'
  params: {
    local: local
    tags: union(tags, { responsavel: 'sara' })
    nomeCofre: nomeCofre
    subnetSaidaAppId: rede.outputs.subnetSaidaAppId
  }
}

module acessos 'modulos/acessos.bicep' = if (criarAtribuicoes) {
  name: 'acessos'
  params: {
    nomeApp: app.outputs.nomeApp
    principalIdApp: app.outputs.principalId
    nomeCofre: cofre.outputs.nomeCofre
    nomeConta: armazenamento.outputs.nomeConta
    nomeServidorBanco: nomeServidorBanco
    storagePorIdentidade: storagePorIdentidade
    equipe: equipe
  }
  dependsOn: [
    banco
  ]
}

module deployGithub 'modulos/deploy-github.bicep' = {
  name: 'deploy-github'
  params: {
    local: local
    tags: union(tags, { responsavel: 'sara' })
    nomeApp: app.outputs.nomeApp
    criarAtribuicao: criarAtribuicoes
  }
}

module monitoramento 'modulos/monitoramento.bicep' = {
  name: 'monitoramento'
  params: {
    local: local
    tags: union(tags, { responsavel: 'sara' })
    nomeCofre: cofre.outputs.nomeCofre
    emailsAlerta: emailsAlerta
  }
}

module email 'modulos/email.bicep' = if (incluirEmail) {
  name: 'email'
  params: {
    tags: union(tags, { responsavel: 'sara' })
  }
}

module orcamento 'modulos/orcamento.bicep' = if (incluirOrcamento) {
  name: 'orcamento'
  params: {
    inicio: inicioOrcamento
    emails: emailsAlerta
  }
}

// ---------- Saídas ----------

output hostDoApp string = app.outputs.hostPadrao
output uriDoCofre string = cofre.outputs.uri
output fqdnDoBanco string = banco.outputs.fqdn
output urlDoBlob string = armazenamento.outputs.urlBlob
output clientIdDoDeploy string = deployGithub.outputs.clientId
