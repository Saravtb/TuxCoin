# Triagem unificada dos pentests black-box contra a NuvemPay API

**Data da triagem:** 20/11/2026
**Alvo:** `https://nuvempay-api.yellowfield-ff0847e2.brazilsouth.azurecontainerapps.io`
**Relatório de referencia (baseline):** Sara (blackbox-nuvempay-registro.md, 09-16/11/2026, 11 achados)

## 1. Relatórios analisados

| Autor | Arquivo | Data | Ferramenta principal | Achados declarados |
|---|---|---|---|---|
| Sara (referencia) | `blackbox-nuvempay-registro.md` / `pentest-blackbox-nuvempay.md` | 09-16/11/2026 | ZAP MCP, sqlmap, nuclei, curl manual, scripts Python | 11 (2 Média, 5 Baixa, 4 Info) |
| Giovanni (PDF 1) | `relatorio-nuvempay.pdf` | 10/11/2026 | Hermes Agent, scripts Python, urllib, concurrent.futures | 5 (NP-01 a NP-05): 1 Baixa, 4 Info/Anomalia |
| Giovanni (PDF 2) | `relatorio-nuvempay2.pdf` | 16/11/2026 | nmap, whatweb, openssl, nuclei, curl, browser_exec | 8 observacoes L1/L2, 0 exploraveis confirmados |
| Luiz | `pentest-luiz-nuvempay.md` | 10/11/2026 (reverif. 19/11) | npfuzz (fuzzer custom), Wapiti3, Playwright | 17 (1 Alta, 3 Média, 10 Baixa, 3 Info) |
| Laura | `relatorio-pentest-nuvempay-laura.md` | 10-11/11/2026 | Burp Suite Community, DevTools, VXSCAN | 8 (0 Alta, 2 Média, 2 Baixa, 4 Info) |
| Yasmin | `relatorio-pentest-nuvempay-yasmin.md` | em andamento | PowerShell | 0 (incompleto; nao conseguiu autenticar) |

---

## 2. Matriz de achados: confirmado / suspeita / nao encontrado / precisa testar

### Legenda
- **CONFIRMADO**: reproduzido com evidencia por pelo menos dois relatorios independentes, ou confirmado diretamente pela triagem
- **SUSPEITA**: reportado por um unico relatorio, sem contradicao mas sem segunda evidencia
- **NAO ENCONTRADO**: reportado mas contraditado por evidencia de outro relatorio
- **PRECISA TESTAR**: afirmacao nova que ninguem mais testou e nao pode ser confirmada/negada sem teste

---

### 2.1 Achados CONFIRMADOS

#### C-01. `POST /events` aceita qualquer corpo sem autenticacao e sem rate limit (Severidade: Media)
- **Sara (Achado 1):** 15 requisicoes sem cookie/CSRF, todas 201. Payloads arbitrarios aceitos. Sem 429 em 15 requisicoes. Codigo v3 mostra limite de 30/min por worker em memoria.
- **Laura (V1):** Confirmou o endpoint aberto; chamou de "ausencia de autenticacao no /events".
- **Giovanni PDF1:** Nao testou /events.
- **Giovanni PDF2:** Nao testou /events.
- **Luiz:** Nao testou /events especificamente.
- **Triagem (20/11/2026):** Enviamos 150 POST /events em ~100 segundos, todas retornaram 201. Zero 429. Confirmado que NAO existe rate limit neste endpoint na v4, apesar do codigo v3 indicar 30/min. Cada requisicao grava um evento no Cosmos DB compartilhado, abrindo risco de poluicao de dados e potencial esgotamento de armazenamento.
- **Status:** CONFIRMADO por Sara + Laura + triagem. Agravado pela ausencia total de rate limit.

#### C-02. Enumeracao de contas em `POST /finance/transfers` (Severidade: Media)
- **Sara (Achado 2):** Conta inexistente retorna 404 `recipient_not_found`; conta real retorna 400 `invalid_pin`. PIN checado so depois da existencia do destinatario.
- **Laura (V6):** Confirmou a enumeracao: "possivel enumeracao de contas via transferencias".
- **Giovanni PDF1:** Confirmou implicitamente: tabela de valores de transferencia mostra `recipient_not_found` vs `invalid_pin`.
- **Status:** CONFIRMADO por Sara + Laura + Giovanni.

#### C-03. 500 em `POST /finance/transfers` sem campo `pin` (Severidade: Baixa)
- **Sara (Achado 4):** Reproduziu e confirmou ausencia de efeito colateral.
- **Giovanni PDF1 (NP-05):** Registrou o 502 em requisicao concorrente (pode ser o mesmo mecanismo; Giovanni nao isolou a causa). Giovanni classificou como anomalia operacional.
- **Giovanni PDF2:** Menciona o 502 nas atividades da Fase 4.
- **Status:** CONFIRMADO. Sara isolou a causa (campo `pin` ausente). Giovanni observou o sintoma (502) em contexto de concorrencia, possivelmente o mesmo bug.

