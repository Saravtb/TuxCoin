<sub>[Documentação](../README.md) / Infra</sub>

# E-mail real com Azure Communication Services (ACS Email)

> Sem provedor de e-mail real, o cadastro (com `CADASTRO_DEMO=0`) e o "esqueci minha
> senha" ficam fechados em produção (503): ninguém recebe o código. Este passo a
> passo liga o envio real. O código fica atrás de configuração
> (`EMAIL_PROVIDER=acs`), então nada muda até as variáveis existirem.

**Custo e limites** (confirmar na calculadora e no Portal): o ACS Email cobra por
mensagem enviada, na ordem de frações de centavo. O domínio gerenciado pelo Azure
tem limites de envio baixos por minuto e por hora, o bastante para um projeto de
estudo. Mensagens de domínio gerenciado (`azurecomm.net`) podem cair no **spam**:
confira essa pasta nos testes.

## 1. Criar os recursos no Portal

Tudo no mesmo grupo de recursos do projeto.

1. **Email Communication Services** > Criar. Nome sugerido: `email-tuxcoin`.
2. Dentro dele: **Provisionar domínios** > **Adicionar domínio** > **Domínio
   gerenciado pelo Azure**. Aguardar o status ficar **Verificado** (alguns minutos).
3. Abrir o domínio criado (`<guid>.azurecomm.net`) > **Endereços MailFrom**. O
   padrão é `DoNotReply@<guid>.azurecomm.net`. Copiar esse endereço inteiro: é o
   remetente.
4. **Communication Services** > Criar. Nome sugerido: `acs-tuxcoin`. Local dos
   dados: o mais próximo oferecido (Brasil, se existir).
5. No `acs-tuxcoin`: **Email** > **Domínios** > **Conectar domínio** e escolher o
   domínio do passo 2.
6. No `acs-tuxcoin`: **Configurações** > **Chaves** > copiar a **Cadeia de
   conexão primária**. Formato:
   `endpoint=https://acs-tuxcoin.communication.azure.com/;accesskey=...`.
   **Não vai para o chat nem para print.**

## 2. Guardar a conexão no Key Vault

Como em `docs/infra/key-vault.md`, seção 6.2:

1. Cofre `kv-tuxcoin-sv01` > Objetos > Segredos > Gerar/importar. Nome:
   `acs-email-connection`. Valor: a cadeia de conexão inteira. Habilitado: Sim.
2. Conferir que a identidade do app já tem permissão de leitura de segredos no cofre
   (a mesma dos outros segredos).

## 3. Variáveis do App Service

Configurações > Variáveis de ambiente > Configurações do aplicativo:

| Nome | Valor |
| --- | --- |
| `EMAIL_PROVIDER` | `acs` |
| `ACS_EMAIL_CONNECTION_STRING` | `@Microsoft.KeyVault(VaultName=kv-tuxcoin-sv01;SecretName=acs-email-connection)` |
| `ACS_EMAIL_REMETENTE` | o endereço do passo 1.3, por exemplo `DoNotReply@<guid>.azurecomm.net` |

Aplicar (o app reinicia). Se a variável de conexão aparecer com a referência em
vermelho, é permissão ou nome do segredo (mesma conferência da seção 5 do
`key-vault.md`).

`ACS_EMAIL_API_VERSION` é opcional (padrão `2023-03-31`), para o caso de o serviço
recusar a versão.

## 4. Testar

No console SSH do app (abre em `/home`):

```
cd /home/site/wwwroot
npm run email:testar -- seu@email.com
```

Esperado: `Provedor: acs; disponivel: true` e `Aceito para entrega`. Confira a caixa
de entrada e o spam. HTTP 202 só quer dizer que o serviço aceitou a mensagem.

Erros comuns:

| Mensagem | Causa provável |
| --- | --- |
| `disponivel: false` | variável faltando ou conexão mal formada (precisa de `endpoint=https://...;accesskey=...`) |
| `HTTP 401` | chave errada ou rotacionada; copiar a cadeia de novo |
| `HTTP 403` ou `DomainNotLinked` | o domínio não está conectado ao `acs-tuxcoin` (passo 1.5) |
| `HTTP 400`, `Request body validation error ... 'senderAddress'` | valor de `ACS_EMAIL_REMETENTE` inválido. Em 14/10/2026 veio com lixo copiado do Portal (`...azurecomm.net","DoNotReply`). Conferir com `printenv ACS_EMAIL_REMETENTE`: só o endereço, nada depois do `.net` |
| `HTTP 404`, `DomainNotLinked` | o domínio não está conectado ao `acs-tuxcoin`. Em *Email > Domínios* do `acs-tuxcoin`, **Connect domain** e concluir com **Connect** (escolher na lista não basta). Confirmar com **Refresh** que o domínio aparece |
| `HTTP 400` com `InvalidSenderAddress` ou parecido | remetente diferente do endereço MailFrom do domínio |
| `HTTP 429` | limite de envio do domínio gerenciado; esperar |
| `nao respondeu em 10 s` | saída de rede do app bloqueada (ver WB-20, NSG da sub-rede de saída) |
| `HTTP 400` sobre campo desconhecido ou versão | testar outra `ACS_EMAIL_API_VERSION` |

## 5. Testar o cadastro e a recuperação de senha

Com o envio real funcionando e `CADASTRO_DEMO=0`:

1. `/cadastro`: criar uma conta com um e-mail seu. O código chega por e-mail (não
   aparece mais na tela).
2. Entrar, ativar o MFA (a conta nova exige).
3. `/esqueci-senha` com o mesmo e-mail: o código chega por e-mail e, como a conta
   tem MFA, o app pede também o código do autenticador.
4. Conferir em `logs_auditoria` (`redefinicao_solicitada`, `senha_redefinida`).

## 6. Reverter

Remover `EMAIL_PROVIDER` (ou voltar para `simulado`) e reiniciar: os dois fluxos
voltam a responder 503 em produção. O segredo no cofre pode ficar.

## Limitações

- A resposta `202` do serviço não confirma a entrega. O app não acompanha o estado
  do envio; quem não receber pede o reenvio.
- O envio sai depois da resposta ao navegador, de propósito (o tempo de entrega não
  pode denunciar se o e-mail tem conta). Falha de envio vai só para o log do app.
- O esquema do corpo do envio foi validado contra o serviço real em 14/10/2026: o
  `email:testar` retornou 202 e a mensagem chegou na caixa de entrada. O comando
  continua útil para diagnosticar mudanças de configuração.

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
