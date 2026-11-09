<sub>[Documentação](../README.md) / Planejamento</sub>

# Autenticação adaptativa no login (proposta de desenho)

> Desenho do MFA adaptativo no login: reforçar ou dispensar o segundo fator conforme o risco, para a entrega final.

Status: proposta, nada implementado. Escrita em 13/10/2026 para revisão antes de qualquer código.

Decisão de 14/10/2026: a parte adaptativa (pular ou reforçar o segundo fator conforme o risco) fica **fora do pentest desta semana** e será implementada para a **entrega final, em 10/12/2026** (combinado com o professor). Até lá o login segue fixo: conta com MFA ativo sempre pede o código. O motor de risco continua pontuando e, em imposição, avisando e atrasando.

## Objetivo

Hoje o login é fixo: senha e, quando a conta tem MFA, o código do app, sempre. A ideia é o rigor acompanhar o risco do momento: em situação claramente normal, pedir menos; em situação suspeita, pedir mais, e nunca trancar quem consegue provar quem é.

O ponto que mais pesa é "pular o código do app em dispositivo confiável". Ele reduz atrito, mas é a única parte que **afrouxa** uma proteção que já existe. Por isso o desenho abaixo trata o pulo como a última fase, com várias travas, e desligado por padrão.

## O que já existe e o que falta

| Peça | Situação |
|---|---|
| Motor de risco no login (senha certa, antes da sessão) | Existe. Sinais: dispositivo novo, faixa de IP nova, navegador diferente, horário fora do padrão, falhas recentes, sucesso após falhas no IP, credential stuffing, viagem impossível |
| MFA por TOTP, códigos de recuperação, step-up | Existe e está em produção |
| Dispositivo identificado por cookie aleatório e HttpOnly | Existe. O cookie é a identidade; IP e navegador são só sinais |
| Localização por IP (viagem impossível, país novo) | **Não funciona em produção**: o contrato `geo` devolve `null` fora do desenvolvimento, porque não há base de IPs. Precisa de uma fonte real |
| Impressão digital do navegador (fingerprint) | Coletada no login como sinal fraco (`X-Fingerprint`), além do hash do User-Agent |
| Desafio anti-robô (CAPTCHA) | Não existe |
| Sessão restrita (só rotas do MFA e logout) | Existe, usada nas contas novas sem MFA ativo (seção 4.17 de `aplicacao.md`) |

## Princípios de segurança

1. **O pulo nunca vale para ações sensíveis.** Trocar senha, encerrar dispositivos, mexer no MFA e transferências continuam pedindo o step-up conforme já está. A sessão aberta sem código leva a marca `fator_login = confianca`, e o servidor trata essa sessão como "senha apenas" para o que for sensível.
2. **Confiança é concedida pelo usuário, depois de provar o segundo fator**, nunca automática. Uma caixa "Confiar neste dispositivo por 30 dias" aparece depois de um login com código correto.
3. **A confiança é um segredo próprio**, separado do cookie de dispositivo: aleatório, HttpOnly, Secure, SameSite, gravado só como hash, com validade curta e renovação em cada uso (rotação). Roubar a senha não basta; roubar só o cookie de dispositivo também não.
4. **Qualquer sinal fora do normal anula o pulo.** O pulo só vale com pontuação zero, não com "abaixo do limite".
5. **A confiança é revogada sozinha** em: troca de senha, desativar ou regenerar MFA, uso de código de recuperação, encerramento do dispositivo, mudança de conta para sessão restrita, e a cada 14 dias (código completo obrigatório de tempos em tempos, mesmo em dispositivo confiável).
6. **Falha sempre fecha.** Erro do motor, banco indisponível ou migração faltando significa pedir o código, nunca pular.
7. **Respostas iguais para o atacante.** O servidor não diz se o dispositivo era confiável nem qual regra disparou. A tela só mostra o que o usuário precisa.

## Faixas e o que cada uma faz

A pontuação continua sendo somada pelo motor atual. A mudança é o que o login faz com ela, só para contas **com MFA**.

| Faixa | Condição | O que acontece |
|---|---|---|
| Confiável | Dispositivo com confiança válida, nenhum sinal, últimos 14 dias com código completo | Entra só com a senha (pulo do código). Fase 3, desligada por padrão |
| Normal | Sem sinais graves | Senha e código, como hoje |
| Suspeito | Algum sinal (IP novo, navegador diferente, horário fora do padrão, dispositivo novo) | Senha e código, sem aceitar código de recuperação, mais aviso por notificação |
| Alto | Falhas recentes, sucesso após falhas no IP, stuffing, viagem impossível | Desafio anti-robô, atraso, senha e código (sem recuperação) e notificação |
| Muito alto | Stuffing confirmado, regras duras | Bloqueio temporário com espera crescente, aviso ao dono. Quem prova senha e código ainda entra depois da espera |