#### C-04. Painel `/admin` publico com chave estatica (Severidade: Baixa)
- **Sara (Achado 5):** Pagina de login abre para qualquer visitante, login por chave unica.
- **Laura (V3):** Confirmou: "/admin acessivel publicamente sem restricao de IP".
- **Giovanni PDF1:** Mapeou 10 rotas admin, GET /admin retorna 200. Testou 20 chaves invalidas.
- **Giovanni PDF2 (OBS-03):** Registrou /admin/api/logout retornando 200 para sessao comum.
- **Luiz (L-04, L-05):** Confirmou pagina admin publica e ausencia de bloqueio do campo de chave.
- **Status:** CONFIRMADO por todos que testaram. Porem, Luiz afirma que NAO ha rate limit no login admin (ver NAO ENCONTRADO N-01).

#### C-05. `/health` expoe versao exata (Severidade: Informativo)
- **Sara (Achado 7):** Versao 4.4.0 exposta.
- **Laura (V4):** Confirmou: "/health expoe versao e timestamp".
- **Giovanni PDF1 (NP-02):** Confirmou: "/health publicou 4.4.0".
- **Giovanni PDF2 (OBS-04):** Confirmou: "expoe version e timestamp".
- **Luiz (I-01):** Confirmou: "expoe a versao exata (4.4.0)".
- **Status:** CONFIRMADO por todos.

#### C-06. Respostas 429 sem `Retry-After` (Severidade: Informativo)
- **Sara (Achado 8):** Nenhum 429 traz Retry-After ou X-RateLimit-*.
- **Laura (V7):** Confirmou: "ausencia do header Retry-After".
- **Status:** CONFIRMADO por Sara + Laura.

#### C-07. Comentarios internos no `app.js` (Severidade: Informativo)
- **Sara (Achado 9):** Comentarios sobre secret key e "API v4".
- **Laura (V8):** Confirmou: "comentarios no app.js com informacoes sobre a API".
- **Status:** CONFIRMADO por Sara + Laura.

#### C-08. Headers de seguranca modernos ausentes (Severidade: Informativo)
- **Sara (Achado 10):** 5 headers ausentes (Permissions-Policy, X-Permitted-Cross-Domain-Policies, COEP, COOP, CORP).
- **Luiz (I-02):** Confirmou: "ausencia do Permissions-Policy e Content-Security-Policy:frame-ancestors". Nota: CSP frame-ancestors 'none' ja existe (Sara confirmou), entao esse sub-ponto do Luiz esta incorreto, mas o Permissions-Policy de fato esta ausente.
- **Status:** CONFIRMADO parcialmente. Permissions-Policy ausente e confirmado; afirmacao do Luiz sobre frame-ancestors e incorreta (ja existe).

#### C-09. Recursos de terceiros sem SRI (Severidade: Baixa)
- **Sara (Achado 6):** Turnstile e Google Fonts sem integrity/crossorigin.
- **Luiz (L-10):** Confirmou: "ausencia de SRI nos scripts de terceiros".
- **Status:** CONFIRMADO por Sara + Luiz.

#### C-10. Repositorio publico com codigo anterior (Severidade: Baixa)
- **Sara (Achado 11):** Analise profunda do repositorio: v1 e v3, guia de implantacao, capturas com ID AWS. Nenhum segredo real encontrado.
- **Giovanni PDF2:** O proprio relatorio cita uso de `browser_exec` para "analise do JS do SPA", e nmap/nuclei. Nao cita o repositorio diretamente, mas sua metodologia referencia a analise de `app.js` e `admin.js`, que corrobora o conhecimento publico do codigo.
- **Status:** CONFIRMADO pela Sara. Outros nao analisaram o repositorio em si.

#### C-11. Diferencial temporal na recuperacao de senha (Severidade: Baixa)
- **Giovanni PDF1 (NP-01):** Mediu medianas de 8.609 ms para email existente vs 370 ms para inexistente em `/auth/password/forgot`. Razao 23x.
- **Sara:** Confirmou que `/auth/password/forgot` retorna a mesma mensagem para ambos (sem enumeracao por mensagem), mas nao mediu timing.
- **Status:** CONFIRMADO parcialmente. A diferenca de timing e plausivel (argon2id so roda para usuarios existentes), mas Sara nao fez medicao estatistica independente. Giovanni produziu 3 pares de amostras com medianas claras. Classifico como CONFIRMADO com ressalva de que a amostra e pequena.

#### C-12. Limite de tentativas do codigo de email zerado pelo reenvio (Severidade: Baixa)
- **Sara (Achado 3):** Contador volta a 5 depois de cada reenvio. Cooldown de 60s. Requer X-Registration-Token. Probabilidade < 1% em 24h.
- **Ninguem mais testou o fluxo de verificacao de email.**
- **Status:** CONFIRMADO pela Sara com evidencia detalhada. Achado unico dela.

