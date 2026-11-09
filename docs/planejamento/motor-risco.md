<sub>[Documentação](../README.md) / Planejamento</sub>

# Motor de risco (roadmap 4.3, primeira parte)

> Como o motor de risco pontua logins e ações, quais sinais usa e como calibrar os pesos.

Estado: implementado em **modo observação** e validado em produção em
11/10/2026 (migração 005 aplicada; login de janela anônima apareceu como
`dispositivo_novo`, faixa de segundo fator na decisão sombra, sem bloquear).
Implementado em **modo observação**. O motor pontua cada login e cada
transferência, grava o resultado e avisa o cliente quando a decisão sombra
seria "negar", mas **não bloqueia ninguém**. O segundo fator (TOTP) e o
step-up de verdade são a segunda parte do 4.3 e ainda não existem.

## O que ele faz

1. Em cada login (depois da senha correta) e em cada transferência, o motor
   coleta os sinais que o servidor consegue medir e soma os pesos.
2. A soma cai em uma faixa: 0 a 29 permite, 30 a 59 pede segundo fator,
   60 ou mais nega. Regras duras podem negar mesmo com soma baixa.
3. Em `observacao` (padrão) a decisão devolvida é sempre `permitir`; a que
   teria sido tomada fica em `decisaoSombra`. Em `imposicao`
   (`RISCO_MODO=imposicao`) a decisão real é aplicada.
4. Cada avaliação vira uma linha em `eventos_risco`. Quando a sombra não é
   `permitir`, também vai para a auditoria (`risco_avaliacao`).
5. Se a sombra for `negar`, o cliente recebe uma notificação "Atividade
   incomum na sua conta", no máximo uma por hora. O texto não mostra
   pontuação, sinal nem limite.

O cliente nunca vê os motivos: a resposta de uma operação negada é só
`Operacao nao autorizada.`

## Onde está

| Arquivo | Papel |
|---|---|
| `backend/src/risco/config.js` | pesos, limiares, janelas |
| `backend/src/risco/sinais.js` | coleta dos sinais (só lê o banco) |
| `backend/src/risco/pontuacao.js` | soma e faixa (função pura) |
| `backend/src/risco/motor.js` | `avaliar`, gravação, auditoria, aviso |
| `backend/src/risco/contexto.js` | monta o contexto a partir da requisição |
| `backend/src/contratos/risco.js` | contrato que o resto do código usa |
| `backend/db/migrations/005_eventos_risco.sql` | tabela de eventos |
| `backend/db/relatorioRisco.js` | `npm run risco:relatorio -- <dias>` |
| `backend/db/purgarRisco.js` | `npm run risco:purgar` (retenção de 90 dias) |

Chamadores: `POST /api/auth/login` e `moverSaldo` (transferência e
pagamento de QR). Operações internas (rendimento, saldo inicial, estorno) e
tipos que não movem dinheiro do cliente não são avaliados.

## Sinais implementados

| Sinal | Quando dispara | Peso |
|---|---|---|
| `dispositivo_novo` | cookie ausente, desconhecido ou revogado (cliente com histórico) | 40 |
| `ip_faixa_nova` | faixa /24 nunca vista nos últimos 90 dias | 20 |
| `agente_diferente` | navegador nunca visto nos últimos 90 dias | 10 |
| `horario_fora_padrao` | a hora fica a mais de 3 h de qualquer login anterior (mínimo de 5 logins) | 10 |
| `falhas_recentes` | 2 ou mais senhas erradas da conta em 15 min | 25 |
| `sucesso_apos_falhas_ip` | 3 ou mais falhas do mesmo IP em 15 min **contra outras contas** (ou e-mails que não existem); as senhas erradas da própria conta não contam aqui | 30 |
| `credential_stuffing` | 5 ou mais e-mails distintos errados do mesmo IP em 10 min | 30 |
| `viagem_impossivel` | mais de 100 km a mais de 900 km/h desde o último evento com localização | 40 |
| `destinatario_novo` | primeira transferência para essa conta | 15 |
| `valor_perto_do_limite` | valor a partir de 80% do limite e outra operação assim nas últimas 24 h | 10 |
| `velocidade_nao_humana` | transferência menos de 10 s depois de criar a sessão | 15 |
| `sessao_navegador_mudou` | o navegador da requisição difere do da sessão | 40 |
| `sessao_ip_mudou` | a faixa de IP da requisição difere da da sessão | 20 |
| `pais_novo` | país da localização diferente de todos os países dos logins avaliados nos últimos 90 dias (precisa de ao menos um login com país; ignora os que seriam negados) | 20 |
| `preenchimento_instantaneo` | menos de 1,5 s entre o primeiro foco no formulário e o envio da senha (header `X-Comportamento`) | 5 |
| `fingerprint_diferente` | login com a impressão do navegador diferente da gravada no dispositivo | 15 |
| `fingerprint_ausente` | login sem impressão num dispositivo que já tinha uma gravada | 10 |

