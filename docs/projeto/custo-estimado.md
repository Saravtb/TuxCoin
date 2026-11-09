<sub>[Documentação](../README.md) / Projeto</sub>

# Custo estimado — Tux Coin (Azure, região Brazil South)

> Estimativa aproximada para os recursos usados neste sprint, em nível de
> dev/teste (não produção). Confirmem os valores atuais na calculadora oficial
> antes de apresentar: https://azure.microsoft.com/pricing/calculator/

| Recurso | SKU sugerido | Estimativa mensal (USD) |
|---|---|---|
| App Service Plan | B1 (Linux) | ~13 |
| Azure Database for PostgreSQL Flexible Server | Standard_B1ms, Burstable, 32 GB | ~15–20 |
| Azure Blob Storage (3 containers: comprovantes, avatars, logs-auditoria) | Standard_LRS, uso baixo (poucos MB) | ~1–2 |
| Azure Key Vault (`kv-tuxcoin-sv01`) | Standard, poucos segredos, poucas leituras | ~0 (centavos por 10 mil operações) |
| Rede virtual, integração do App Service e ponto de extremidade de serviço | sem cobrança | 0 |
| Microsoft Entra ID | Camada gratuita (até 50 mil objetos) | 0 |
| **Total aproximado** | | **~29–35/mês** |

Observações:
- O Private Endpoint do Key Vault não está no total. Custaria por volta de
  US$ 7 a 8 por mês, mais tráfego, e pede zona de DNS privado. Foi adiado:
  o cofre usa firewall por sub-rede (ver `docs/infra/key-vault.md`).
- O Blob Storage voltou ao escopo (comprovante em PDF, avatar, logs de
  auditoria), mas com uso pequeno o custo extra é marginal comparado ao
  App Service e ao banco.
- Como é um ambiente de sprint acadêmico, considerem desligar/excluir os
  recursos (`az group delete --name rg-tuxcoin`) depois da apresentação
  para não gerar cobrança contínua.
- Se a instituição fornecer créditos Azure for Students, esse custo pode
  ficar zerado dentro do crédito mensal.

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