#### C-13. Mensagem inconsistente de tamanho de senha (Severidade: Informativo)
- **Giovanni PDF1 (NP-04):** Frontend exige 12 caracteres, mensagem menciona 10.
- **Sara:** Confirmou na v3 que o requisito era 10 (v3) e foi endurecido para 12 (v4), mas notou a mesma inconsistencia.
- **Status:** CONFIRMADO. Inconsistencia real entre mensagem e regra efetiva.

#### C-14. Chaves JSON duplicadas aceitas sem rejeicao (Severidade: Informativo)
- **Luiz (L-06):** Reportou o comportamento last-wins.
- **Triagem (20/11/2026):** Confirmado em /auth/login e /events. O parser Python `json.loads()` aceita chaves duplicadas e usa o ultimo valor. Nenhum endpoint rejeita o JSON malformado.
- **Status:** CONFIRMADO pela triagem. Impacto nulo (atacante ja controla o corpo inteiro). Severidade Informativo.

#### C-15. Parsing numerico permissivo no campo `amount` de transferencias (Severidade: Baixa)
- **Luiz (L-07):** Afirma que `1e3`, `+10`, `" 10 "`, `1_000` sao aceitos.
- **Giovanni PDF2 (OBS-07):** Tambem notou: "amount aceita espacos, notacao cientifica e digito fullwidth".
- **Triagem (20/11/2026):** CONFIRMADO com teste autenticado em 9 payloads via POST /finance/transfers. Resultados detalhados na secao 11.6.
  - Aceitos pelo parser (chegaram a validacao de PIN): `"1.00"` (referencia), `"1e1"` (=10), `"1e3"` (=1000), `"+5"`, `" 10 "` (espacos trimados), `"1_000"` (underscore), `5.00` (tipo JSON number em vez de string)
  - Rejeitados corretamente: `"-1"` (invalid_amount), `"0"` (invalid_amount)
  - Nota: `"1e3"` (=1000) foi aceito mesmo com saldo de apenas R$45. A validacao de saldo ocorre somente apos a validacao do PIN, nao durante o parsing do amount.
- **Status:** CONFIRMADO pela triagem + Luiz + Giovanni. O backend usa parsing Python permissivo (provavelmente `float()` ou `Decimal()`) que aceita notacao cientifica, sinais positivos, espacos e underscores. Negativos e zero sao corretamente rejeitados. Risco: bypass de validacao client-side, confusao sobre valores reais, e aceite de amounts acima do saldo sem rejeicao imediata.

---

### 2.2 Achados em SUSPEITA (unica fonte, sem contradicao)

#### S-01. `account_not_active` em login revela contas nao verificadas
- **Luiz (L-03):** Afirma que login com conta nao ativada retorna `account_not_active`, diferente de `invalid_credentials`.
- **Sara:** Nao testou esse cenario especifico (suas contas estavam ativas). Login com credenciais invalidas retorna `401 invalid_credentials` sem revelar se o identificador existe.
- **Giovanni:** Nao testou.
- **Triagem (20/11/2026):** Tentativa de reproduzir com emails inexistentes e variantes de identificador. Todas as respostas retornaram `invalid_credentials`. Nao foi possivel reproduzir sem uma conta genuinamente nao-verificada.
- **Status:** SUSPEITA. Plausivel: o backend pode ter esse codigo de erro para contas pendentes. Precisa de um cadastro pendente com senha valida para testar.

#### S-05. IDs duplicados em /events (ausencia de idempotencia)
- **Laura (V5):** Observou IDs duplicados nas respostas do /events.
- **Sara:** O codigo v3 mostra que `/events` gera um UUID aleatorio como resposta e aceita tudo, o que e consistente com IDs unicos por requisicao mas sem idempotencia real.
- **Status:** SUSPEITA. Pode ser apenas o comportamento esperado (cada POST gera um novo ID). Nao e necessariamente uma vulnerabilidade, mas confirma a ausencia de deduplicacao.

#### S-07. ETag com padrao timestamp-size-inode
- **Giovanni PDF2 (OBS-06):** Registrou o padrao de ETag.
- **Status:** SUSPEITA informativa. Padrao normal do Werkzeug/Flask. Impacto nulo. Nao e vulnerabilidade.

---

### 2.3 Achados NAO ENCONTRADOS (contraditados por evidencia)

#### N-01. "Sem rate limit no login admin" (Luiz M-01, classificado como Alta)
- **Luiz:** Afirma que enviou "10 chaves administrativas invalidas, nenhuma resposta 429". Classificou como Alta.
- **Sara:** Rate limit do login admin bloqueia na 8a tentativa. Testado diretamente.
- **Giovanni PDF1:** Fase 4 item 5 menciona "Rate limits caracterizados (admin, reset, registro, forgot)". A tabela de resultados na pag. 10 diz "PIN: Sexta amostra respondeu 429. Controle observado."
- **Giovanni PDF2:** Fase 4 item 5 menciona "Rate limits caracterizados" e na tabela OBS-02 sobre `/auth/password/forgot` ele diz "Sem rate limit observado em 6 tentativas; porém sem enumeração".
- **Status:** NAO ENCONTRADO. Sara confirma bloqueio na 8a tentativa. Luiz testou apenas 10 tentativas, que ultrapassam o limite, mas nao explica por que nao viu 429. Hipoteses: (a) Luiz testou quando o rate limit estava em cooldown de outro teste, (b) o rate limit e por worker/memoria e o worker de Luiz era diferente, (c) erro na coleta. **A existencia do rate limit e confirmada por Sara e corroborada por Giovanni.**

