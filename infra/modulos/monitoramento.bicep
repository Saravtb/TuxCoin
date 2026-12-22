// Observabilidade do cofre: os Audit Logs do Key Vault vão para o workspace
// log-tuxcoin, e uma leitura recusada dispara e-mail a cada 15 minutos.
//
// A auditoria da aplicação não passa por aqui: ela tem duas cópias, no
// Postgres (logs_auditoria) e no Blob (logs-auditoria, só inserção).

param local string
param tags object

param nomeWorkspace string = 'log-tuxcoin'
param nomeCofre string

@description('E-mails que recebem o alerta de acesso recusado ao cofre.')
param emailsAlerta array = []

@description('Dias de retenção no workspace.')
param retencaoDias int = 30

resource workspace 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: nomeWorkspace
  location: local
  tags: tags
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: retencaoDias
  }
}

resource cofre 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: nomeCofre
}

resource diagnosticoCofre 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'diag-kv-auditoria'
  scope: cofre
  properties: {
    workspaceId: workspace.id
    logs: [
      {
        category: 'AuditEvent'
        enabled: true
      }
    ]
  }
}

resource grupoAcao 'Microsoft.Insights/actionGroups@2023-01-01' = {
  name: 'ag-tuxcoin-seguranca'
  location: 'global'
  tags: tags
  properties: {
    groupShortName: 'tuxcoinsec'
    enabled: true
    emailReceivers: [for (email, i) in emailsAlerta: {
      name: 'email-${i}'
      emailAddress: email
      useCommonAlertSchema: true
    }]
  }
}

// O Key Vault devolve 401 de propósito no primeiro contato de qualquer
// cliente (o desafio de autenticação). Esse caso sai da consulta; o resto de
// 4xx e 5xx é sinal de alguém tentando o que não pode.
var consultaAcessoRecusado = '''
AzureDiagnostics
| where ResourceProvider == "MICROSOFT.KEYVAULT"
| where httpStatusCode_d >= 400
| where not(OperationName == "Authentication" and httpStatusCode_d == 401)
| project TimeGenerated, OperationName, httpStatusCode_d, CallerIPAddress, identity_claim_oid_g, ResultSignature
'''

resource alertaAcessoRecusado 'Microsoft.Insights/scheduledQueryRules@2023-03-15-preview' = {
  name: 'alerta-kv-acesso-recusado'
  location: local
  tags: tags
  properties: {
    displayName: 'alerta-kv-acesso-recusado'
    description: 'Operação recusada no Key Vault do TuxCoin.'
    severity: 2
    enabled: true
    scopes: [
      workspace.id
    ]
    evaluationFrequency: 'PT15M'
    windowSize: 'PT15M'
    criteria: {
      allOf: [
        {
          query: consultaAcessoRecusado
          timeAggregation: 'Count'
          operator: 'GreaterThan'
          threshold: 0
          failingPeriods: {
            numberOfEvaluationPeriods: 1
            minFailingPeriodsToAlert: 1
          }
        }
      ]
    }
    actions: {
      actionGroups: [
        grupoAcao.id
      ]
    }
  }
  dependsOn: [
    diagnosticoCofre
  ]
}

output workspaceId string = workspace.id
