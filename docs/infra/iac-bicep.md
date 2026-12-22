<sub>[Documentação](../README.md) / Infra</sub>

# Infraestrutura como código (Bicep)

> A infra do `rg-tuxcoin` foi montada à mão pelo Portal entre 19/09 e
> 16/10/2026 e **desativada em 22/12/2026**, ao fim do projeto. A pasta
> `infra/` descreve esse ambiente em Bicep, recurso por recurso, com os valores
> conferidos no export do grupo de recursos feito no dia da desativação. É o
> registro de como o ambiente era e o jeito de recriá-lo.

## 1. O que tem na pasta

```
infra/
├── main.bicep            orquestra os módulos, escopo do grupo de recursos
├── main.bicepparam       os valores para recriar o ambiente (sem segredo)
├── bicepconfig.json      regras do linter
└── modulos/
    ├── rede.bicep            VNet, 3 sub-redes, NSG dos Private Endpoints
    ├── banco.bicep           Postgres Flexible Server privado, a zona DNS e o banco tuxcoin
    ├── armazenamento.bicep   Storage, 3 containers, Private Endpoint e DNS
    ├── app.bicep             plano B1 e App Service com integração de VNet
    ├── cofre.bicep           Key Vault com RBAC e firewall por sub-rede
    ├── acessos.bicep         papéis do app e da equipe (matriz-acesso.md)
    ├── deploy-github.bicep   identidade do deploy por OIDC
    ├── monitoramento.bicep   Log Analytics, diagnóstico do cofre e alerta
    ├── email.bicep           Azure Communication Services (e-mail)
    └── orcamento.bicep       orçamento mensal do grupo de recursos
```

Cada arquivo começa com um comentário dizendo por que o recurso é assim.
O desenho é o de `docs/referencia/arquitetura.md`.

## 2. Como o Bicep funciona, em resumo

O Bicep **descreve** como a infra deve ficar, e o Azure descobre o que fazer
para chegar lá (infraestrutura como código declarativa):

1. Os arquivos `.bicep` são compilados para JSON no formato ARM, o mesmo do
   "Exportar modelo" do Portal.
2. O Azure Resource Manager lê o JSON, monta a ordem pelas dependências (a VNet
   antes do Postgres, por exemplo) e cria ou atualiza cada recurso.
3. Rodar o mesmo template de novo não muda nada se a infra já estiver igual
   (idempotência). O **what-if** mostra o que um deploy mudaria, sem mudar.

| Peça | O que é | Aqui |
| --- | --- | --- |
| `resource` | Um recurso do Azure com as propriedades dele | A VNet, o Postgres, o cofre |
| `module` | Um arquivo `.bicep` chamado por outro | Os dez arquivos de `modulos/` |
| `param` | Um valor de entrada | Nomes, versão do Postgres, interruptores |
| `.bicepparam` | Os valores dos parâmetros | `main.bicepparam` |
| `output` | Um valor devolvido no fim do deploy | Endereço do app, URI do cofre |
| `@secure()` | Parâmetro que não aparece em log nem no histórico de deploy | A senha do administrador do Postgres |

## 3. Os valores conferidos no export

O template foi escrito primeiro a partir da documentação. No dia da
desativação, o export do grupo de recursos (Automação > Exportar modelo)
mostrou estas diferenças, já corrigidas:

| Ponto | Antes no template | No ambiente real |
| --- | --- | --- |
| Nome do plano | `ASP-rgtuxcoin` | `ASP-rgtuxcoin-9643` |
| Versão do Postgres | 16 | 18 |
| Retenção de backup | 7 dias | 14 dias |
| Banco da aplicação | não declarado | `tuxcoin`, UTF8 |
| Storage: acesso por chave | ligado | desligado: o app já usava identidade gerenciada (WB-18 aplicado) |
| Storage: exceções de rede | nenhuma | serviços confiáveis do Azure |

Dois pontos ficaram diferentes **de propósito**, no lado mais restrito: o FTP
fica desligado (em produção estava "só FTPS", mas com a autenticação básica
desligada ninguém entrava) e o HTTP/2 fica ligado.

O export avisou que não conseguiu ler extensões, certificados, contêineres
auxiliares e conexões híbridas do App Service, chaves do cofre e fontes de
dados do workspace. Nenhum desses era usado: o cofre só guardava segredos.