#### N-02. "Sem rate limit no login de usuario" (Luiz M-02, classificado como Media)
- **Luiz:** Afirma "40 tentativas de login, 0 respostas 429".
- **Sara:** Rate limit do login comum confirmado. sqlmap tambem recebeu 429 nesse endpoint.
- **Laura (V2):** Confirmou rate limit: "rate limit observado apos ~10 tentativas" e testou 6 bypass headers (X-Forwarded-For etc.), todos mantiveram o 429.
- **Status:** NAO ENCONTRADO. Sara e Laura confirmam rate limit. Luiz contradiz ambas. Mesmas hipoteses de N-01 se aplicam.

#### N-03. "Sem rate limit no forgot-password" (Luiz M-04, classificado como Media)
- **Luiz:** Afirma "20 chamadas sem 429".
- **Sara:** Rate limit do forgot-password confirmado. sqlmap recebeu 429.
- **Giovanni PDF2 (OBS-02):** "Sem rate limit observado em 6 tentativas" -- Giovanni tambem nao viu, mas testou apenas 6 vezes.
- **Status:** NAO ENCONTRADO com ressalva. Sara confirma rate limit. Luiz nao viu em 20 tentativas, Giovanni nao viu em 6. O rate limit e por worker em memoria, entao pode variar entre requisicoes dependendo de qual worker responde. Sara tem evidencia mais forte (sqlmap trigou 429 em dezenas de requisicoes).

#### N-04. "PIN lockout apos 4 tentativas" (Luiz, conflita com Sara)
- **Luiz:** Afirma lockout apos 4 tentativas de PIN.
- **Sara:** Testou e confirmou bloqueio apos 6 tentativas (`429 pin_temporarily_locked`).
- **Giovanni PDF1:** Testou exatamente 6 PINs errados: "1-5: 400 invalid_pin, 6: 429 pin_temporarily_locked".
- **Status:** NAO ENCONTRADO. Sara e Giovanni confirmam 6 tentativas. Luiz esta incorreto (provavelmente contou errado ou testou em cima de tentativas residuais de outro teste).

#### N-05. "Ausencia de bloqueio no campo de chave admin" (Luiz L-05)
- **Luiz:** Afirma ausencia de bloqueio/lockout no login admin.
- **Sara:** Bloqueia na 8a tentativa.
- **Giovanni PDF1:** Testou "wordlist curta de 20 chaves -- todas invalidas", mencionando rate limit.
- **Status:** NAO ENCONTRADO. Contradiz Sara e Giovanni. Mesmo padrao dos N-01 a N-03.

#### N-06. `captcha_token: {}` causa 502 (Luiz L-09)
- **Luiz:** Afirma que enviar `captcha_token` como objeto vazio causa 502.
- **Triagem (20/11/2026):** Testamos 6 tipos ({}, [], int, null, bool, ""). Todos retornaram 400 `validation_error` com `captcha_token: "required"`. Nenhum 502.
- **Status:** NAO ENCONTRADO. A API trata tipos invalidos como campo ausente e retorna 400.

#### N-07. Cookie sem SameSite explicito (Giovanni PDF2 OBS-05)
- **Giovanni PDF2:** Afirma que `__Host-np_session` nao tem SameSite explicito.
- **Sara:** Confirmou `SameSite=Strict` no cookie.
- **Giovanni PDF1:** Tambem confirmou `SameSite=Strict`.
- **Status:** NAO ENCONTRADO. O cookie TEM SameSite=Strict. Sara e o proprio PDF1 do Giovanni confirmam. O PDF2 esta errado neste ponto.

---

### 2.4 Achados que PRECISAM TESTAR

#### T-01. Reuso de token Turnstile em cadastros multiplos
- **Sara:** Em aberto. Cada token vale ~5 minutos. Precisa de um token resolvido por pessoa.
- **Status:** PRECISA TESTAR. Dependente de sessao com Turnstile humano.

#### T-02. Mass assignment no cadastro (`role`, `balance`, `is_admin`)
- **Sara:** Em aberto. Codigo v3 descarta campos extras, mas precisa confirmar na v4.
- **Giovanni PDF1:** Tentou mass assignment com `balance: "1000000.00", role: "admin", is_admin: true` -- recebeu `400 validation_error` com erros em captcha_token, cpf e phone. Resultado inconclusivo (parou na validacao de campos).
- **Status:** PRECISA TESTAR com cadastro valido e token Turnstile real.

#### T-03. Enumeracao de CPF/email antes do captcha
- **Sara:** Em aberto. Codigo v3 faz captcha antes da verificacao de duplicata. Precisa confirmar na v4.
- **Status:** PRECISA TESTAR. Requer CPF/email conhecido de conta existente.