Regra dura: senha trocada nas últimas 24 h e transferência de R$ 1.000,00 ou
mais nega, qualquer que seja a soma (`credencial_recente_valor_alto`).

No primeiro acesso de um cliente não há padrão para comparar, então
dispositivo, rede, navegador e horário novos não pontuam.

O peso de `sessao_ip_mudou` (20) é menor que o do roadmap (40) porque a
faixa de IP muda sozinha em rede móvel. É um dos pesos para calibrar.

## Faixas de rigor do login

`src/risco/faixas.js` agrupa cada login em uma faixa. Hoje só alimenta o relatório (`npm run risco:relatorio`); a fase 2 vai usá-la para decidir o rigor.

| Faixa | Regra |
|---|---|
| normal | nenhum sinal |
| suspeito | algum sinal comum (dispositivo, rede, navegador, horário, país, fingerprint, comportamento) |
| alto | `falhas_recentes`, `sucesso_apos_falhas_ip`, `viagem_impossivel` ou 60 pontos ou mais (por exemplo, aparelho novo em rede nova) |
| muito_alto | `credential_stuffing` ou regra dura |

Calibração feita em 14/10/2026: `falhas_recentes` e `sucesso_apos_falhas_ip` contavam as mesmas senhas erradas duas vezes (por conta e por IP), e quem errava a senha três vezes em casa somava 55 pontos (95 num aparelho novo). Agora o sinal por IP conta só falhas contra outras contas, então o mesmo erro pontua uma vez (25). Contrapartida aceita: quem tenta adivinhar a senha de uma conta só, sem tocar em outras, soma 25 em vez de 55. Continuam valendo o limite de 10 falhas em 15 minutos, o segundo fator e o `credential_stuffing`.

### Uso das faixas no login (fase 2)

Com `RISCO_MODO_LOGIN=imposicao`, `POST /api/auth/login/mfa` com `recuperacao` faz antes uma **prévia** do risco (`avaliar(ctx, { simular: true })`: calcula sem gravar evento, auditar nem notificar). Se a faixa for **alto** ou **muito_alto** (`RECUPERACAO_RECUSADA_A_PARTIR`), recusa com `403 RECUPERACAO_INDISPONIVEL` antes de conferir, então o código de recuperação não é gasto. Erro na prévia também recusa (falha fechada). Em observação, nada muda.

Também em imposição, ao concluir o login (`src/risco/rigorLogin.js`), faixa **alto** ou **muito_alto** (`RIGOR_LOGIN_A_PARTIR`) envia ao dono o aviso `atividade_incomum` (uma por `NOTIFICAR_A_CADA_MIN`, compartilhada com o aviso de negar) e atrasa a resposta em `ATRASO_LOGIN_MS` (alto 2 s, muito_alto 5 s). Em conta **sem MFA ativo**, o mesmo login também marca a conta como `mfa_obrigatorio` (sessão restrita até ativar o MFA). O texto do aviso não mostra pontuação nem sinais. Falha ao avisar não derruba o login.

### Negar no login só com sinal de ataque (calibração de 14/10/2026)

Os dados de 7 dias (53 logins) mostraram 5 "negar" no login. Quatro eram gente legítima: aparelho novo + rede nova (40 + 20 = 60, o limite), com ou sem `agente_diferente`, e um caso de senha errada + aparelho novo (65). Só um tinha sinal de ataque (`sucesso_apos_falhas_ip`). Como não há outro caminho de recuperação de conta, bloquear quem troca de celular e entra pelo 4G seria um bloqueio indevido.

Regra atual (`decisaoDoLogin` em `pontuacao.js`, lista `LOGIN_NEGAR_COM` em `config.js`): no **login**, a soma só nega se houver `sucesso_apos_falhas_ip`, `viagem_impossivel`, `credential_stuffing` ou regra dura; senão a decisão cai para `stepup` (que no login não é imposto). As pontuações e as faixas de rigor não mudam: aparelho novo + rede nova continua "alto" e, em imposição, gera aviso e atraso. Transferências não mudam. Lista vazia desliga o rebaixamento. A decisão sombra gravada em `eventos_risco` passa a refletir a regra, então os relatórios anteriores a esta data contam esses casos como "negar".

Também em imposição, o login de um IP com abuso (3 ou mais falhas em 15 min, ou credential stuffing) exige antes uma prova de trabalho (`src/provaTrabalho.js`, `428 PROVA_NECESSARIA`). Não usa a pontuação da conta, só o histórico do IP.