Contas **sem MFA** (antigas) com risco alto: **sessão restrita** (decisão de 13/10/2026). Entra, mas só alcança as rotas do MFA e o logout até ativar o segundo fator. Observação: quem só tem a senha também poderia ativar o próprio MFA e assumir a conta, mas isso já é verdade hoje para contas sem MFA, e fica registrado como risco conhecido a resolver com MFA obrigatório para todas.

## Regras novas de sinal (a desenhar com cuidado)

| Regra | Como funciona | Cuidado |
|---|---|---|
| Viagem impossível | Já existe; compara a localização do último evento com a atual e a velocidade necessária | **Não roda em produção sem uma base de IPs.** Opções: base GeoLite2 (MaxMind, gratuita com cadastro, arquivo local), ou um provedor por API. VPN e IP de operadora móvel geram falso positivo, então vale só como soma, nunca como única razão para negar |
| País novo | País diferente de todos os países vistos nos últimos 90 dias | Mesma dependência de base de IPs |
| Impressão digital do navegador | O front envia um hash de atributos estáveis (fuso, idioma, tela, plugins, canvas simplificado) e o servidor compara com o do dispositivo | **Nunca é identidade**, só sinal: é fácil de forjar e muda com atualização de navegador. Peso moderado. Precisa de aviso de privacidade, porque é dado de rastreamento (LGPD) |
| Comportamento | Intervalo entre digitar o e-mail e a senha, preenchimento instantâneo, tentativas rápidas demais | Fraco e contornável por quem automatiza bem. Peso baixo, usado para decidir se o desafio anti-robô aparece |
| Horário fora do padrão | Já existe | Mantém |
| Rede de saída suspeita (Tor, datacenter) | Lista externa de IPs | Depende de base externa; fase posterior |

Cada sinal novo ganha peso baixo no começo, **em observação**, e só passa a valer depois de olhar `npm run risco:relatorio`.

## Desafio anti-robô (CAPTCHA)

Aparece só no login de risco alto, não para todo mundo. Duas opções:

- **Cloudflare Turnstile**: gratuito, sem imagem para o usuário na maioria dos casos, exige uma chave do site, uma chave secreta (no Key Vault) e uma chamada do servidor ao Cloudflare. Depende de terceiro e de rede de saída.
- **Prova de trabalho própria** (como a biblioteca ALTCHA): o navegador resolve um cálculo leve. Sem terceiro, sem custo, sem dado pessoal, e cabe na linha "zero dependência" do projeto. Segura contra robô barato, mais fraca contra quem paga por poder de computação.

Recomendação: começar pela prova de trabalho própria (custo zero, sem terceiro) e deixar o Turnstile como evolução.

## Fases

1. **Observação ampliada, sem mudar o que o usuário vê.** Novos sinais em observação (fingerprint, comportamento), base de IPs se for aprovada, relatório separado por faixa. Corrige a calibração para quem erra a senha não ir para "negar". Sem mudança de fluxo.
2. **Rigor que só aperta.** Faixas Suspeito, Alto e Muito alto (sem recuperação, notificação, atraso, desafio anti-robô), sessão restrita para contas sem MFA. Nunca afrouxa nada, então é seguro ligar por momento (`RISCO_MODO_LOGIN`).
3. **Pulo do código em dispositivo confiável.** Só depois das fases 1 e 2 estarem calibradas, atrás de uma variável (`LOGIN_PULO_CODIGO=1`, desligada por padrão), com a confiança como segredo próprio, marca de sessão e todas as revogações acima.

## Testes que a fase 3 exige antes de ligar

- Senha certa e cookie de dispositivo roubado, sem o cookie de confiança: pede o código.
- Cookie de confiança roubado e usado de outro navegador ou outra faixa de IP: pede o código e revoga a confiança.
- Confiança depois de trocar a senha, regenerar ou desativar o MFA, usar código de recuperação: não pula.
- Confiança com 15 dias: não pula.
- Qualquer sinal ativo: não pula.
- Erro do banco ou do motor: não pula.
- Sessão aberta por pulo tentando transferir, trocar senha ou mexer no MFA: exige step-up.
- Resposta do servidor igual para dispositivo confiável e não confiável antes da senha certa.

## Decisões

Tomadas em 13/10/2026:

1. **Base de IPs: DB-IP City Lite**, arquivo local, sem consulta a serviço externo. Verificada com dados reais: traz país, cidade, latitude e longitude (IPv4 e IPv6), cerca de 127 MB. Só carrega com o SHA-256 aprovado em `GEO_DB_SHA256`. A MaxMind GeoLite2 ficou como alternativa (exige conta, chave e contrato com atualização obrigatória em até 30 dias).
2. **Fingerprint do navegador: sim**, como sinal de peso moderado, nunca como identidade, com aviso de privacidade.
3. **Anti-robô: prova de trabalho própria**, sem terceiro e sem custo. O Turnstile fica como evolução.
4. **Contas sem MFA com risco alto: sessão restrita.**
5. **Desenho:** as fases 1 e 2 (observação ampliada e rigor que só aperta) seguem. A fase 3 (pulo do código) continua condicionada às fases anteriores calibradas e à decisão abaixo.

Andamento:

- Fase 1, base de IPs: implementada (PR #45) e carregada em produção em 13/10/2026.
- Fase 1, fingerprint do navegador: implementado (sinal fraco, 15 e 10 pontos, em observação; aviso de privacidade na tela de login).
- Fase 1, país novo: implementado (peso 20, em observação).
- Fase 1, sinais de comportamento: implementado (`preenchimento_instantaneo`, 5 pontos; sinal muito fraco, só em observação).
- Fase 1, relatório por faixa: implementado (`npm run risco:relatorio` mostra normal, suspeito, alto e muito_alto).
- Fase 1, correção do IP com porta (PR #51): `geo_pais` e os sinais de falhas por IP passaram a funcionar em produção.
- Fase 1, calibração: feita em 14/10/2026 (o sinal por IP conta só falhas contra outras contas; ver `motor-risco.md`). **A fase 1 está completa.**
- Fase 2, item 1 (sem código de recuperação em login de risco): implementado em 14/10/2026, só vale com `RISCO_MODO_LOGIN=imposicao` (hoje desligado). **Decisão (Sara):** recusa a partir da faixa **alto**, não de suspeito, porque quem perdeu o celular costuma entrar de aparelho novo (suspeito) e hoje não há outro caminho de recuperação de conta. O desenho original dizia "a partir de suspeito"; fica registrado o desvio. Ajustável em `RECUPERACAO_RECUSADA_A_PARTIR` (`src/risco/config.js`).
- Fase 2, item 2 (notificação e atraso): implementado em 14/10/2026, só vale com `RISCO_MODO_LOGIN=imposicao`. Depois de senha e segundo fator conferidos, login de faixa **alto** ou **muito_alto** (`RIGOR_LOGIN_A_PARTIR`) avisa o dono (notificação `atividade_incomum`, no máximo uma por hora) e atrasa a resposta (`ATRASO_LOGIN_MS`: 2 s em alto, 5 s em muito_alto). Não nega nada. A auditoria do `login` ganha `rigor: <faixa>`.
- Calibração (14/10/2026): no login, `negar` só vale com sinal de ataque (`LOGIN_NEGAR_COM`); aparelho novo + rede nova vira step-up, com aviso e atraso em imposição. Detalhes em `motor-risco.md`.
- Fase 2, item 4 (sessão restrita): implementado em 14/10/2026, só vale com `RISCO_MODO_LOGIN=imposicao`. Login de faixa alto ou muito_alto numa conta **sem MFA ativo** marca a conta como `mfa_obrigatorio` (`exigirPorRisco`, `src/mfa/obrigatorio.js`): a sessão passa a alcançar só as rotas do MFA e o logout até ativar o segundo fator. Auditoria `conta_mfa_obrigatorio_por_risco` e notificação ao dono. Só aperta: quem já tem MFA ou já exige não muda. A marca fica até a pessoa ativar o MFA (não volta sozinha).
- Fase 2, item 3 (prova de trabalho anti-robô): implementado em 14/10/2026, só vale com `RISCO_MODO_LOGIN=imposicao`. **Desvio do desenho:** a prova não depende da faixa de risco da conta (que só existe depois da senha, tarde demais para barrar força bruta); depende do abuso do **IP** (3 ou mais senhas erradas em 15 min, ou credential stuffing) e vem antes de conferir a senha. Detalhes em `aplicacao.md`.

**Fase 2 completa** (recuperação por faixa, aviso e atraso, prova de trabalho, sessão restrita). Falta ligar a imposição no login, depois de calibrar com mais dados.

Ainda em aberto:

1. Prazo máximo de confiança (proposta: 30 dias, com código completo a cada 14).
2. Se vale construir o pulo do código (fase 3) ou parar nas fases 1 e 2, que já entregam a adaptação sem afrouxar nada.

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
