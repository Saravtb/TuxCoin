<sub>[Documentação](../README.md) / Referência</sub>

# TuxCoin: arquitetura

> Este documento mostra onde cada peça fica no Azure e quem fala com quem. Os
> fluxos da aplicação, os endpoints e a configuração estão em
> `docs/referencia/aplicacao.md`. A decisão por trás de cada recurso, com o
> passo a passo do Portal, está em `docs/projeto/divisao-equipe.md`. Os acessos
> por pessoa estão em `docs/projeto/matriz-acesso.md`.

> [!NOTE]
> O ambiente foi desativado em 22/12/2026. Este documento descreve como ele
> era; a mesma infra está em Bicep na pasta `infra/` (`docs/infra/iac-bicep.md`).

Os diagramas são Mermaid: o GitHub desenha direto na página. Se um deles
aparecer como texto, abra o arquivo pelo site do GitHub e não pelo editor.

## 1. Visão geral

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#fff8e6','primaryTextColor':'#1f2328','primaryBorderColor':'#c08a1e','lineColor':'#c08a1e','secondaryColor':'#f6f8fa','tertiaryColor':'#ffffff','clusterBkg':'#fffdf7','clusterBorder':'#c08a1e','edgeLabelBackground':'#ffffff'}}}%%
flowchart LR
    U["Navegador do cliente"]

    subgraph RG["Grupo de recursos rg-tuxcoin (Brazil South)"]
        APP["App Service tuxcoin-app<br/>Node 24, plano B1<br/>Express /api + front estático"]
        KV["Key Vault kv-tuxcoin-sv01<br/>RBAC, firewall por sub-rede"]
        LOG["Log Analytics log-tuxcoin<br/>+ alerta de acesso recusado"]
        ACS["Azure Communication Services<br/>E-mail (opcional)"]

        subgraph VNET["VNet rg-tuxcoin-vnet"]
            SN2["app-service-outbound<br/>10.0.2.0/24"]
            SN1["private-endpoints<br/>10.0.1.0/24<br/>NSG: só o app entra"]
            SN0["default<br/>10.0.0.0/24<br/>(delegada ao Postgres)"]
            PEP["Private Endpoint<br/>pep-tuxcoinstorage-blob"]
            PG[("PostgreSQL tuxcoin-db<br/>sem acesso público")]
        end

        ST[("Storage tuxcoinstorage<br/>avatars, comprovantes,<br/>logs-auditoria<br/>sem acesso público")]
    end

    GH["GitHub Actions<br/>OIDC, sem senha"]

    U -- "HTTPS (mesma origem)" --> APP
    APP -- "integração de VNet" --> SN2
    SN2 -- "TCP 5432, TLS" --> PG
    SN2 -- "HTTPS 443 (regra 100 do NSG)" --> PEP
    PEP --- SN1
    PEP -- "link privado" --> ST
    SN0 --- PG
    APP -. "referências @Microsoft.KeyVault<br/>(identidade gerenciada)" .-> KV
    SN2 -. "ponto de extremidade de serviço" .-> KV
    KV -- "Audit Logs" --> LOG
    APP -. "envio de e-mail (EMAIL_PROVIDER=acs)" .-> ACS
    GH -- "deploy (zip)" --> APP
```

Leitura rápida:

- O navegador só fala com o App Service. Front e API estão na mesma origem,
  então não há CORS em produção e os cookies usam `SameSite=Strict`.
- Postgres e Storage não têm acesso público. Só o tráfego que sai da sub-rede
  `app-service-outbound` chega neles.
- O navegador nunca fala com o Blob. Avatar e comprovante passam pelo backend,
  em `/api/media/:token`.
- O Key Vault tem endereço público, fechado por firewall (só a sub-rede do app)
  e por RBAC. As seis referências nas App Settings são resolvidas pela
  identidade gerenciada do app.

## 2. Rede

| Sub-rede | Faixa | Conteúdo | Observação |
|---|---|---|---|
| `default` | 10.0.0.0/24 | Postgres Flexible Server | Delegada ao Postgres. Sem NSG ainda (WB-20) |
| `private-endpoints` | 10.0.1.0/24 | Private Endpoint do Blob | NSG `nsg-tuxcoin-private-endpoints`: regra 100 libera TCP 443 vindo de 10.0.2.0/24, regra 4000 nega o resto |
| `app-service-outbound` | 10.0.2.0/24 | Saída do App Service | Tem o ponto de extremidade de serviço do `Microsoft.KeyVault`. Sem NSG ainda (WB-20) |

Por que o NSG existe: a regra padrão `AllowVnetInBound` deixaria qualquer
sub-rede da VNet, inclusive a do Postgres, alcançar o Private Endpoint do
Storage. A regra 4000 nega isso antes da 65000. O lado "bloqueado" ainda não
foi provado ativamente, porque as ferramentas do Observador de Rede só aceitam
VM (ver `docs/seguranca/pontos-pentest-whitebox.md`, WB-20).

## 3. Segredos e identidades

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#fff8e6','primaryTextColor':'#1f2328','primaryBorderColor':'#c08a1e','lineColor':'#c08a1e','secondaryColor':'#f6f8fa','tertiaryColor':'#ffffff','clusterBkg':'#fffdf7','clusterBorder':'#c08a1e','edgeLabelBackground':'#ffffff'}}}%%
flowchart LR
    APP["tuxcoin-app<br/>(identidade gerenciada)"]
    KV["Key Vault"]
    GHID["id-tuxcoin-github-deploy<br/>(credencial federada)"]
    GH["GitHub Actions"]
    OP["Operadora do cofre<br/>(Sara)"]

    APP -- "Usuário de Segredos<br/>(só ler)" --> KV
    OP -- "Responsável pelos Segredos<br/>(criar e trocar)" --> KV
    GH -- "OIDC, sem segredo guardado" --> GHID
    GHID -- "Contribuidor do Site<br/>(só o tuxcoin-app)" --> APP
```