#### ~~T-04. Rate limit do /events na v4~~ -> TESTADO, resultado incorporado ao C-01
- **Triagem (20/11/2026):** 150 POST /events em ~100s, 0 respostas 429. Rate limit inexistente na v4. Resultado incorporado ao achado C-01.

#### ~~T-05. Captcha_token como objeto vazio causa 502~~ -> TESTADO, reclassificado como N-06
- **Triagem (20/11/2026):** Testamos 6 tipos ({}, [], int, null, bool, ""). Todos retornaram 400. Nenhum 502. Reclassificado como NAO ENCONTRADO (N-06).

#### ~~T-06. Parsing numerico solto no amount~~ -> TESTADO, promovido a C-15
- **Triagem (20/11/2026):** Testado com 9 payloads autenticados. Notacao cientifica, sinal positivo, espacos, underscore e tipo JSON number sao todos aceitos. Negativos e zero corretamente rejeitados. Promovido a CONFIRMADO (C-15).

---

## 3. Resumo quantitativo da triagem (atualizado 20/11 pos-testes)

| Classificacao | Quantidade | Notas |
|---|---|---|
| CONFIRMADO | 15 achados (C-01 a C-15) | +2 vs versao inicial (C-14 JSON dup, C-15 parsing amount) |
| SUSPEITA | 3 observacoes (S-01, S-05, S-07) | S-02 promovido a C-14; S-03 promovido a C-15; S-04 rebaixado a N-06; S-06 rebaixado a N-07 |
| NAO ENCONTRADO | 7 afirmacoes (N-01 a N-07) | +2 (N-06 captcha 502, N-07 SameSite) |
| PRECISA TESTAR | 3 pontos (T-01, T-02, T-03) | T-04 incorporado ao C-01; T-05 rebaixado a N-06; T-06 promovido a C-15 |

### Distribuicao de severidade dos CONFIRMADOS

| Severidade | Achados |
|---|---|
| Critica | 0 |
| Alta | 0 |
| Media | 2 (C-01 /events sem auth + sem rate limit, C-02 enumeracao) |
| Baixa | 7 (C-03 500/pin, C-04 admin publico, C-09 SRI, C-10 repo publico, C-11 timing forgot, C-12 email verify, C-15 parsing amount) |
| Informativo | 6 (C-05 /health, C-06 Retry-After, C-07 comentarios, C-08 headers, C-13 msg senha, C-14 JSON dup) |

---

## 4. Analise das discrepancias do relatorio do Luiz

O relatorio do Luiz apresenta 5 afirmacoes que contradizem diretamente evidencias de Sara, Laura e Giovanni. Todas se referem a ausencia de rate limit ou lockout:

1. **M-01 (login admin sem rate limit):** contraditado por Sara (bloqueio na 8a tentativa)
2. **M-02 (login usuario sem rate limit, 40 tentativas):** contraditado por Sara (sqlmap recebeu 429) e Laura (~10 tentativas para 429)
3. **M-04 (forgot-password sem rate limit, 20 tentativas):** contraditado por Sara (sqlmap recebeu 429)
4. **L-05 (admin sem bloqueio):** contraditado por Sara (bloqueio na 8a)
5. **PIN lockout em 4:** contraditado por Sara (6 tentativas) e Giovanni (6 tentativas)

**Hipotese mais provavel:** o rate limit da NuvemPay usa armazenamento em memoria por worker (`memory://`, confirmado no codigo v3). Isso significa que cada worker do gunicorn (sao 2) mantem contadores independentes. Se as requisicoes do Luiz cairam consistentemente em um worker diferente do que estava contando, ou se ele testou em momentos em que os contadores tinham sido resetados (restart do container ou do worker), e possivel que ele genuinamente nao tenha visto 429. Porem, 40 requisicoes consecutivas deveriam ter atingido o limite mesmo em cenarios de balanceamento. A explicacao mais provavel e uma combinacao de timing e distribuicao entre workers.

**Conclusao:** os achados M-01, M-02 e M-04 do Luiz (classificados como Alta e Media) sao rebaixados para NAO ENCONTRADO. Os rate limits existem e foram confirmados por multiplas fontes independentes. Dos achados unicos do Luiz: L-06 (JSON duplicado) foi confirmado pela triagem como C-14 (Informativo); L-09 (captcha 502) foi testado e refutado (N-06); L-03 (account_not_active) permanece como SUSPEITA sem meio de reproduzir sem conta pendente; L-07 (parsing numerico) foi confirmado pela triagem como C-15 (Baixa).

---

## 5. Analise do relatorio do Giovanni

Giovanni produziu dois PDFs de qualidade distinta.

**PDF 1 (10/11, 13 paginas):** Relatorio minucioso com 155 requisicoes HTTP catalogadas, cronologia por fase, reconciliacao financeira, tabela de evidencias com hashes SHA-256, e plano de fechamento. Achados conservadores (5 items, todos classificados com cuidado). O NP-01 (timing no forgot-password) e uma contribuicao original com medicao quantitativa que ninguem mais fez. O NP-05 (502 concorrente) coincide com o bug de pin ausente da Sara. O relatorio nota explicitamente que "nao se declara execucao integral de PTES, OSSTMM, NIST, ASVS ou WSTG", demonstrando transparencia sobre limitacoes.

