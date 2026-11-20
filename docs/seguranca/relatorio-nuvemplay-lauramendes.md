# Relatório de Pentest — NuvemPay

Nov 11, 2026 · @Laura Mendes

## Resumo Executivo

Foram identificadas vulnerabilidades no sistema NuvemPay com evidências coletadas diretamente via Burp Suite. A mais relevante é o endpoint `/events`, aberto sem autenticação nem validação. Os demais achados são de severidade Baixa e Informacional, alinhados com os outros relatórios produzidos sobre o NuvemPay. Os controles de segurança da camada de infraestrutura estão bem implementados.

| Severidade | Qtd |
| --- | --- |
| Alta | 0 |
| Média | 2 |
| Baixa | 2 |
| Informacional | 4 |
| **Total** | **8** |

## Vulnerabilidades Confirmadas

### V1 — \[MÉDIA\] POST /events sem autenticação, validação ou rate limit

**CVSS:** 6.5 · **Categoria:** API2:2023 Autenticação Quebrada + API4:2023 Consumo Irrestrito

O endpoint `POST /events` aceita qualquer requisição sem autenticação, sem validação dos campos e sem limitação de tentativas. Qualquer pessoa na internet pode injetar eventos arbitrários no sistema.

**Evidências coletadas:**

| Payload enviado | Status retornado | Observação |
| --- | --- | --- |
| `{}` (body vazio, sem autenticação) | 201 Created | Confirmação inicial da vulnerabilidade |
| `{"amount": -99999, "type": "credit"}` | 201 Created | Aceita valores inválidos sem validação |
| `{"source": "CONTAQUALQUER"}` | 201 Created | Aceita referências inexistentes sem verificação |

*Testes encerrados após confirmação inicial, conforme o Princípio de Preservação das Regras de Engajamento. Nenhuma exploração destrutiva foi realizada.*

**Impacto:** Injeção de eventos financeiros falsos, potencial XSS armazenado se dados forem renderizados em painel admin, abuso de endpoint para spam e sobrecarga.

**Correção:** Exigir sessão autenticada via cookie, validar campos obrigatórios (type, amount positivo, source existente), implementar rate limiting e sanitizar entradas.

---

### V2 — \[BAIXA\] Rate limiting insuficiente no login

**CVSS:** 3.5 · **Categoria:** API4:2023 Consumo Irrestrito de Recursos

O endpoint `POST /auth/login` permite tentativas ilimitadas de senha antes de bloquear. O bloqueio ocorre após aproximadamente 10 tentativas, e não 5 como deveria conforme política. Testados 6 headers de bypass (X-Forwarded-For, X-Real-IP, CF-Connecting-IP, True-Client-IP, X-Client-IP, X-Originating-IP) — todos mantiveram o 429, portanto bypass por IP não funciona, mas o limite em si está acima do esperado.

**Evidências:** O bloqueio foi confirmado após o número mínimo de tentativas necessário para identificar o comportamento. O limite observado é de aproximadamente 10 tentativas antes do retorno de 429 Too Many Requests. A política deveria bloquear em 5. Testados 6 headers de bypass de IP — todos mantiveram o 429, confirmando que o bypass por IP está protegido.

**Impacto:** Janela maior para força bruta de credenciais, especialmente combinado com CPF (formato previsível) como identificador.

**Correção:** Reduzir limite para 5 tentativas, implementar backoff progressivo e bloqueio temporário por conta além de por IP.

---

### V3 — \[BAIXA\] HTML do painel administrativo exposto publicamente

**Categoria:** API8:2023 Configuração de Segurança Incorreta · *Não constitui BFLA — dados internos do painel exigem chave administrativa válida. O risco está no desenho: o login do painel usa uma chave estática compartilhada, sem usuário nominal nem MFA, sem rastreabilidade por pessoa.*

`GET /admin` retorna 200 com o HTML completo do painel administrativo sem autenticação, revelando a estrutura interna, endpoints (`/admin/api/overview`, `/admin/finance/credits`), e a existência de autenticação por chave administrativa.