## O que ainda não existe

- **Fingerprint como identidade:** nunca. Hoje ele entra só como sinal fraco (`fingerprint_diferente`, `fingerprint_ausente`), calculado no navegador a partir de fuso, idioma, plataforma, núcleos, tela e densidade de pixels, sem canvas nem fontes. Vai no cabeçalho `X-Fingerprint` só nas chamadas de login e vira referência do dispositivo depois de um login completo. Dispositivo sem impressão gravada não é comparado.
- **IP de Tor ou datacenter:** depende de listas externas.
- **Honeypot:** não há campo armadilha nos formulários.
- **Geolocalização real:** agora vem da base local DB-IP City Lite (carregada em produção em 13/10/2026), então `viagem_impossivel` e `pais_novo` funcionam. Sem a base carregada, o resultado é nulo e os dois sinais não disparam.
- **Segundo fator:** sem TOTP, a faixa "pede MFA" não tem o que pedir. Por
  isso a imposição só deve ser ligada depois da parte 2.

## Falha do próprio motor

Na observação, um erro libera a operação e registra no log (o motor não pode
derrubar login nem transferência). Na imposição, um erro vira "pede segundo
fator": nunca libera nem nega às cegas.

## Privacidade (LGPD)

Finalidade: prevenção a fraude. `eventos_risco` guarda só a faixa do IP e uma
localização arredondada a 1 casa decimal (cerca de 11 km), com retenção de
90 dias (`npm run risco:purgar`, rodado com o administrador, pois o usuário
da aplicação não tem DELETE). Limitação conhecida: os sinais de falha de
login leem o IP inteiro de `logs_auditoria`, que já o guardava antes do motor.

## Como subir e como calibrar

1. **Depois do deploy** (o arquivo da migração só chega ao servidor com ele),
   aplicar a migração no SSH do App Service (Application):
   `cd /home/site/wwwroot && node db/migrar.js`. Se a pasta `/node_modules`
   estiver vazia, reiniciar o app antes. Entre o deploy e a migração o motor
   falha de forma segura (libera e loga `Falha no motor de risco`), e nada é
   registrado até a tabela existir.
2. Se a aplicação já usar o usuário `tuxcoin_app`, rodar `npm run papeis`
   de novo para dar `SELECT, INSERT` em `eventos_risco`.
3. Deixar em `observacao`, usar o app normalmente (e simular ataques de teste).
4. `npm run risco:relatorio -- 7` mostra quantas avaliações cairiam em cada
   faixa e quais sinais mais disparam. Se um sinal dispara demais em uso
   normal, baixar o peso em `config.js`.
5. Só depois de calibrar, e com o TOTP pronto, ligar a imposição. Pode ser por momento: `RISCO_MODO_ACAO=imposicao` liga só as transferências e deixa o login em observação; `RISCO_MODO=imposicao` liga tudo.

Relatório de 13/10/2026 (30 dias, 29 avaliações, quase tudo uso de teste): login 12 permitir, 13 segundo fator, 2 negar; ação (transferência) 2 permitir. Sinais: `dispositivo_novo` 14, `falhas_recentes` 4, `ip_faixa_nova` 2, `sucesso_apos_falhas_ip` 2, `agente_diferente` 1. Leituras: (1) no login só o `negar` tem efeito (o segundo fator do login vem do TOTP), então imposição no login só traria risco: `falhas_recentes` (25) + `sucesso_apos_falhas_ip` (30) já somam 55, e qualquer sinal extra (por exemplo um navegador novo) passa de 60 e nega quem errou a senha algumas vezes, sem recuperação de senha nem de acesso; (2) as transferências têm amostra mínima. Decisão (13/10/2026): ligar a imposição só nas transferências e manter o login em observação até haver recuperação de acesso e mais dados.

Observação de calibração (11/10/2026): `dispositivo_novo` sozinho (40) já cai
na faixa de segundo fator, que é o desejado. Mas o primeiro login de cada
navegador novo vai pedir o segundo fator depois da imposição, então vale
rever esse peso depois de alguns dias de uso real.

## Como foi testado

- `pontuacao.test.js`: faixas, soma, regra dura, distância e hora circular.
- `risco.test.js` (Postgres de verdade): primeiro acesso, login conhecido,
  dispositivo e rede novos, modo imposição, aviso único por janela, falhas e
  stuffing, viagem impossível (com e sem), destinatário novo, sessão em outro
  navegador, valor perto do limite, regra dura, operação interna, falha do
  motor e integração HTTP (login e transferência geram evento; a negação não
  vaza pontuação). Passa com o usuário administrador e com `tuxcoin_app`.

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