| Segredo no cofre | Variável no app | Para quê |
|---|---|---|
| `app-jwt-secret` | `JWT_SECRET` | Chaves de sessão, CSRF, mídia e cadastro |
| `app-storage-connection` | `AZURE_STORAGE_CONNECTION_STRING` | Acesso ao Blob (chave de conta, WB-18) |
| `app-database-url` | `DATABASE_URL` | Conexão do usuário `tuxcoin_app`, sem DDL |
| `dados-mfa-chave-v1` | `MFA_CHAVE_V1` | Cifra o segredo do TOTP |
| `dados-cpf-chave-v1` | `DADOS_CPF_CHAVE_V1` | Cifra o CPF e gera o hash de unicidade |
| `acs-email-connection` | `ACS_EMAIL_CONNECTION_STRING` | Envio de e-mail pelo ACS |

Criar, trocar e conferir cada um: `docs/infra/key-vault.md`.

## 4. Do commit ao ar

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#fff8e6','primaryTextColor':'#1f2328','primaryBorderColor':'#c08a1e','lineColor':'#c08a1e','secondaryColor':'#f6f8fa','tertiaryColor':'#ffffff','clusterBkg':'#fffdf7','clusterBorder':'#c08a1e','edgeLabelBackground':'#ffffff'}}}%%
flowchart LR
    DEV["Pull Request aprovado<br/>e mesclado na main"] --> WF["deploy.yml<br/>(ignora commits só de docs)"]
    WF --> BUILD["Build do front (Next export)<br/>+ pacote: backend na raiz,<br/>front em public/"]
    BUILD --> LOGIN["azure/login por OIDC<br/>(3 secrets, sem senha)"]
    LOGIN --> DEPLOY["azure/webapps-deploy<br/>zip no tuxcoin-app"]
    DEPLOY --> APP["tuxcoin-app"]
```

Não há Dockerfile: o App Service roda o Node direto. O `docker-compose.yml`
da raiz serve só para o desenvolvimento local. Janela e regras de deploy:
`docs/infra/janela-de-deploy.md`.

## 5. Observabilidade

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#fff8e6','primaryTextColor':'#1f2328','primaryBorderColor':'#c08a1e','lineColor':'#c08a1e','secondaryColor':'#f6f8fa','tertiaryColor':'#ffffff','clusterBkg':'#fffdf7','clusterBorder':'#c08a1e','edgeLabelBackground':'#ffffff'}}}%%
flowchart LR
    KV["Key Vault<br/>Audit Logs"] -->|"diag-kv-auditoria"| LAW["Log Analytics<br/>log-tuxcoin<br/>tabela AzureDiagnostics"]
    LAW --> ALERT["Regra alerta-kv-acesso-recusado<br/>(a cada 15 min)"]
    ALERT --> AG["Grupo de ação ag-tuxcoin-seguranca<br/>(só e-mail)"]
    APP["tuxcoin-app"] -->|"auditoria"| DB[("Postgres<br/>logs_auditoria")]
    APP -->|"espelho append-only"| BLOB[("Blob logs-auditoria")]
```

A auditoria da aplicação tem duas cópias (banco e Blob). Os acessos ao cofre
vão para o Log Analytics, e uma leitura recusada dispara e-mail. Falta o
segundo alerta, de leitura de segredo por identidade inesperada
(`docs/planejamento/melhorias-futuras.md`).

## 6. O que ainda não está desenhado aqui

- NSG nas sub-redes `default` e `app-service-outbound` (WB-20).
- Storage sem chave de conta, com identidade gerenciada (WB-18), prevista antes
  de 10/12/2026.
- Ponto de extremidade privado do Key Vault, adiado por custo
  (`docs/projeto/custo-estimado.md`).
- Plano de recuperação de desastre (`docs/planejamento/melhorias-futuras.md`).

Quando um desses entrar no ar, atualize o diagrama no mesmo PR, e o template
correspondente em `infra/` (`docs/infra/iac-bicep.md`).

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