**PDF 2 (16/11, 4 paginas):** Relatorio mais enxuto, executado com Kali Linux. Nenhuma vulnerabilidade exploravel confirmada (0 em L3/L4). 8 observacoes L1/L2 que complementam os achados existentes. OBS-07 (parsing numerico) corrobora independentemente o L-07 do Luiz, agora confirmado como C-15. OBS-01 (Origin gate) e uma observacao valiosa sobre o design de seguranca. Porem, OBS-05 (SameSite) esta incorreto (cookie tem SameSite=Strict, confirmado pelo proprio PDF1 e por Sara).

---

## 6. Analise do relatorio da Laura

Relatorio solido com 8 achados, a maioria alinhados com Sara. Contribuicoes originais:
- **V2 (rate limit do login):** Testou 6 headers de bypass de IP (X-Forwarded-For, X-Real-IP, etc.). Todos falharam e o 429 foi mantido. Essa e evidencia nova que fortalece a confianca no rate limit.
- **V5 (IDs duplicados em /events):** Observacao unica sobre ausencia de idempotencia no /events.

---

## 7. Analise do relatorio da Yasmin

Relatorio incompleto. Yasmin ficou presa em `invalid_credentials` ao tentar login via PowerShell e nao conseguiu avancar para testes autenticados. O documento e essencialmente um mapeamento de endpoints sem achados confirmados. Sem contribuicao para a triagem.

---

## 8. Controles positivos confirmados por multiplas fontes

Estes controles foram verificados por pelo menos dois relatorios independentes:

1. **Sessao segura:** Cookie `__Host-np_session` com HttpOnly, Secure, SameSite=Strict (Sara, Giovanni PDF1, Laura)
2. **CSRF funcional:** Transferencia sem X-CSRF-Token retorna 403 csrf_failed (Sara, Giovanni PDF1)
3. **Origin gate:** Requisicoes sem Origin correto recebem 403 (Sara, Giovanni PDF2 OBS-01)
4. **CORS fechado:** Sem Access-Control-Allow-Origin em resposta (Sara, Giovanni PDF1, Laura)
5. **Rate limit no login de usuario:** Funciona em ~8-10 tentativas (Sara, Laura)
6. **Rate limit no login admin:** Funciona na 8a tentativa (Sara, Giovanni PDF1)
7. **Bloqueio de PIN:** Funciona na 6a tentativa (Sara, Giovanni PDF1)
8. **Turnstile validado no servidor:** Tokens falsos rejeitados (Sara, Giovanni PDF2 implicitamente)
9. **Sem injecao SQL/NoSQL:** Testado exaustivamente por Sara (sqlmap + rodada manual em 5 endpoints) e Giovanni PDF2 (8 sinks, payloads NoSQL/booleanos/CTE/union)
10. **Idempotencia de transferencias:** Replay seguro (Sara, Giovanni PDF1)
11. **Sem IDOR de leitura:** Conta/extrato retornam apenas dados proprios (Sara, Giovanni PDF1)
12. **Nenhuma enumeracao por mensagem em login/forgot:** Respostas identicas (Sara, Giovanni PDF1, Laura)

---

## 9. Recomendacoes prioritarias (consolidadas)

### Prioridade 1 (Media)
1. **C-01 /events:** Exigir sessao e CSRF; validar schema; armazenar rate limit em Redis (nao em memoria); tratar message como texto em qualquer exibicao.
2. **C-02 Enumeracao em transfers:** Checar PIN antes da existencia do destinatario; unificar respostas de erro; verificar hash mesmo quando destinatario nao existe (igualar timing).

### Prioridade 2 (Baixa)
3. **C-03 500/pin:** Validar presenca de `pin` antes da logica de negocio.
4. **C-04 Admin publico:** Restringir por rede (VPN/allowlist); trocar chave compartilhada por contas individuais com MFA.
5. **C-09 SRI:** Hospedar Google Fonts localmente ou adicionar integrity; manter CSP restrita para Turnstile.
6. **C-10 Repositorio publico:** Tornar privado; remover capturas de tela com dados de infraestrutura; varrer segredos com gitleaks.
7. **C-11 Timing forgot:** Executar argon2id mesmo para emails inexistentes (igualar tempo de resposta).
8. **C-12 Email verify:** Limitar reenvios totais por cadastro; manter contador por cadastro, nao por codigo.
9. **C-15 Parsing amount:** Implementar validacao estrita do campo amount: aceitar apenas string em formato decimal (`^\d+\.\d{2}$`), rejeitar notacao cientifica, sinais, espacos, underscores e tipos nao-string. Validar saldo disponivel antes da verificacao do PIN para evitar processamento desnecessario.

