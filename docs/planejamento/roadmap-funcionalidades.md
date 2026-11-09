<sub>[Documentação](../README.md) / Planejamento</sub>

# Roadmap de funcionalidades e segurança (TuxCoin)

> Documento vivo. Registra as funcionalidades novas decididas em 10/10/2026, o
> desenho de segurança de cada uma, a ordem de construção e uma divisão
> sugerida entre as cinco pessoas do grupo. Os valores numéricos são **pontos
> de partida**: ajustam-se depois de ver dados reais (ver "Modo de
> observação").

Relacionados: `docs/seguranca/pontos-pentest-whitebox.md` (achados WB-xx),
`docs/projeto/divisao-equipe.md`, `docs/projeto/matriz-acesso.md`,
`docs/infra/handoff-cicd-oidc.md`.

## 1. Princípios

1. **Fundações antes de funcionalidades.** Login, sessão e movimentação de
   saldo são reaproveitados por tudo. Falha nelas se multiplica.
2. **Segurança por desenho.** Cada funcionalidade nasce com autorização no
   servidor, validação de entrada, limite de frequência, auditoria e pelo
   menos um teste de abuso (checklist na seção 8).
3. **Uma função para mover dinheiro** (`moverSaldo`). Nenhuma rota mexe em
   saldo por conta própria.
4. **O servidor decide, o cliente só pede.** Valor, destino, datas e
   estados vêm do servidor. Nada que o front envie é confiável.
5. **Modo de observação antes de bloquear.** Regras de risco novas rodam em
   modo de observação (calculam e registram, sem bloquear) até serem
   calibradas.
6. **Entrega em fatias.** O motor de risco é construído completo, mas cada
   sinal é um módulo independente e é ligado quando estiver testado.
7. **Ambiente simulado.** Investimentos e o provedor de e-mail são
   educativos. A tela deve dizer isso.

## 2. Estado atual (10/10/2026)

- PR #3 (`seguranca/jwt`) mergeado e publicado em 10/10/2026: JWT sem
  segredo de fallback, chave separada para mídia, lista de containers na rota
  de mídia, `helmet` com CSP, CORS por variável de ambiente. Corrige WB-02,
  WB-04, WB-15 e WB-26 e corrige em parte WB-03, WB-05 e WB-21. App
  conferido em produção (health, login, avatar e comprovante).
- NSG da sub-rede `private-endpoints` e orçamento mensal de R$ 150 criados.
- Identidade de deploy por OIDC pronta no Azure. O workflow novo ainda não
  foi aplicado (ver `docs/infra/handoff-cicd-oidc.md`).
- Basic Auth do SCM está **ligada** no `tuxcoin-app` (WB-24).

## 3. Blocos compartilhados

| Bloco | O que é | Usado por |
|---|---|---|
| Identidade | Cadastro, senha, sessão, dispositivo, segundo fator | Cadastro, MFA, recuperação de senha, dispositivos |
| Movimento de dinheiro | `moverSaldo`, livro-razão, idempotência, estados | Transferência, QR, investimentos, cofrinho, agendamento |
| Risco e observação | Motor de pontos, step-up, auditoria, notificações | MFA adaptativo, limites, alertas, histórico de segurança |

### Contratos entre os blocos

Definir estas interfaces **antes** de construir permite trabalhar em
paralelo. Enquanto uma peça não existe, a interface devolve um valor padrão
seguro para testes.

| Interface | Assinatura (rascunho) | Padrão até existir |
|---|---|---|
| `risco.avaliar(contexto)` | `{ decisao: 'permitir' \| 'stepup' \| 'negar', motivos: [] }` | `permitir`, modo de observação |
| `exigirStepUp(acao)` | middleware Express, confere o token de step-up da sessão | libera em desenvolvimento |
| `moverSaldo(args)` | `{ origem, destino, valor, tipo, chaveIdempotencia, contexto }` | n/a (é a base) |
| `notificacoes.enviar(cliente, evento)` | grava na central e chama o provedor de e-mail | só grava na central |
| `emailProvider.enviarCodigo(email, codigo)` | simulado: log em desenvolvimento ou caixa de testes | simulado |
| `geo.localizar(ip)` | `{ pais, lat, lon }` | cabeçalho de teste em desenvolvimento |

## 4. Decisões por funcionalidade

### 4.1 Cadastro

**Status:** parte básica implementada e validada em produção em modo demonstração (ver `cadastro.md`): código por e-mail, anti-enumeração (inclusive por tempo, WB-30), limites, saldo zero, telas e ferramenta para encerrar contas de teste. Falta: CPF cifrado e MFA obrigatório (Key Vault e TOTP), e-mail real e purga dos pedidos vencidos.

- Campos: nome, e-mail, senha, CPF fictício validado pelos dígitos
  (módulo 11, recusa sequências repetidas). Script `npm run gerar-cpf` para
  testes. Regra: só usar CPFs gerados pelo script, nunca CPFs reais.
- CPF tratado como dado sensível: cifrado no banco, hash separado só para
  unicidade, mascarado na tela, fora dos logs.
- Verificação de e-mail por provedor simulado: código de 6 dígitos em hash,
  expira em 10 minutos, 5 tentativas, uso único, limite de reenvio.
  **Limitação conhecida:** o modo simulado prova o fluxo, não a posse do
  e-mail. Em produção real fica desligado.
- Senha de pelo menos 12 caracteres e checagem contra lista de senhas
  comuns. Sem regras de composição.
- Resposta idêntica para e-mail já existente (anti-enumeração, WB-07).
- Limite de cadastros por IP e por hora. Saldo inicial zero.
- MFA obrigatório: depois do cadastro a conta fica em estado "MFA
  pendente" e só acessa a tela de configuração do fator. **Feito em 13/10/2026** para contas novas (migração 010).
- **Ameaças:** criação em massa de contas, enumeração de e-mails.
- **Fecha:** WB-01 (seeds fracas, junto com a troca das credenciais),
  WB-07 (parte do cadastro).

### 4.2 Sessão e dispositivo

- Tabelas `sessoes` e `dispositivos`. O token aponta para uma linha de
  sessão (`jti`), conferida a cada requisição. Encerramento imediato.
- Dispositivo identificado por **cookie HttpOnly aleatório** criado no
  primeiro login. IP e navegador são sinais de risco, nunca identidade.
- **Access token curto (10 minutos) e refresh token rotativo de uso
  único.** Reuso de um refresh antigo encerra a sessão inteira (detecção de
  roubo). Pequena tolerância para duas abas renovando juntas.
- Tokens em cookies HttpOnly, `Secure`, `SameSite=Strict`, com proteção
  contra CSRF (cabeçalho de verificação nas requisições que alteram
  dados). Sai o `localStorage`.
- Tempos: ocioso de 30 minutos, máximo absoluto de 8 horas.
- **Limite de 3 dispositivos ativos por conta.** Ao estourar, o novo login
  é recusado. O gerenciamento (listar e encerrar) só acontece dentro de uma
  sessão já aberta. Se o cliente perdeu todos os dispositivos, recupera com
  código de e-mail, que encerra todas as sessões. Quando o MFA existir, a
  lista com escolha passa a ser protegida pelo segundo fator.
- Ações: listar, encerrar uma, encerrar todas as outras. Troca de senha
  encerra todas.
- Login em dispositivo novo gera aviso nas sessões abertas.
- **Ameaças:** roubo de token, atacante ocupando vagas, corrida no limite
  (dois logins simultâneos: transação com trava ou restrição no banco),
  cliente enxergando sessão de outro.
- **Fecha:** WB-05 (revogação), WB-21 (token fora do `localStorage`),
  parte de WB-08.

**Troca de dispositivo com TOTP (13/10/2026):** pronta e em produção (PR #36, migração 009), com a lista de dispositivos mostrada após senha + código quando o limite de 3 estiver cheio.

**Evolução prevista:** sinal de risco para cookie com agente diferente e, a longo prazo, passkey.
O bloqueio do dono da conta quando o limite enche foi visto em 11/10/2026.
Plano completo em `docs/planejamento/sessoes-dispositivos.md`.

### 4.3 MFA adaptativo e motor de risco

**Status (12/10/2026):** primeira parte pronta e **em produção** (PR #31, chave no cofre, migração 007 aplicada, conta de teste conferida): TOTP com cadastro por QR, 10 códigos de recuperação, código no login em duas etapas (desafio de 5 minutos), desativar e regenerar com senha mais fator, atraso progressivo, proteção contra reuso e cifra do segredo com chave no Key Vault. MFA **opcional** por enquanto. **Step-up implementado em 12/10/2026** (PR do step-up; `docs/referencia/aplicacao.md` 4.15): token de uso único, 5 minutos, preso à sessão e à ação, ligado em trocar senha, encerrar dispositivos e transferências que o motor mandar confirmar. Falta: troca de dispositivo com TOTP, MFA obrigatório no cadastro, mais ações sensíveis (pagamento por QR, investimentos, cofrinho, aumentar limite) quando existirem. Detalhes em `docs/referencia/aplicacao.md` (4.14).

- Fatores: TOTP (RFC 6238) e 10 códigos de recuperação (uso único, em
  hash). Segredo TOTP cifrado, com a versão da chave guardada junto. O
  segredo só é ativado depois do primeiro código válido.
- Passkeys ficam como extensão. O motor já separa **força da
  autenticação** de **risco do contexto**: passkey ajuda a atingir o nível
  exigido, mas um dispositivo novo ainda pontua.
- **Dois momentos de decisão:** no login e em ações sensíveis (step-up).
  Step-up é um token de 5 minutos preso à sessão e à ação, conferido por
  `exigirStepUp` no servidor.
- Ações sensíveis: trocar senha ou e-mail, desativar MFA, ver códigos de
  recuperação, escolher qual dispositivo encerrar, transferência ou
  pagamento de QR acima dos limites, investir ou resgatar acima do limite,
  resgatar do cofrinho, aumentar limite próprio.
- **Modelo de pontos:** cada sinal vale uma pontuação, a soma cai em uma
  faixa. Faixas: 0 a 29 permite, 30 a 59 pede o TOTP, 60 ou mais nega e
  exige recuperação. Cada decisão registra os motivos na auditoria.
- Regras duras (independem da soma): honeypot preenchido nega; mudança
  recente de credencial bloqueia transferências altas por 24 horas.
- Ameaças tratadas: força bruta do código (5 tentativas por janela, atraso
  progressivo e não bloqueio total), reuso do código (guardar o último
  passo usado, atualização atômica), desativar o MFA após invadir
  (exige step-up e avisa), segredo vazado do banco (cifrado, chave no Key
  Vault), cookie de dispositivo roubado (nunca decide sozinho).
- Ressalva: risco adaptativo é probabilístico. Sinais podem ser forjados,
  então nenhuma decisão importante depende de um sinal só.

Sinais e pesos iniciais (a calibrar no modo de observação):

| Sinal | Como medir | Peso inicial |
|---|---|---|
| Dispositivo novo | cookie de dispositivo desconhecido | 40 |
| Fingerprint inconsistente | cookie conhecido, hash de atributos muito diferente | 35 (implementado com 15; ver `motor-risco.md`) |
| Impossible travel | distância sobre tempo acima de ~900 km/h | 40 |
| Faixa de IP nova | /24 nunca vista para o cliente | 20 |
| IP de Tor ou de datacenter | listas públicas | 25 |
| 2 ou mais falhas recentes | contador por conta e por IP | 25 |
| Sucesso depois de falhas | login correto após várias falhas do mesmo IP | 30 |
| Credential stuffing | 5 ou mais e-mails distintos do mesmo IP em 10 minutos | 30 |
| Velocidade não humana | login seguido de transferência em segundos | 15 |
| Horário fora do padrão | janela habitual do cliente | 10 |
| Navegador muito diferente | agente de usuário | 10 |
| Destinatário novo | primeira vez pagando essa conta | 15 |
| Valor logo abaixo do limite | repetição próxima ao teto | 10 |
| Sessão sequestrada | navegador muda na mesma sessão, ou dois IPs | 40 |

- **Fingerprint:** hash de atributos (idioma, fuso, tela, GPU, fontes).
  Usado só como consistência, nunca como identidade, e tolera mudança
  parcial (atualização de navegador).
  *Implementado em 13/10/2026 de forma mais simples:* hash exato de fuso,
  idioma, plataforma, núcleos, tela e densidade de pixels, sem GPU nem fontes.
  Não tolera mudança parcial: a impressão nova vira a referência depois de um
  login completo, então o sinal dispara uma vez por mudança.
- **Impossible travel:** peso médio. IP geolocaliza mal (VPN, operadoras
  móveis). Camada `geo.localizar` com modo simulado (cabeçalho de teste em
  desenvolvimento) e modo real depois (base offline ou cabeçalho de país
  de um serviço na frente do app).
- **Privacidade (LGPD):** IP e fingerprint são dados pessoais. Finalidade:
  prevenção a fraude. Guardar só o hash do fingerprint e a faixa do IP,
  reter por 90 dias e mostrar no histórico de segurança o que foi usado.
- **Fecha:** WB-05, WB-06, WB-08 (junto com 4.2).

### 4.4 Função única de mover saldo (livro-razão)

- Tabelas `contas` (corrente, investimento, cofrinho, sistema),
  `lancamentos` (débito e crédito, **só inserção**) e `operacoes` (estado:
  pendente, concluída, falhou, estornada, expirada).
- `moverSaldo`: valida valor (inteiro positivo, com teto) e descrição;
  consulta o motor de risco; abre a transação; trava as duas contas em
  **ordem de id**; confere a idempotência; grava os lançamentos; registra a
  auditoria. O comprovante continua sendo gerado depois do commit.
- **Idempotência:** o front gera uma chave por tentativa
  (`Idempotency-Key`). O servidor guarda `(cliente, chave) -> resultado` por
  24 horas. Repetição devolve a mesma resposta. Mesma chave com dados
  diferentes é erro. Unicidade no banco resolve pedidos simultâneos.
- **Estorno** é um lançamento contrário ligado à operação original, nunca
  `UPDATE` nem `DELETE`. Quem pode pedir estorno fica para uma decisão
  futura.
- Proteção no banco: `CHECK (saldo >= 0)` nas contas de clientes. A conta
  do sistema "tesouraria" pode ficar negativa, com alerta.
- **Dois usuários de banco:** administração (cria e altera tabelas,
  usado só em migrações, credencial no Key Vault) e `tuxcoin_app` (só o
  necessário, e em `lancamentos` apenas `SELECT` e `INSERT`). Ressalva: um
  app comprometido ainda poderia inserir lançamentos falsos, então motor de
  risco, auditoria e conferência continuam necessários.
- **Testes:** dezenas de transferências simultâneas e cruzadas verificando
  três invariantes (nenhuma conta negativa, soma total constante, nenhum
  deadlock) e uma consulta de reconciliação (soma dos lançamentos igual ao
  saldo de cada conta).
- **Limites:** R$ 5.000 por operação e R$ 10.000 por dia.
- **Fecha:** WB-09, WB-10, WB-11, WB-12, WB-19.

### 4.5 QR de pagamento

- Só **cobrança dinâmica** (valor fixo, uso único, com validade). Sem QR
  estático reutilizável.
- O QR leva só um **identificador aleatório de 128 bits**. Valor,
  recebedor e validade ficam no servidor.
- Fluxo: a pessoa cria a cobrança (valor de R$ 1,00 a R$ 5.000,00, validade
  de 15 minutos por padrão e 24 horas no máximo). Quem paga abre o link,
  faz login se preciso (destino de retorno validado contra redirecionamento
  aberto), vê nome do recebedor, valor e descrição, e confirma.
- Pagar: o servidor trava a cobrança, confere estado pendente e validade,
  confere que pagador e recebedor são diferentes, consulta o motor de risco
  (step-up acima de R$ 500 e "recebedor novo" como sinal), chama
  `moverSaldo` e marca a cobrança como paga na mesma transação.
- **Cobrança direcionada:** a pessoa pode informar o e-mail de quem deve
  pagar. Só essa conta enxerga e paga, as demais recebem 404. A criação
  responde igual exista ou não o e-mail (anti-enumeração). O pagador vê uma
  lista de cobranças recebidas e pode pagar ou recusar (estado recusada).
  Limite de cobranças recebidas pendentes por cliente (20).
- Limites: 10 cobranças pendentes e 20 criações por hora por cliente.
- Descrição é texto não confiável: sem links, com limite de tamanho, e a
  tela do pagador avisa "pague apenas a quem você conhece".
- Expiração usa a hora do banco.
- Auditoria: criada, consultada, paga, cancelada, expirada, tentativa de
  pagar duas vezes. Muitas consultas a identificadores diferentes é sinal
  de varredura.
- Front: telas Cobrar e Pagar, leitura por câmera (exige HTTPS e uma
  biblioteca empacotada no próprio site, por causa da CSP) e "copia e
  cola".
- **Ameaças:** QR trocado (quishing), pagamento duplo, adulteração de
  valor, adivinhar identificadores, cobrança falsa como golpe, criação em
  massa, corrida entre pagar e cancelar, CSRF.

### 4.6 Investimentos (simulados)

- Produtos: **Reserva** (resgate imediato, rende sobre o saldo aplicado) e
  **CDB** de 90, 180 e 365 dias. Renda variável simulada fica como
  extensão.
- Aplicar: `moverSaldo` da corrente para a custódia do produto e cria uma
  posição (cliente, produto, valor, data, vencimento). Resgatar: o caminho
  inverso. O rendimento é pago pela conta de tesouraria do sistema.
- Rendimento **calculado no resgate** (sob demanda), em centavos inteiros,
  com arredondamento para baixo (a favor do banco), sem ponto flutuante.
- Taxas didáticas fixas em configuração, sem IR nem IOF nesta versão.
- Carência de 1 dia para começar a render. Resgate antecipado do CDB
  devolve só o principal, sem rendimento.
- Limites: R$ 10 a R$ 5.000 por operação. Step-up acima de R$ 500. Aviso
  fixo "ambiente simulado, sem valor real".
- O simulador do front usa o mesmo endpoint de cálculo do servidor.
- **Ameaças:** arredondamento explorável (valor mínimo, regra fixa e
  limite de operações), resgate duplo ou com corrida, datas vindas do
  cliente (nunca aceitas), ganhar rendimento aplicando e resgatando na hora
  (carência), esvaziar a tesouraria (limites e alerta), usar investimento
  para contornar limites ou o período de resfriamento (resgate só volta
  para a conta do próprio cliente, e aplicar e resgatar em seguida vira
  sinal), ler posição de outro cliente (autorização pelo `cliente_id` do
  token).

### 4.7 Extras

| Extra | Decisões |
|---|---|
| Recuperação de senha | Código digitado no app (não link), em hash, expira em 15 minutos, resposta idêntica exista ou não o e-mail. **Não contorna o MFA.** Ao redefinir: encerra todas as sessões, avisa o e-mail anterior e liga o período de resfriamento. Endereço-base sempre vindo da configuração |
| Histórico de segurança e notificações | Tela com logins, falhas, dispositivos novos, mudanças e step-ups, lida da auditoria. Mostra o **motivo**, nunca pontuações ou limites. IP só como faixa. Central de notificações no app mais e-mail simulado. **Hash encadeado** nas linhas de auditoria (cada linha guarda o hash da anterior) |
| Limites do cliente | O cliente define o próprio limite diário. Diminuir vale na hora. Aumentar exige step-up e só vale depois de 24 horas |
| Cofrinho | Subconta com nome e meta. O saldo no cofrinho não pode ser transferido para terceiros. Voltar para a corrente exige step-up sempre |
| Agendamento de transferências | **Última prioridade e opcional.** Exige execução no horário (temporizador, com trava no banco para não rodar duas vezes). A execução reavalia risco, limites e saldo. A operação guarda valor e destino fixos, alterar exige step-up, e o id da operação serve de chave de idempotência |

Fecham: WB-16 e WB-17 (histórico e hash encadeado), parte de WB-08.

## 5. Ordem de construção e dependências

Duas trilhas que andam em paralelo e se encontram pelos contratos da seção 3.

**Fase 0: pré-requisitos**
- Merge da branch `seguranca/jwt`: feito em 10/10/2026 (PR #3), já em produção.
- Key Vault, identidade do app com papel de leitura de segredos, referências
  nas Application Settings (Sara): feito em 11/10/2026 para `JWT_SECRET` e
  `AZURE_STORAGE_CONNECTION_STRING`. Falta o `DATABASE_URL`. Detalhes em
  `docs/infra/key-vault.md`.
- Dois usuários de banco (Yasmin e Sara).
- Deploy por OIDC (Giovanni, ver o handoff). Desligar a Basic Auth do SCM
  depois que o OIDC funcionar.
- Contratos da seção 3 definidos e commitados com implementações padrão.

**Fase 1: fundações (em paralelo)**
- Trilha identidade: sessões, dispositivos, cookies, refresh rotativo (4.2).
- Trilha dinheiro: livro-razão, `moverSaldo`, idempotência (4.4), com o
  motor de risco ainda em modo padrão.

**Fase 2**
- MFA e motor de risco em modo de observação (4.3).
- Cadastro com MFA obrigatório e CPF cifrado (4.1).
- Integrar o motor ao `moverSaldo`.

**Fase 3**
- QR de pagamento, com cobrança direcionada (4.5).
- Recuperação de senha, histórico de segurança, notificações, hash
  encadeado (4.7).

**Fase 4**
- Investimentos (4.6), limites do cliente e cofrinho (4.7).

**Fase 5**
- Agendamento (opcional).
- Rodada de pentest cruzada.
- Calibrar os pesos com os dados do modo de observação e ligar a
  imposição, regra por regra.

## 6. Divisão sugerida

Baseada na matriz de acesso (`docs/projeto/matriz-acesso.md`). É uma proposta para
o grupo ajustar.

| Pessoa | Foco sugerido |
|---|---|
| Sara | Desenho de identidade e do motor de risco, Key Vault e infra, atualização do pentest, integração entre as trilhas |
| Giovanni | CI/CD por OIDC, backend (`server.js`, cadastro, rotas, cookies e CSRF) |
| Yasmin | Banco: migrações, `contas`, `lancamentos`, `operacoes`, usuários de banco, testes de concorrência, cálculo de investimentos |
| Luiz | Mídia e comprovantes (Blob), telas Cobrar e Pagar, leitura de QR, comprovante de cobrança |
| Laura | Auditoria: hash encadeado, histórico de segurança, notificações, testes de abuso e pentest cruzado |
| A definir | Dono do front (Next.js): cookies, tratamento de 401 com renovação, tela de dispositivos, telas de MFA |

## 7. Valores de partida

| Área | Valor |
|---|---|
| Senha | mínimo de 12 caracteres, lista de senhas comuns |
| Código de e-mail | 6 dígitos, 10 minutos, 5 tentativas, 3 reenvios por hora |
| Cadastros | 5 por IP por hora |
| Dispositivos | 3 ativos por conta |
| Sessão | access de 10 minutos, ocioso de 30 minutos, máximo de 8 horas |
| TOTP | 6 dígitos, 30 segundos, janela de um passo, 5 tentativas por janela |
| Step-up | token de 5 minutos |
| Faixas de risco | 0 a 29 permite, 30 a 59 pede TOTP, 60 ou mais nega |
| Operação | R$ 5.000 por operação e R$ 10.000 por dia |
| Step-up de valor | acima de R$ 500, ou 3 vezes a média do cliente, ou R$ 100 para destinatário novo |
| Resfriamento | 24 horas para transferências altas após trocar credencial |
| Idempotência | chaves valem 24 horas |
| QR | 15 minutos (máximo 24 horas), R$ 1 a R$ 5.000, 10 pendentes, 20 criações por hora, 20 recebidas pendentes |
| Investimentos | CDI simulado de 10% ao ano. Reserva a 100%. CDB de 90 dias a 105%, de 180 a 110%, de 365 a 115%. Mínimo R$ 10, carência de 1 dia |
| Recuperação de senha | código de 15 minutos |
| Aumento de limite | 24 horas de carência |
| Retenção de IP e fingerprint | 90 dias |

## 8. Checklist de segurança por funcionalidade

Cada funcionalidade só é considerada pronta quando:

- [ ] Existem 3 linhas de ameaça: o que um atacante ganharia.
- [ ] Autorização feita no servidor, com o identificador vindo do token,
      nunca do corpo da requisição.
- [ ] Entrada validada (tipo, tamanho, faixa) e limite de frequência.
- [ ] Gera registro de auditoria.
- [ ] Passa pelo `moverSaldo` se mexe em dinheiro.
- [ ] Passa por `exigirStepUp` se é ação sensível.
- [ ] Tem um teste de caso feliz e pelo menos um teste de abuso.
- [ ] Entrou no `docs/seguranca/pontos-pentest-whitebox.md` (novo WB ou atualização).

## 9. Plano de testes

- **Concorrência:** transferências simultâneas e cruzadas, pagamento do
  mesmo QR por dois clientes, resgate duplo, dois logins no limite de
  dispositivos.
- **Abuso:** reuso de refresh, reuso de código TOTP, token de step-up de
  outra sessão, identificador de cobrança de outro cliente, chave de
  idempotência com corpo diferente.
- **Invariantes** (rodam sempre): nenhuma conta negativa, soma total
  constante, reconciliação dos lançamentos.
- **Pentest cruzado:** cada pessoa ataca a funcionalidade de outra e
  registra no `docs/seguranca/pontos-pentest-whitebox.md`.

## 10. Mapa de achados do pentest

| Achado | Onde é fechado |
|---|---|
| WB-01 seeds fracas | 4.1 (cadastro) e troca das credenciais do seed |
| WB-02, 03, 04, 05 (parte), 15, 21 (cabeçalhos), 26 | PR #3 (`seguranca/jwt`), já em produção |
| WB-05 revogação, WB-21 token em `localStorage` | 4.2 |
| WB-06, WB-08 | 4.2, 4.3 e limites do cadastro |
| WB-07 | 4.1 e 4.5 |
| WB-09, 10, 11, 12, 19 | 4.4 |
| WB-16, 17 | 4.7 (histórico e hash encadeado) |
| WB-18 | Key Vault e Blob por identidade (fase 0 e seguintes) |
| WB-22 | Postgres por identidade gerenciada (depois) |
| WB-24, WB-28 | OIDC, fim da Basic Auth, Key Vault |

## 11. Fora desta rodada (extensões)

Passkeys, biometria comportamental (ritmo de digitação), assinatura TLS
(JA3 e JA4), modelo estatístico de risco, QR estático, renda variável
simulada, IR e IOF nos investimentos, provedor real de e-mail, agendamento
(última prioridade). A geolocalização real por IP saiu desta lista: entrou em
13/10/2026 (base local DB-IP City Lite).

## 12. Em aberto

- Dono do front e confirmação da divisão da seção 6.
- Provedor real de e-mail. A geolocalização por IP está resolvida (base local
  DB-IP, `GEO_DB_SHA256`).
- Quem pode pedir estorno (operador ou contestação do cliente).
- Calibração dos pesos e dos valores de step-up com os dados do modo de
  observação.
- Custo do Private Endpoint do Key Vault (confirmar na calculadora).

## Histórico

- 10/10/2026: documento criado a partir das decisões dos pontos 1 a 7.
- 10/10/2026: Fase 0 iniciada na branch `feat/fundacoes`: contratos entre os
  blocos (`backend/src/contratos/`), migrações (`backend/db/migrations/`),
  `npm run migrar` e `npm run papeis` (usuário `tuxcoin_app` sem DDL).
- 10/10/2026: `moverSaldo` implementado em `backend/src/ledger/` (idempotência,
  trava em ordem de id, limites, estorno e `reconciliar`), com 17 testes de
  banco (concorrência incluída). Ainda não está ligado às rotas: a troca de
  `/transferir` para `moverSaldo` e a cópia dos saldos para `contas` são a
  próxima etapa (cutover).
- 10/10/2026: sessões e dispositivos (4.2) implementados na branch
  `feat/sessoes`: cookies HttpOnly, refresh rotativo, limite de 3
  dispositivos, CSRF e tela de dispositivos. Detalhes e efeitos no deploy em
  `docs/planejamento/sessoes-dispositivos.md`.
- 11/10/2026: Key Vault `kv-tuxcoin-sv01` criado, com rede por sub-rede,
  identidade gerenciada do app e referências para `JWT_SECRET` (valor novo) e
  `AZURE_STORAGE_CONNECTION_STRING`. Cadastro demo desligado. Limite de
  dispositivos trancou a conta de teste e gerou o plano de associação.

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