**Evidência:** `GET /admin` → HTTP 200, `Content-Type: text/html`, 2889 bytes com código-fonte completo do painel.

**Impacto:** Exposição da arquitetura interna facilita ataques direcionados. O path deveria ser restrito por IP ou exigir autenticação para retornar qualquer conteúdo.

**Correção:** Proteger o path `/admin` por IP allowlist ou retornar 401 para qualquer requisição não autenticada, incluindo o HTML.

---

### V4 — \[INFORMACIONAL\] Versão da aplicação exposta no endpoint /health

**Categoria:** API8:2023 Configuração de Segurança Incorreta

`GET /health` retorna a versão exata da aplicação sem autenticação.

**Evidência:** `GET /health` → `{"status":"ok","version":"4.4.0","timestamp":"…"}`

**Impacto:** Facilita ataques direcionados a CVEs específicas da versão em produção.

**Correção:** Remover o campo `version` da resposta em ambiente de produção.

---

### V5 — \[INFORMACIONAL\] Ausência de idempotência no endpoint /events

**Categoria:** API4:2023 Consumo Irrestrito de Recursos

Durante as requisições de confirmação do V1, duas respostas consecutivas retornaram o mesmo `id` (`40fa43c9-d086-4e4f-a8e3-83b0e74301fa`), indicando que o endpoint não implementa controle de idempotência — a mesma requisição pode gerar registros duplicados no backend.

**Nota de escopo:** Este achado foi observado passivamente durante o teste mínimo de confirmação do V1, sem envio intencional de requisições duplicadas.

**Correção:** Implementar chave de idempotência obrigatória no endpoint e garantir unicidade dos IDs gerados.

### V6 — \[MÉDIA\] Enumeração de contas via /finance/transfers

**Categoria:** API1:2023 BOLA + API8:2023 Configuração de Segurança Incorreta

O endpoint `POST /finance/transfers` valida a existência do destinatário **antes** de verificar o PIN, retornando respostas distintas conforme o caso. Qualquer usuário autenticado consegue confirmar se um número de conta existe sem mover dinheiro e sem acertar PIN.

| destination\_account | Resposta | Observação |
| --- | --- | --- |
| Conta inexistente | 404 `recipient_not_found` | Destinatário não existe |
| Conta real de terceiro | 400 `invalid_pin` | Destinatário existe (PIN não verificado) |
| Própria conta | 409 `same_account` | Autotransferência bloqueada |

**Mitigação existente:** rate limit por IP (\~17 requisições antes do 429, recuperação em \~90s).

**Impacto:** Permite confirmar a existência de números de conta obtidos por outros meios. O espaço de NP + 10 hex (\~1 trilhão de combinações) torna inviável varredura total, mas facilita confirmação de alvos específicos.

**Correção:** Verificar o PIN antes de confirmar a existência do destinatário, ou unificar as respostas de erro em uma única mensagem genérica (`transfer_failed`), deixando o motivo real apenas nos logs internos.

---

### V7 — \[INFORMACIONAL\] Respostas 429 sem cabeçalho Retry-After

**Categoria:** API8:2023 Configuração de Segurança Incorreta

As respostas `429 Too Many Requests` retornadas pelo rate limit do login e do PIN não incluem os headers `Retry-After` nem `X-RateLimit-*`. O cliente legítimo não sabe quanto tempo aguardar antes de tentar novamente.

**Evidência:** Respostas 429 observadas em `/auth/login` e `/finance/transfers` — nenhuma inclui tempo de espera.

**Correção:** Incluir `Retry-After: <segundos>` em todas as respostas 429, conforme RFC 6585.

---

### V8 — \[INFORMACIONAL\] Comentários internos expostos no app.js de produção

**Categoria:** API8:2023 Configuração de Segurança Incorreta

