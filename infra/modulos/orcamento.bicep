// Orçamento mensal do grupo de recursos. Não bloqueia gasto: avisa por e-mail
// quando o real passa de 80% e quando a previsão passa de 100%.

param nome string = 'orcamento-rg-tuxcoin'

@description('Valor mensal, na moeda da assinatura.')
param valor int = 150

@description('Primeiro dia do mês em que o orçamento começa, no formato AAAA-MM-01.')
param inicio string

param emails array

resource orcamento 'Microsoft.Consumption/budgets@2023-11-01' = {
  name: nome
  properties: {
    category: 'Cost'
    amount: valor
    timeGrain: 'Monthly'
    timePeriod: {
      startDate: inicio
    }
    notifications: {
      real80: {
        enabled: true
        operator: 'GreaterThan'
        threshold: 80
        thresholdType: 'Actual'
        contactEmails: emails
      }
      previsto100: {
        enabled: true
        operator: 'GreaterThan'
        threshold: 100
        thresholdType: 'Forecasted'
        contactEmails: emails
      }
    }
  }
}
