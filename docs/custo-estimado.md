# Custo estimado — Tux Coin (Azure, região Brazil South)

Estimativa aproximada para os recursos usados neste sprint, em nível de
dev/teste (não produção). Confirmem os valores atuais na calculadora oficial
antes de apresentar: https://azure.microsoft.com/pricing/calculator/

| Recurso | SKU sugerido | Estimativa mensal (USD) |
|---|---|---|
| App Service Plan | B1 (Linux) | ~13 |
| Azure Database for PostgreSQL Flexible Server | Standard_B1ms, Burstable, 32 GB | ~15–20 |
| Azure Blob Storage (3 containers: comprovantes, avatars, logs-auditoria) | Standard_LRS, uso baixo (poucos MB) | ~1–2 |
| Microsoft Entra ID | Camada gratuita (até 50 mil objetos) | 0 |
| **Total aproximado** | | **~29–35/mês** |

Observações:
- O Blob Storage voltou ao escopo (comprovante em PDF, avatar, logs de
  auditoria), mas com uso pequeno o custo extra é marginal comparado ao
  App Service e ao banco.
- Como é um ambiente de sprint acadêmico, considerem desligar/excluir os
  recursos (`az group delete --name rg-tuxcoin`) depois da apresentação
  para não gerar cobrança contínua.
- Se a instituição fornecer créditos Azure for Students, esse custo pode
  ficar zerado dentro do crédito mensal.
