<sub>[Documentação](../README.md) / Planejamento</sub>

# Cadastro básico (roadmap 4.1)

> Fluxo de criação de conta com verificação de e-mail por código, passo a passo.

Status: implementado em modo demonstração. A parte de CPF cifrado e MFA obrigatório espera o Key Vault.

## Fluxo

1. `POST /api/cadastro` com e-mail e aceite dos termos. Grava uma linha em `cadastros_pendentes` com o HMAC de um código de 6 dígitos. Ainda não existe cliente.
2. `POST /api/cadastro/concluir` com e-mail, código, nome e senha. Só aqui nasce o cliente, com conta corrente e saldo zero, e a linha pendente é apagada na mesma transação.
3. `POST /api/cadastro/reenviar` pede outro código.
4. A pessoa volta para o login. A conta não entra logada.

## Regras

- **Código:** 6 dígitos, vale 10 minutos, 5 tentativas, uso único. Só o HMAC fica no banco (chave derivada do `JWT_SECRET`).
- **Reenvio:** 30 segundos entre envios e no máximo 3 por hora por e-mail. Reenvio barrado não troca o código que ainda vale.
- **Por IP:** 5 pedidos de código por hora. A conclusão tem teto de 20 por 15 minutos por IP.
- **Anti-enumeração (WB-07):** e-mail já cadastrado recebe a mesma resposta (202, mesma mensagem). No modo demonstração ele recebe um código falso, que falha na conclusão com a mesma mensagem de um código errado. Nenhum passo revela se a conta existe. O passo 1 responde sempre depois de pelo menos 150 ms e o ramo do e-mail existente faz as mesmas consultas, para o tempo de resposta também não denunciar a conta.
- **E-mail:** normalizado (minúsculo, sem espaços nas pontas) no cadastro, no login, em `/clientes/buscar` e na transferência.
- **Senha:** 12 caracteres ou mais, até 72 bytes, sem o nome, sem o e-mail, fora de uma lista de senhas comuns, sem sequências (abcdefgh, 12345678) e sem ser só números. A mesma regra vale na troca de senha.
- **Termos:** `aceite_termos_em` guarda o momento do aceite.
- **Auditoria:** `cadastro_codigo_enviado`, `cadastro_codigo_reenviado`, `cadastro_codigo_errado`, `cadastro_email_existente`, `cadastro_concluido`. O e-mail aparece mascarado (`a***@dominio`).

## Modo demonstração e produção

Há provedor de e-mail real opcional (`EMAIL_PROVIDER=acs`, Azure Communication Services; passo a passo em `docs/infra/email-acs.md`). O cadastro funciona assim:

| Ambiente | Comportamento |
| --- | --- |
| Desenvolvimento | Modo demonstração sempre ligado. O código volta na resposta e a tela mostra um aviso. |
| Produção com `CADASTRO_DEMO=1` | Igual: o código aparece na tela. Serve para a apresentação. |
| Produção com `EMAIL_PROVIDER=simulado` | O código vai para o provedor simulado (caixa de saída em memória, log sem o código). |
| Produção com `EMAIL_PROVIDER=acs` configurado | Código por e-mail de verdade, sem modo demonstração (`CADASTRO_DEMO` deve ficar em 0). |
| Produção sem nenhum dos três | Cadastro fechado, resposta 503. |

> [!WARNING]
> **Limitação:** no modo demonstração o código aparece para quem pediu, então o e-mail não prova nada. Qualquer pessoa cria uma conta com e-mail de terceiros. Isso é aceitável para um projeto de estudo com saldo zero e deve ficar desligado em qualquer uso real.

## Publicação

1. Mergear o PR (o deploy sobe sozinho).
2. Aplicar a migração 006 pelo SSH do App Service: `cd /home/site/wwwroot && node db/migrar.js`.
3. Para abrir o cadastro na demonstração: App Settings, `CADASTRO_DEMO=1`, e reiniciar o app.
4. Para fechar de novo: remover a configuração.

## Validação em produção

- Migração 006 aplicada e `CADASTRO_DEMO=1` ligado nas App Settings. O fluxo funcionou no site publicado: código na tela, conta criada com saldo zero.
- Antes de ligar a configuração, o formulário respondia "O cadastro está indisponível no momento" (503), como previsto.
- A conta de teste `antonio@tuxcoin.com`, criada só para a documentação, foi encerrada em produção com `conta:remover --confirmar` (11/10/2026). O login com ela passou a falhar. A primeira tentativa foi recusada pelo gatilho de append-only da auditoria e nada foi apagado, o que levou à anonimização (seção abaixo).
- **Desligado em 11/10/2026 (noite):** `CADASTRO_DEMO` foi removido das App Settings e o app reiniciado. O cadastro volta a responder 503 em produção, até haver provedor de e-mail real ou até alguém religá-lo para uma apresentação (recriar `CADASTRO_DEMO=1` e reiniciar).

## Encerrar uma conta de teste

`npm run conta:remover -- <email>` mostra o que seria alterado (nada é gravado). Com `--confirmar` aplica. Roda com o usuário administrador, pelo SSH do App Service, em `/home/site/wwwroot`.

- Recusa contas do seed (sem aceite de termos) e contas com movimentação no livro-razão, que é imutável.
- Apaga sessões, dispositivos, notificações, eventos de risco e a conta corrente.
- **O cliente não é apagado, é anonimizado** (nome "Conta removida", e-mail `removida-<id>@removida.invalid`, senha inutilizável). Motivo: `logs_auditoria` é append-only no banco de produção (UPDATE e DELETE bloqueados), então as linhas de auditoria precisam continuar apontando para o cliente. O e-mail original fica livre para novo cadastro.
- Grava um registro `conta_removida` com o e-mail mascarado.

## Fora deste passo

- ~~CPF fictício validado, cifrado e mascarado~~ feito em 14/10/2026, junto com nascimento, celular e endereço (`docs/referencia/aplicacao.md`, seção 4.21). Precisa da chave `dados-cpf-chave-v1` no Key Vault.
- MFA obrigatório depois do cadastro: feito em 13/10/2026 para contas novas (`docs/referencia/aplicacao.md`, seção 4.17).
- E-mail real (provedor externo).
- Limpeza periódica de `cadastros_pendentes` vencidos: hoje a linha vencida é sobrescrita no próximo pedido do mesmo e-mail. Falta um script de purga, como o de eventos de risco.
- Aviso de termos reais: o texto da tela é de projeto de estudo.

## Testes

`backend/test/cadastro.test.js` (10 testes): fluxo completo, e-mail existente, 5 tentativas, expiração, reenvio, validações, 503 sem provedor, e-mail com maiúsculas. Passam com o usuário administrador e com `tuxcoin_app`.

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