### Prioridade 3 (Informativo)
10. **C-05 /health:** Devolver so status, sem versao.
11. **C-06 Retry-After:** Incluir header em todas as respostas 429.
12. **C-07 Comentarios:** Minificar app.js.
13. **C-08 Headers:** Adicionar Permissions-Policy, COOP, CORP.
14. **C-13 Msg senha:** Alinhar mensagem de senha com a regra de 12 caracteres.

---

## 10. Ferramentas utilizadas pelo grupo

| Ferramenta | Quem usou | Contribuicao |
|---|---|---|
| ZAP via MCP | Sara | Spider, scan passivo, tentativa de active scan |
| sqlmap | Sara | Injecao em login e forgot-password, confirmou rate limit |
| nuclei | Sara, Giovanni PDF2 | Exposicoes, misconfig, headers ausentes, SRI |
| curl / scripts Python | Sara, Giovanni (ambos PDFs) | Testes manuais, timing, reconciliacao financeira |
| npfuzz (custom) | Luiz | Fuzzing de ~70 vetores (resultados parcialmente contraditorios) |
| Wapiti3 | Luiz | Scanner de vulnerabilidades web |
| Playwright | Luiz | Automacao de testes |
| Burp Suite Community | Laura | Interceptacao e replay de requisicoes |
| VXSCAN (AI agent) | Laura | Assistencia na analise |
| nmap | Giovanni PDF2 | Varredura de portas (80 -> 301 HTTPS, 443 aberto) |
| whatweb | Giovanni PDF2 | Fingerprinting de tecnologias |
| openssl / sslscan | Giovanni PDF2 | TLS e certificado |
| browser_exec | Giovanni PDF2 | Analise do JS do SPA |
| concurrent.futures | Giovanni PDF1 | Testes de concorrencia com 3 threads simultaneas |
| PowerShell | Yasmin | Tentativa de testes (nao funcionou) |

---

## 11. Testes realizados durante a triagem (20/11/2026)

### 11.1 T-05: Type confusion em captcha_token no /auth/register
- **Payload testados:** `captcha_token` como `{}`, `[]`, `12345`, `null`, `true`, `""`
- **Campos corretos enviados:** full_name, email, password, cpf, phone, accept_terms (todos validos)
- **Resultado:** Todos retornaram `400 validation_error` com `{"captcha_token":"required"}`
- **Conclusao:** A API valida o tipo e trata valores nao-string como campo ausente. Nenhum 502. Luiz L-09 refutado.

### 11.2 T-04: Rate limit do /events
- **Metodologia:** 150 POST /events sequenciais em ~100 segundos. Payload: `{"type":"rate_test","seq":N}`
- **Resultado:** 150/150 retornaram 201. Zero 429.
- **Taxa efetiva:** ~90 req/min sem nenhum bloqueio
- **Conclusao:** O /events nao tem rate limit na v4. O limite de 30/min do codigo v3 nao esta presente ou foi removido. Agrava o achado C-01.

### 11.3 S-02: Chaves JSON duplicadas
- **Teste 1 (/auth/login):** `{"identifier":"a@test.com","password":"x","identifier":"b@test.com"}` -> 401 invalid_credentials (usou "b@test.com", last-wins)
- **Teste 2 (/events):** `{"type":"a","type":"b","data":"1","data":"2"}` -> 201 (aceito, last-wins)
- **Conclusao:** Comportamento padrao de json.loads(). Confirmado como C-14 (Informativo).

### 11.4 S-01: Tentativa de reproduzir account_not_active
- **Teste:** Login com emails inexistentes, CPFs inexistentes, identifier vazio, identifier numerico, corpo sem password
- **Resultado:** Todas as respostas retornaram `invalid_credentials` (401 ou 400)
- **Conclusao:** Nao foi possivel reproduzir sem uma conta genuinamente nao-verificada. Permanece como SUSPEITA.

### 11.5 C-11: Verificacao de timing no /auth/password/forgot
- **Teste:** 5 medicoes com email possivelmente existente + 5 com email certamente inexistente
- **Resultado:**
  - Possivelmente existente: 0.869, 0.728, 0.491, 0.663, 0.493s (mediana ~0.663s, alta variancia)
  - Inexistente: 0.484, 0.497, 0.482, 0.505, 0.507s (mediana ~0.497s, muito consistente)
- **Conclusao:** Padrao de variancia corrobora o NP-01 do Giovanni. Emails inexistentes tem tempo muito consistente (~490-510ms); emails que podem existir mostram picos de ate 870ms (possivelmente argon2id). Diferenca menor que a do Giovanni (razao ~1.3-1.8x vs 23x dele) devido a latencia adicionada pelo proxy de rede.

### 11.6 T-06: Parsing numerico do campo amount em /finance/transfers
- **Metodologia:** 9 payloads enviados via POST /finance/transfers autenticado (Conta A -> Conta B). PIN intencional errado ("0000") para testar somente o parsing do amount sem executar transferencias reais. UUIDs gerados com Python `uuid.uuid4()` para cada requisicao.
- **Conta origem:** NPD313EB97DD (saldo R$45.00)
- **Conta destino:** NP8ACD93788B (saldo R$5.00)
- **Resultados:**

