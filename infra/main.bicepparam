// Parâmetros da infra que está no ar hoje (rg-tuxcoin, Brazil South).
//
// Nenhum segredo entra aqui. A senha do administrador do Postgres fica vazia
// de propósito: vazia, o template não mexe nela.
//
// Os valores marcados com CONFERIR ainda não foram comparados com o Portal.
// Confira antes de rodar qualquer what-if (docs/infra/iac-bicep.md, seção 4).

using 'main.bicep'

param local = 'brazilsouth'

// CONFERIR: App Service > tuxcoin-app > Visão geral > Plano do Serviço de Aplicativo.
param nomePlano = 'ASP-rgtuxcoin'

// CONFERIR: tuxcoin-db > Visão geral > Versão do PostgreSQL.
param versaoPostgres = '16'

param senhaAdminPostgres = ''

// O que pode mexer no que está no ar fica desligado.
param storagePorIdentidade = false
param permitirChaveDaConta = true
param criarAtribuicoes = false
param gerenciarConfiguracoes = false

param incluirEmail = true
param incluirOrcamento = false

// Preencher com o e-mail do grupo de ação ag-tuxcoin-seguranca na hora de
// usar. Fica vazio no repositório.
param emailsAlerta = []
