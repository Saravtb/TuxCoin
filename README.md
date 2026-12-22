<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/tuxcoin-ascii-escuro.svg">
  <img src="docs/assets/tuxcoin-ascii-claro.svg" alt="TuxCoin: pinguim de cartola e monóculo desenhado em caracteres, ao lado do nome" width="100%">
</picture>

**Um banco digital simulado, construído para ser atacado e defendido.**

Projeto Integrador II, SENAI-SP, Segurança Cibernética

<br>

![Node.js](https://img.shields.io/badge/Node.js-24-c08a1e?style=for-the-badge&labelColor=1f2328&logo=nodedotjs&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-c08a1e?style=for-the-badge&labelColor=1f2328&logo=nextdotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18-c08a1e?style=for-the-badge&labelColor=1f2328&logo=postgresql&logoColor=white)
![Azure](https://img.shields.io/badge/Azure-App%20Service-c08a1e?style=for-the-badge&labelColor=1f2328&logo=microsoftazure&logoColor=white)
![Dinheiro](https://img.shields.io/badge/dinheiro-100%25%20falso-c08a1e?style=for-the-badge&labelColor=1f2328)

<br>

<img src="docs/assets/tuxcoin-status.svg" alt="Estado do TuxCoin em forma de terminal: segredos no Key Vault, rede privada, sessão segura, segundo fator, auditoria, motor de risco impondo nas transferências e observando no login, pentest white box feito e black box a caminho" width="640">

<br><br>

[Visão geral](#visão-geral) ·
[Arquitetura](#arquitetura) ·
[Segurança](#segurança) ·
[Linha do tempo](#linha-do-tempo) ·
[Rodar local](#rodar-local) ·
[Operação](#operação) ·
[Documentação](#documentação) ·
[Equipe](#equipe)

</div>

---

> [!NOTE]
> O ambiente no Azure foi desativado em 22/12/2026, ao fim do projeto. O
> código, a documentação e os relatórios ficam aqui como registro, e a pasta
> `infra/` descreve a infra em Bicep para recriá-la
> ([`docs/infra/iac-bicep.md`](docs/infra/iac-bicep.md)).

## Visão geral

O TuxCoin é um banco digital de mentira com preocupações de verdade. Não existe
dinheiro real aqui. O que existe é um sistema completo de identidade, sessão,
risco e auditoria, publicado na nuvem e testado de fora, para a equipe aprender
fazendo o que uma instituição financeira precisa fazer.

| Para o cliente | Por baixo do capô |
| --- | --- |
| Criar conta com verificação de e-mail | Dados pessoais cifrados, CPF com chave própria |
| Ver saldo e extrato com filtros | Livro-razão de partidas dobradas, conferido pelo próprio banco |
| Transferir por chave Pix | Idempotência, limites e decisão do motor de risco |
| Baixar o comprovante em PDF | PDF gerado no servidor, entregue por proxy autenticado |
| Ativar verificação em duas etapas | TOTP, códigos de recuperação e step-up em ações sensíveis |
| Gerenciar dispositivos e sessões | Sessão em cookie HttpOnly, renovação rotativa, limite de 3 aparelhos |
| Ler avisos de segurança | Notificações geradas pelo motor de risco |

O detalhe de cada fluxo está em [`docs/referencia/aplicacao.md`](docs/referencia/aplicacao.md).

## Arquitetura

Front e API saem do mesmo host. O Next é compilado como site estático e servido
pelo próprio Express, então não há CORS em produção e os cookies funcionam com
`SameSite=Strict`. Banco e armazenamento não têm endereço público.

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#fff8e6','primaryTextColor':'#1f2328','primaryBorderColor':'#c08a1e','lineColor':'#c08a1e','secondaryColor':'#f6f8fa','tertiaryColor':'#ffffff','clusterBkg':'#fffdf7','clusterBorder':'#c08a1e','edgeLabelBackground':'#ffffff'}}}%%
flowchart LR
    U([Navegador]) -->|HTTPS| A

    subgraph Azure
      direction LR
      A["App Service<br/>Express + Next estático"]
      subgraph VNet["Rede privada (VNet)"]
        direction TB
        P[("PostgreSQL<br/>tuxcoin-db")]
        B[("Blob Storage<br/>Private Endpoint")]
      end
      K{{"Key Vault<br/>segredos"}}
      E["Communication Services<br/>e-mail"]
      A --> P
      A --> B
      A -. identidade gerenciada .-> K
      A --> E
    end

    G[GitHub Actions] -. "deploy por OIDC" .-> A
```

Os diagramas completos (rede, segredos, deploy, logs) estão em
[`docs/referencia/arquitetura.md`](docs/referencia/arquitetura.md).

| Camada | Tecnologia |
| --- | --- |
| Interface | Next.js 16, React 19, TypeScript, Tailwind 4 |
| API | Node.js 24, Express, `pg`, `bcryptjs`, `helmet` |
| Arquivos | `pdfkit`, `sharp`, `file-type`, `@azure/storage-blob` |
| Banco | PostgreSQL, com dois usuários: um administrador para migrações e um `tuxcoin_app` sem DDL |
| Entrega | GitHub Actions, push na `main` publica no App Service |

## Segurança

Este é o coração do projeto. A defesa é feita em camadas, e cada uma tem
documento e teste próprios. O caminho de um login e de uma transferência:

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#fff8e6','primaryTextColor':'#1f2328','primaryBorderColor':'#c08a1e','lineColor':'#c08a1e','secondaryColor':'#f6f8fa','tertiaryColor':'#ffffff','clusterBkg':'#fffdf7','clusterBorder':'#c08a1e','edgeLabelBackground':'#ffffff'}}}%%
flowchart TB
    subgraph login["Login"]
      direction LR
      L([Entrar]) --> S[Senha] --> F[Segundo fator] --> R1{{"Motor de risco<br/>(observa)"}} --> SE[Sessão segura]
    end
    subgraph transf["Transferência"]
      direction LR
      T([Transferir]) --> SU[Step-up] --> R2{{"Motor de risco<br/>(decide)"}}
      R2 -->|risco aceitável| LR[(Livro-razão)]
      R2 -->|risco alto| N[Negada]
    end
    login --> transf
    transf -.-> A[(Auditoria em 2 cópias)]
```

- **Identidade e sessão.** Cookies HttpOnly, CSRF por token, refresh rotativo,
  uma sessão por dispositivo e teto de dispositivos por conta.
- **Segundo fator.** TOTP com código de recuperação, obrigatório em conta nova, e
  confirmação extra (step-up) antes de transferir, trocar senha ou e-mail.
- **Motor de risco.** Cada login e cada ação recebem uma pontuação a partir de
  sinais como dispositivo novo, país novo, viagem impossível e falhas
  recentes. O resultado decide entre permitir, pedir mais uma prova ou negar.
  Hoje impõe a decisão nas transferências e observa no login.
- **Anti-robô.** Prova de trabalho por IP e atraso crescente conforme o risco,
  prontos para ligar junto com a imposição no login.
- **Segredos.** Tudo no Key Vault, lido por identidade gerenciada. Nenhuma chave
  de acesso fica guardada no repositório nem no pipeline.
- **Auditoria.** Cada ação do cliente é gravada em duas cópias, no banco e no
  Blob Storage, e a tabela só aceita inserção.
- **Pentest.** O sistema passou por teste white box (mais de 50 pontos
  registrados e tratados) e se prepara para um teste black box feito por outro
  grupo da turma. Os achados ficam em
  [`docs/seguranca/`](docs/seguranca/).

## Linha do tempo

```mermaid
%%{init: {'theme':'base','themeVariables':{'cScale0':'#1f2328','cScaleLabel0':'#ffffff','cScale1':'#c08a1e','cScaleLabel1':'#1f2328','cScale2':'#1f2328','cScaleLabel2':'#ffffff','cScale3':'#c08a1e','cScaleLabel3':'#1f2328'}}}%%
timeline
    Setembro 2026 : Deploy real no Azure (19/09)
                  : Rede privada, Postgres, Storage e App Service
    Outubro 2026  : Livro-razão, sessões e dispositivos (10/10)
                  : Key Vault e motor de risco em observação (11/10)
                  : Primeiro pentest black box (16 e 17/10)
    Novembro 2026 : Pentest black box feito por outro grupo da turma
    Dezembro 2026 : Apresentação final (10/12)
                  : Infra descrita em Bicep e ambiente desativado (22/12)
    Dezembro 2026 : Entrega final com MFA adaptativo (10/12)
```

## Rodar local

Pré-requisitos: Node.js 24, Docker.

<details>
<summary><b>Passo a passo</b> (banco, API e interface)</summary>

```bash
# 1. Banco e emulador de armazenamento
docker compose up -d            # Postgres 16 na 5433, Azurite na 10000

# 2. API
cd backend
npm install
cp ../.env.example .env         # edite: DATABASE_URL, JWT_SECRET, NODE_ENV=development
npm run seed                    # cria o esquema e 5 clientes de demonstração
npm start                       # http://localhost:3001

# 3. Interface (outro terminal)
cd frontend
npm install
npm run dev                     # http://localhost:3000, com proxy para /api
```

Contas de demonstração, só para uso local, todas com a senha `tuxcoin123`:
`sara@`, `giovanni@`, `yasmin@`, `luiz@` e `laura@` seguidos de `tuxcoin.test`.

> [!WARNING]
> O `npm run seed` se recusa a rodar em produção, justamente porque essas contas
> têm senha fraca e pública. Elas existem só para rodar local.

Testes: `cd backend && npm test`. Os que usam banco precisam de `TEST_ADMIN_URL`
apontando para um Postgres descartável; sem ela, são pulados. O front é
verificado com `npx tsc --noEmit` e `npx eslint src`.

</details>

## Operação

**Deploy** (até a desativação, em 22/12/2026; o workflow está desligado). Todo push na `main` compila o front, monta o pacote e publica no
App Service. Ninguém publica direto na `main`: toda mudança entra por Pull
Request. Commits só de documentação levam `[skip ci]`. Regras e janela de deploy
em [`docs/infra/janela-de-deploy.md`](docs/infra/janela-de-deploy.md).

**Depois de um deploy com migração**, no SSH do App Service:

```bash
cd /home/site/wwwroot && node db/migrar.js
```

**Comandos de manutenção** (relatório do motor de risco, consulta de auditoria,
atualização da base de geolocalização, liberação de dispositivos e outros) estão
na tabela de [`docs/referencia/aplicacao.md`](docs/referencia/aplicacao.md),
seção 10.4.

> [!IMPORTANT]
> **Segredos nunca vão para chat, ferramenta de IA ou commit.** Valores só circulam
> entre o Key Vault e o App Service.

## Documentação

Tudo fica em [`docs/`](docs/README.md), organizado por assunto.

| Pasta | Para que serve |
| --- | --- |
| [`referencia/`](docs/referencia/) | Como a aplicação funciona hoje, e os diagramas da arquitetura |
| [`seguranca/`](docs/seguranca/) | Pontos do pentest white box e relatórios |
| [`infra/`](docs/infra/) | Key Vault, identidade gerenciada, e-mail, janela de deploy |
| [`planejamento/`](docs/planejamento/) | Roadmap, autenticação adaptativa, motor de risco |
| [`projeto/`](docs/projeto/) | Escopo, divisão da equipe, matriz de acesso, custo |
| [`diarios/`](docs/diarios/) | Diário de bordo de cada pessoa |

Quem muda uma rota, uma tela, uma tabela ou uma variável de ambiente atualiza
`docs/referencia/aplicacao.md` no mesmo Pull Request.

## Equipe

Cada pessoa cuida de uma área do código e do Azure. Não há trava técnica no Git,
é combinação de time: antes de mexer na área de alguém, avise.

| Pessoa | Código | Azure |
| --- | --- | --- |
| Sara | Infra geral, documentação, decisões de arquitetura | Grupo de recursos `rg-tuxcoin` |
| Giovanni | Rotas da API, limites de requisição, deploy | App Service `tuxcoin-app` |
| Yasmin | Esquema do banco, seed e consultas | PostgreSQL `tuxcoin-db` |
| Luiz | Blob, avatar, comprovante em PDF, mídia | Storage: `comprovantes` e `avatars` |
| Laura | Auditoria e logs | Storage: `logs-auditoria` (leitura) |

A matriz de acesso completa, com os papéis e o motivo de cada um, está em
[`docs/projeto/matriz-acesso.md`](docs/projeto/matriz-acesso.md).

---

<div align="center">
<sub>Projeto de estudo. Nenhum dinheiro, dado ou cliente real.</sub>
</div>