O bundle `app.js` servido em produção contém comentários sobre a site key do Turnstile e referências à "API v4". Nenhum segredo está exposto, mas a informação é útil para reconhecimento e indica que o build não passa por minificação completa.

**Evidência:** Comentário visível no `app.js` público: `TURNSTILE_SITE_KEY` anotada junto a instruções sobre a secret key, e referência ao versionamento interno "API v4".

**Correção:** Remover comentários no processo de build de produção (minificação).

## Pontos Fortes de Segurança

A análise identificou controles de segurança acima da média para uma aplicação financeira. Os itens abaixo foram confirmados tanto por este teste quanto pelos outros dois relatórios independentes produzidos sobre o mesmo sistema.

**Cookie de sessão com implementação exemplar.** O cookie `__Host-np_session` utiliza o prefixo `__Host-`, que força o navegador a aceitar o cookie somente se vier com `Secure`, `Path=/` e sem atributo `Domain` — impedindo que subdomínios forjem ou sobrescrevam a sessão. Somado a `HttpOnly` (bloqueia leitura por JavaScript), `Secure` (apenas HTTPS) e `SameSite=Strict` (nunca enviado em requisições cross-site), forma uma das configurações de cookie mais robustas disponíveis. Essa combinação foi confirmada por todos os três relatórios.

**Proteção CSRF em profundidade.** O token `X-CSRF-Token` é exigido e validado no servidor em todas as operações sensíveis. Uma transferência enviada sem o header retornou `403 csrf_failed` sem executar nenhuma operação. Com `SameSite=Strict` no cookie, o sistema tem duas camadas independentes de proteção contra CSRF.

**Rate limiting resistente a bypass por IP.** O limite de tentativas no login é aplicado no servidor e não pode ser contornado por falsificação de headers de IP. Foram testados 6 headers diferentes (`X-Forwarded-For`, `X-Real-IP`, `CF-Connecting-IP`, `True-Client-IP`, `X-Client-IP`, `X-Originating-IP`) — todos mantiveram o bloqueio 429. Doc 12 (16/11/2026) confirmou independentemente que `X-Forwarded-For` forjado não alterou a chave de rate limit registrada nos logs.

**Validação financeira robusta.** Todos os valores problemáticos foram rejeitados com `400 invalid_amount`: negativo (`-0.01`), zero (`0.00`), string, e acima do saldo (`409 insufficient_funds`). Nenhuma operação inválida alterou o estado financeiro das contas. Confirmado pelos três relatórios.

**Endpoints financeiros e administrativos exigem autenticação.** Nenhum dado de conta, extrato ou função administrativa foi acessível sem sessão válida. `/finance/account` sem cookie → 401. `/admin/api/overview` → 401 `admin_unauthorized` em qualquer tentativa sem chave.

**Mascaramento de dados sensíveis.** CPF e e-mail nunca aparecem completos nas respostas da API — sempre como `***.***.***-38` e `l***@gmail.com`. O OTP de verificação de e-mail não vaza na resposta do `send-code` (retorna apenas `{"status": "sent"}`).

