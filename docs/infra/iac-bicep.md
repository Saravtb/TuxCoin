<sub>[Documentação](../README.md) / Infra</sub>

# Infraestrutura como código (Bicep)

> A infra do `rg-tuxcoin` foi montada à mão pelo Portal entre 19/09 e
> 16/10/2026. A pasta `infra/` descreve essa mesma infra em Bicep, recurso por
> recurso, com as decisões de segurança escritas no código. Por enquanto ela
> **não é aplicada**: serve para documentar, revisar e, um dia, recriar o
> ambiente. O deploy do app continua sendo o `deploy.yml`.

> [!CAUTION]
> Não rode `az deployment group create` com estes templates antes de um
> what-if mostrar **zero mudanças** nos recursos que já existem (seção 5). Um
> deploy incremental com um valor diferente do Portal muda o recurso no ar.

## 1. O que tem na pasta

```
infra/
├── main.bicep            orquestra os módulos, escopo do grupo de recursos
├── main.bicepparam       os valores da infra de hoje (sem segredo)
├── bicepconfig.json      regras do linter
└── modulos/
    ├── rede.bicep            VNet, 3 sub-redes, NSG dos Private Endpoints
    ├── banco.bicep           Postgres Flexible Server privado e a zona DNS dele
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

## 2. O que fica de fora, de propósito

| Fora do template | Por quê |
| --- | --- |
| Valor de qualquer segredo | Segredo não entra em template, repositório nem chat. O template cria o cofre, não os segredos (`docs/infra/key-vault.md`) |
| Senha do administrador do Postgres | O parâmetro existe, mas fica vazio. Vazio, o template não mexe na senha atual |
| Usuário `tuxcoin_app` e as tabelas | São objetos de dentro do Postgres, não do Azure: `npm run papeis` e `npm run migrar` |
| Código do app | O `deploy.yml` publica o pacote. O template cria o lugar onde ele roda |
| Base de geolocalização | Arquivo em `/home/data/geo`, baixado por `npm run geo:atualizar` |

## 3. Os interruptores

Tudo que pode quebrar o que está no ar começa desligado em `main.bicepparam`.

| Parâmetro | Padrão | O que liga |
| --- | --- | --- |
| `criarAtribuicoes` | `false` | Os papéis do app, da equipe e do GitHub. Ver seção 5.3 |
| `storagePorIdentidade` | `false` | WB-18: o app no Blob por identidade gerenciada, um papel por container |
| `permitirChaveDaConta` | `true` | Acesso por chave na conta de armazenamento. Vira `false` depois do WB-18 conferido |
| `gerenciarConfiguracoes` | `false` | As Application Settings do app. O deploy **substitui a lista inteira**: variável que não estiver no parâmetro some |
| `incluirEmail` | `true` | O e-mail pelo ACS |
| `incluirOrcamento` | `false` | O orçamento de R$ 150. Os avisos dele ainda não foram conferidos |

## 4. Valores ainda não conferidos com o Portal

O template foi escrito a partir da documentação do projeto, não de um export
do Azure. Estes pontos precisam ser conferidos antes de qualquer what-if:

| Onde | Valor no template | Onde conferir no Portal |
| --- | --- | --- |
| `nomePlano` | `ASP-rgtuxcoin` | `tuxcoin-app` > Visão geral > Plano do Serviço de Aplicativo (o nome padrão leva sufixo) |
| `versaoPostgres` | `16` | `tuxcoin-db` > Visão geral |
| Postgres: armazenamento, backup | 32 GB sem crescimento automático, 7 dias, sem backup geo | `tuxcoin-db` > Computação + armazenamento |
| Zona DNS do Postgres | `tuxcoin-db.private.postgres.database.azure.com` | `rg-tuxcoin` > Zonas DNS privadas |
| Storage: exceções de rede | `bypass: None` | `tuxcoinstorage` > Rede |
| App: Always On | desligado | `tuxcoin-app` > Configuração > Configurações gerais |
| ACS: local dos dados | `Brazil` | `acs-tuxcoin` > Visão geral |
| Workspace: retenção | 30 dias | `log-tuxcoin` > Uso e custos estimados |

O jeito mais rápido de conferir tudo de uma vez: **`rg-tuxcoin` > Automação >
Exportar modelo**. O Portal gera o ARM de tudo que está no grupo, e dá para
comparar campo a campo com o JSON que `bicep build infra/main.bicep` gera.

## 5. Do template ao Azure (adoção)

### 5.1 Validar sem tocar no Azure

Localmente, com o Bicep CLI:

```
bicep build infra/main.bicep
bicep build-params infra/main.bicepparam
bicep lint infra/main.bicep
```

No GitHub, o workflow `infra-validacao.yml` faz o mesmo em todo PR que mexe
em `infra/`. Ele não faz login no Azure.

Mudança só em `infra/` não dispara o deploy do app: a pasta está no
`paths-ignore` do `deploy.yml`.

### 5.2 Comparar com o que está no ar (what-if)

O what-if lê o grupo de recursos e diz o que um deploy mudaria, sem mudar
nada. Precisa de alguém com papel de leitura no `rg-tuxcoin` e da CLI do
Azure:

```
az deployment group what-if \
  --resource-group rg-tuxcoin \
  --template-file infra/main.bicep \
  --parameters infra/main.bicepparam
```

A Sara não tem Cloud Shell no tenant da escola. Duas saídas:

1. Alguém do time com a CLI do Azure instalada roda o comando acima.
2. Um workflow manual no GitHub roda o what-if por OIDC. Isso pede dar à
   identidade de deploy o papel **Leitor** no `rg-tuxcoin` (hoje ela só tem
   Contribuidor do Site no app). É uma mudança de permissão: decidir antes.

O alvo é cada recurso aparecer como `NoChange` ou `Ignore`. Cada `Modify` é um
valor do template que difere do Portal: corrigir o template, não o Azure.

### 5.3 Atribuições de papel

As atribuições feitas no Portal têm nomes aleatórios. As do template têm nomes
calculados (`guid()` de escopo, pessoa e papel). Aplicar o template com
`criarAtribuicoes = true` por cima das atribuições do Portal dá
`RoleAssignmentExists`. Para adotar:

1. Conferir no IAM de cada recurso que a atribuição existe.
2. Numa janela combinada, apagar a do Portal e aplicar a do template, uma de
   cada vez, começando pelas de pessoas (o app e o deploy por último).

### 5.4 Quando não aplicar

- Durante uma janela de pentest no TuxCoin.
- Antes da entrega de 10/12/2026.
- Sem o what-if da seção 5.2 limpo.

## 6. Próximos passos que o template já prepara

| Ponto | Como fica no template |
| --- | --- |
| WB-18, Storage sem chave | `storagePorIdentidade = true`, depois `permitirChaveDaConta = false` (`docs/infra/managed-identity-storage.md`) |
| WB-20, NSG nas outras sub-redes | Um NSG novo em `rede.bicep`, associado a `default` e `app-service-outbound` |
| Ponto de extremidade privado do cofre | Mesmo padrão do Blob em `armazenamento.bicep`, com a zona `privatelink.vaultcore.azure.net` |
| Segundo alerta do cofre | Outra `scheduledQueryRules` em `monitoramento.bicep`, para `SecretGet` por identidade inesperada |

Quem mudar a infra pelo Portal atualiza o template no mesmo PR, como já vale
para `docs/referencia/arquitetura.md`.

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