O export bruto não está no repositório, porque traz dados pessoais (o e-mail
do grupo de ação do alerta).

## 4. Os interruptores

| Parâmetro | Padrão | O que faz |
| --- | --- | --- |
| `criarAtribuicoes` | `true` | Os papéis: o app no cofre e no Blob, a equipe (pelo `objectId` de cada pessoa) e o deploy do GitHub no app |
| `storagePorIdentidade` | `true` | O app no Blob pela identidade gerenciada, um papel por container |
| `permitirChaveDaConta` | `false` | Acesso por chave na conta de armazenamento |
| `gerenciarConfiguracoes` | `false` | As Application Settings do app. Fica desligado porque o deploy **substitui a lista inteira**; as variáveis vão à mão (seção 5) |
| `incluirEmail` | `true` | O e-mail pelo ACS |
| `incluirOrcamento` | `false` | O orçamento mensal de R$ 150 |

## 5. Recriar o ambiente

> [!WARNING]
> Recriar volta a gerar custo: o plano B1 e o Postgres são cobrados por hora.
> A estimativa está em `docs/projeto/custo-estimado.md`.

### 5.1 Validar sem tocar no Azure

```
bicep build infra/main.bicep
bicep build-params infra/main.bicepparam
bicep lint infra/main.bicep
```

O workflow `infra-validacao.yml` faz o mesmo em todo PR que mexe em `infra/`,
sem login no Azure. Mudança só em `infra/` não dispara o deploy do app.

### 5.2 Aplicar

Precisa da CLI do Azure e de papel de Proprietário no grupo de recursos (as
atribuições de papel exigem). Pelo Portal não dá; a Sara não tem Cloud Shell no
tenant da escola, então quem aplicar precisa da CLI instalada.

```
az group create --name rg-tuxcoin --location brazilsouth

az deployment group what-if \
  --resource-group rg-tuxcoin \
  --parameters infra/main.bicepparam \
  --parameters senhaAdminPostgres='<senha forte, só no terminal>'

az deployment group create \
  --resource-group rg-tuxcoin \
  --parameters infra/main.bicepparam \
  --parameters senhaAdminPostgres='<a mesma>'
```

**Nome do cofre:** o `kv-tuxcoin-sv01` ficou em "Cofres excluídos" com
proteção contra limpeza, e o nome só volta a ficar livre por volta de
22/03/2027. Por isso o `main.bicepparam` usa `kv-tuxcoin-sv02`.

### 5.3 O que o template não faz (etapas manuais, nesta ordem)

1. **Segredos no cofre.** Liberar o próprio IP no firewall do cofre, criar os
   segredos e tirar o IP (`docs/infra/key-vault.md`). Eram sete:
   `acs-email-connection`, `admin-database-url`, `app-database-url`,
   `app-jwt-secret`, `app-storage-connection`, `dados-cpf-chave-v1` e
   `dados-mfa-chave-v1`. Valores novos, gerados na hora; nenhum valor antigo
   foi guardado.
2. **Application Settings do app.** As variáveis da seção de configuração de
   `docs/referencia/aplicacao.md`, com os segredos como referência
   `@Microsoft.KeyVault(...)`.
3. **Deploy do código.** Pôr no GitHub os secrets `AZURE_CLIENT_ID` (o
   `clientIdDoDeploy` que o deploy devolve), `AZURE_TENANT_ID` e
   `AZURE_SUBSCRIPTION_ID`, e reativar o workflow "Deploy no Azure App
   Service".
4. **Banco.** No SSH do App Service: `npm run migrar`, depois `npm run papeis`
   (cria o `tuxcoin_app` com privilégio mínimo).
5. **Base de geolocalização.** `npm run geo:atualizar`.

## 6. O que o template já prepara para uma próxima versão

| Ponto | Como fica no template |
| --- | --- |
| WB-20, NSG nas outras sub-redes | Um NSG novo em `rede.bicep`, associado a `default` e `app-service-outbound` |
| Ponto de extremidade privado do cofre | Mesmo padrão do Blob em `armazenamento.bicep`, com a zona `privatelink.vaultcore.azure.net` |
| Segundo alerta do cofre | Outra `scheduledQueryRules` em `monitoramento.bicep`, para `SecretGet` por identidade inesperada |

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
