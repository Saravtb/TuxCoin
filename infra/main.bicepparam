// Parâmetros para recriar o ambiente do TuxCoin (Brazil South).
//
// Os valores foram conferidos no export do rg-tuxcoin de 22/12/2026, dia em
// que o ambiente foi desativado. Nenhum segredo entra aqui: a senha do
// administrador do Postgres vai na linha de comando, como parâmetro seguro.

using 'main.bicep'

param local = 'brazilsouth'

param nomePlano = 'ASP-rgtuxcoin-9643'
param versaoPostgres = '18'

// O kv-tuxcoin-sv01 ficou em "Cofres excluídos" com proteção contra limpeza:
// o nome só volta a ficar livre por volta de 22/03/2027. Até lá, outro nome.
param nomeCofre = 'kv-tuxcoin-sv02'

param storagePorIdentidade = true
param permitirChaveDaConta = false
param criarAtribuicoes = true
param gerenciarConfiguracoes = false

param incluirEmail = true
param incluirOrcamento = false

// Preencher na hora de usar. Fica vazio no repositório.
param emailsAlerta = []