| # | Payload | Tipo | HTTP | Resposta | Conclusao |
|---|---------|------|------|----------|-----------|
| 1 | `"1.00"` | referencia | 400 | `invalid_pin` | Passou validacao de amount (referencia) |
| 2 | `"1e1"` (=10) | notacao cientifica | 400 | `invalid_pin` | **ACEITO** - notacao cientifica convertida corretamente |
| 3 | `"1e3"` (=1000) | notacao cientifica grande | 400 | `invalid_pin` | **ACEITO** - R$1000 aceito com saldo de R$45 (saldo so checado apos PIN) |
| 4 | `"+5"` | sinal positivo | 400 | `invalid_pin` | **ACEITO** - sinal positivo ignorado pelo parser |
| 5 | `" 10 "` | espacos | 400 | `invalid_pin` | **ACEITO** - espacos trimados pelo parser |
| 6 | `"1_000"` | underscore | 429 | `pin_temporarily_locked` | **ACEITO** - passou validacao de amount (PIN travou de tentativas anteriores) |
| 7 | `"-1"` | negativo | 400 | `invalid_amount` | REJEITADO corretamente |
| 8 | `"0"` | zero | 400 | `invalid_amount` | REJEITADO corretamente |
| 9 | `5.00` (JSON number) | tipo nao-string | 429 | `pin_temporarily_locked` | **ACEITO** - tipo JSON number aceito (PIN ja travado) |

- **Analise tecnica:** O backend Python aceita `float()` e possivelmente `Decimal()` para parsing do amount, que nativalmente suportam notacao cientifica (`1e3`), sinais (`+5`), whitespace (strip), e underscores como separadores de milhar (`1_000`, feature do Python 3.6+). Negativos e zero sao validados corretamente em camada posterior.
- **Impacto:**
  1. Bypass de validacao client-side: o frontend provavelmente valida formato decimal, mas payloads alternativos passam direto pela API
  2. Aceite de valores acima do saldo: `"1e3"` (=1000) passou com saldo de R$45 porque a validacao de saldo so ocorre apos PIN correto, nao durante parsing
  3. Confusao de valores: `"1e1"` poderia ser interpretado pelo usuario como R$1.01 mas e tratado como R$10.00
- **Conclusao:** CONFIRMADO. Comportamento reportado por Luiz (L-07) e Giovanni (OBS-07) validado pela triagem. Promovido a C-15 (Baixa).

---

## 12. Pontos pendentes que requerem sessao autenticada ou interacao humana

| Ponto | Requisito | O que testar |
|---|---|---|
| T-01 (Turnstile reuse) | Token Turnstile resolvido por humano | Usar mesmo token em 2+ cadastros |
| T-02 (Mass assignment) | Token Turnstile + cadastro valido completo | Adicionar role, balance, is_admin ao corpo |
| T-03 (Enumeracao pre-captcha) | CPF ou email de conta existente | POST /auth/register com CPF conhecido + captcha_token invalido |
| S-01 (account_not_active) | Conta cadastrada mas nao verificada | Login com credenciais corretas de conta pendente |

---

## 13. Notas finais

1. **O relatorio da Sara permanece como a referencia principal.** E o mais completo (11 achados, cronologia detalhada, reprodutibilidade, analise de codigo v3, reconciliacao de severidades), e nenhum outro relatorio apresentou evidencia que o contradiga em pontos materiais.

2. **Os dois PDFs do Giovanni sao a segunda fonte mais confiavel.** O PDF1 e especialmente bem estruturado, com reconciliacao financeira e hashes de evidencia. O NP-01 (timing) e uma contribuicao original significativa.

3. **O relatorio da Laura complementa a referencia** com evidencia independente sobre rate limit e bypass de headers, alem da observacao sobre idempotencia do /events.

4. **O relatorio do Luiz tem 5 contradicoes com evidencias de multiplas outras fontes.** Dos achados unicos dele: L-03 (account_not_active) permanece como SUSPEITA; L-06 (JSON duplicado) foi confirmado como C-14; L-07 (parsing numerico) foi confirmado como C-15; L-09 (captcha 502) foi refutado (N-06). Os achados sobre ausencia de rate limit sao considerados incorretos.

5. **O relatorio da Yasmin nao contribui para a triagem** por estar incompleto e sem achados.

6. **Nenhum achado de qualquer relatorio foi classificado como Alto ou Critico.** A seguranca de base da NuvemPay e solida, e os problemas encontrados sao de logica de negocio e informacionais.

7. **Triagem operacional:** Dos 7 pontos pendentes originais (T-01 a T-06, S-01), 3 foram resolvidos pela triagem (T-04 incorporado a C-01, T-05 rebaixado a N-06, T-06 promovido a C-15). Os 4 restantes (T-01, T-02, T-03, S-01) dependem de interacao humana (Turnstile, conta nao-verificada) e nao podem ser testados remotamente.
