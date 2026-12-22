// TuxCoin: a infraestrutura do grupo de recursos rg-tuxcoin em Bicep.
//
// Descreve o ambiente montado à mão pelo Portal entre 19/09 e 16/10/2026,
// com os valores conferidos no export do grupo de recursos (22/12/2026). O
// ambiente foi desativado nesse dia, ao fim do projeto: este template é o
// jeito de recriá-lo. Passo a passo e etapas manuais em
// docs/infra/iac-bicep.md.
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

@description('Nome do plano do App Service. O de produção levava o sufixo que o Portal gera.')
param nomePlano string = 'ASP-rgtuxcoin-9643'

param nomeCofre string = 'kv-tuxcoin-sv01'
param nomeConta string = 'tuxcoinstorage'
param nomeServidorBanco string = 'tuxcoin-db'

// ---------- Banco ----------

@description('Versão principal do Postgres.')
param versaoPostgres string = '18'

@secure()
@description('Senha do administrador do Postgres. Obrigatória ao criar o servidor; vai na linha de comando, nunca no repositório.')
param senhaAdminPostgres string = ''

param adminEntraPostgres object = {
  objectId: ''
  nome: ''
  tipo: 'User'
}

// ---------- Interruptores ----------

@description('WB-18: o app acessa o Blob pela identidade gerenciada, com um papel por container. Era assim em produção.')
param storagePorIdentidade bool = true

@description('Acesso por chave da conta de armazenamento. Desligado, como em produção.')
param permitirChaveDaConta bool = false

@description('Cria as atribuições de papel: o app no cofre e no Blob, a equipe e o deploy do GitHub.')
param criarAtribuicoes bool = true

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