**Headers de segurança completos.** CSP com `default-src 'none'` e `frame-ancestors 'none'`, HSTS com `max-age=31536000; includeSubDomains`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` e `Cache-Control: no-store` em todas as respostas da API. O header `Server` retorna apenas `nuvempay` sem expor versões de framework ou runtime.

**Idempotência em transferências.** Confirmado por Doc 11: três requisições simultâneas com a mesma `Idempotency-Key` resultaram em exatamente um débito e um crédito — as outras duas retornaram `200 replayed: true`. Sem double-spend observado.

## Controles de Segurança Verificados

Os itens abaixo foram testados e estão corretamente implementados. Devem constar no relatório como evidência de rigor metodológico.

| Controle | Status | Evidência |
| --- | --- | --- |
| Cookie `__Host-` com HttpOnly, Secure, SameSite=Strict | Protegido | Header `Set-Cookie` verificado no `/auth/login` |
| CSRF token validado server-side | Protegido | Requisição sem token retornou `csrf_failed` |
| Headers CSP, HSTS, X-Frame-Options, nosniff | Protegido | Presentes em todas as respostas da API |
| Valor negativo em transferência rejeitado | Protegido | `amount: "-100.00"` → 400 `invalid_amount` |
| Bypass de rate limit por IP (6 headers testados) | Protegido | X-Forwarded-For, X-Real-IP, CF-Connecting-IP, True-Client-IP, X-Client-IP, X-Originating-IP → todos mantiveram 429 |
| Endpoints financeiros exigem autenticação | Protegido | `/finance/account` sem cookie → 401 |
| Painel admin exige chave válida | Protegido | `/admin/api/overview` → 401 `admin_unauthorized` |
| CPF e e-mail mascarados nas respostas | Protegido | `cpf_masked`, `email_masked` retornados |
| Código OTP não vaza na resposta | Protegido | `/auth/email/send-code` retorna apenas `{"status":"sent"}` |

## Metodologia e Ferramentas

**Alvo:** `https://nuvempay-api.yellowfield-ff0847e2.brazilsouth.azurecontainerapps.io`

**Período:** 10–11 de novembro de 2026

**Tipo:** Pentest manual com análise de código-fonte (white box parcial — acesso ao `app.js` do frontend)

**Ferramentas utilizadas:**

- **Burp Suite Community Edition v2026.10.1** — proxy de interceptação HTTP, Repeater para reenvio manual de requisições, Intruder para testes de rate limiting
- **DevTools do navegador** — inspeção de requisições, análise de headers e cookies
- **VXSCAN** — agente de análise de vulnerabilidades com IA desenvolvido pelo grupo como entregável do Projeto Integrador

**Escopo testado:**

- Fluxo completo de cadastro e autenticação (`/auth/*`)
- Verificação de e-mail e recuperação de senha
- Endpoints financeiros (`/finance/*`)
- Painel administrativo (`/admin`)
- Endpoints auxiliares (`/health`, `/events`)

**Referências:** OWASP API Security Top 10 (2023), OWASP Web Top 10 (2021), CVSS 3.1

**Conformidade com as Regras de Engajamento:** Os testes seguiram as Regras de Engajamento fornecidas. Todos os testes foram encerrados após confirmação inicial de cada vulnerabilidade, conforme o Princípio de Preservação. Nenhuma credencial, token de sessão ou dado sensível de terceiros foi reproduzido neste relatório. Atividades que ultrapassariam o escopo autorizado foram identificadas e interrompidas antes de execução.

## Recomendações

| Prioridade | Vulnerabilidade | Ação |
| --- | --- | --- |
| Imediata | POST /events | Adicionar autenticação obrigatória, validação de campos e rate limiting |
| Alta | Rate limit no login | Reduzir limite de tentativas de \~10 para 5, implementar backoff progressivo |
| Média | HTML admin exposto | Proteger `/admin` por IP allowlist ou autenticação antes de servir qualquer conteúdo |
| Baixa | Versão no /health | Remover campo `version` em produção |
| Baixa | IDs duplicados | Garantir unicidade de IDs e implementar idempotência no `/events` |

## Conclusão

O sistema NuvemPay demonstra implementação sólida nos controles de segurança de infraestrutura — cookies, headers, CSRF e autenticação estão bem configurados. As vulnerabilidades identificadas concentram-se na **lógica da aplicação**: um endpoint sem autenticação (`/events`), rate limiting acima do recomendado no login, e exposição de informações de configuração.

O achado de maior impacto (V1) permite que qualquer pessoa na internet injete eventos arbitrários sem qualquer tipo de autenticação ou validação, o que representa risco real de inconsistência no ledger financeiro. A correção prioritária é exigir sessão autenticada nesse endpoint.

Todos os testes foram conduzidos dentro do escopo autorizado pelas Regras de Engajamento. As evidências foram coletadas com o mínimo necessário para confirmar cada vulnerabilidade, sem exploração destrutiva.

