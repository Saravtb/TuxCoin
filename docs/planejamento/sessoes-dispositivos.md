<sub>[Documentação](../README.md) / Planejamento</sub>

# Sessões e dispositivos (implementação do item 4.2)

> Como funcionam a sessão, a renovação rotativa e o limite de dispositivos por conta.

Branch: `feat/sessoes` (parte de `feat/fundacoes`, precisa das migrações 001).
Desenho e decisões: `docs/planejamento/roadmap-funcionalidades.md`, item 4.2.

## Como funciona

- **Cookies HttpOnly, SameSite=Strict** (e Secure em produção, com prefixo
  `__Host-`). O JavaScript da página não enxerga nenhum token. O JWT saiu do
  corpo do login e do `localStorage` (WB-21).
  - `tc_acesso`: JWT de 10 minutos, com o id da sessão no `jti`.
  - `tc_refresh`: token opaco de uso único, válido até o fim da sessão.
  - `tc_dispositivo`: identifica o dispositivo por até 400 dias. Só o hash
    fica no banco.
- **A sessão manda, não o JWT.** A cada requisição o servidor confere na
  tabela `sessoes` se ela está ativa. Logout, encerramento de dispositivo e
  reuso de refresh valem na hora (WB-05).
- **Tempos:** acesso de 10 minutos, ocioso de 30 minutos, máximo de 8 horas.
- **Refresh rotativo.** Cada renovação gasta o token e emite outro. Se um
  token já gasto aparecer de novo depois de 10 segundos, a sessão inteira é
  encerrada e o cliente recebe uma notificação. Dentro dos 10 segundos (duas
  abas renovando juntas) a segunda recebe 409 e tenta de novo, sem derrubar
  a sessão.
- **Limite de 3 dispositivos ativos.** O quarto login é recusado (403
  `LIMITE_DISPOSITIVOS`) e o cliente é notificado. A contagem roda dentro de
  uma transação com lock por cliente, então logins simultâneos não furam o
  limite. Um dispositivo sem uso por 90 dias deixa de contar.
- **Quem entra num dispositivo novo não escolhe quem sai.** O gerenciamento
  só existe dentro de uma sessão já aberta, e exige a senha de novo
  (reautenticação). Quando o MFA existir, a senha dá lugar ao step-up.
- **Uma sessão ativa por dispositivo.** Um novo login no mesmo dispositivo
  substitui a sessão anterior.
- **CSRF em três camadas:** cookie SameSite=Strict; o cabeçalho `Origin`
  precisa ser o próprio site; e toda requisição que altera dados precisa do
  cabeçalho `X-CSRF-Token`, que é um HMAC do id da sessão. O front guarda esse
  token só em memória e o recupera em `GET /api/auth/sessao`.
  Abas do mesmo navegador dividem os cookies: se outra aba entrar de novo, a
  sessão muda e o token em memória fica velho. Ao receber 403 com código
  `CSRF`, o front busca o token atual e repete a requisição uma vez.
- **Timing do login (WB-06):** quando o e-mail não existe, o servidor compara
  com um hash falso, para o tempo de resposta não revelar a conta.
- **LGPD:** do IP só a faixa (/24 ou /64) é guardada. O navegador vira um nome
  amigável e um hash.

## Rotas

| Rota | O que faz |
|---|---|
| `POST /api/auth/login` | cria sessão e cookies, devolve `csrfToken` |
| `POST /api/auth/refresh` | renova o acesso e gira o refresh |
| `GET /api/auth/sessao` | confere a sessão e devolve o `csrfToken` |
| `POST /api/auth/logout` | encerra a sessão |
| `GET /api/auth/dispositivos` | lista os dispositivos da conta |
| `DELETE /api/auth/dispositivos/:id` | encerra um dispositivo (pede a senha) |
| `POST /api/auth/sessoes/encerrar-outras` | encerra as demais sessões (pede a senha) |
| `POST /api/auth/senha` | troca a senha (pede a atual; mínimo 12 caracteres, máximo 72 bytes) e encerra as outras sessões na mesma transação; a atual continua aberta |

## NODE_ENV

O Azure não define `NODE_ENV`. Por isso o app trata "não definido" como
**produção**: step-up falha fechado, cabeçalho de geolocalização de teste é
ignorado e os cookies saem com `Secure`. Para rodar local, use
`NODE_ENV=development` no `.env` (está no `.env.example`). Não é preciso
criar nada no Azure.

## Efeitos no deploy

- Todos os clientes precisam entrar de novo (os tokens antigos deixam de
  valer, e o `localStorage` antigo é apagado pelo front).
- O front novo e o backend novo andam juntos: um não funciona sem o outro.
- Requer a migração 001 aplicada (`node db/migrar.js` pelo SSH, como em
  `docs/planejamento/cutover-saldo.md`).
- O usuário do banco precisa de SELECT, INSERT e UPDATE em `dispositivos`,
  `sessoes`, `refresh_tokens` e `notificacoes` (o `npm run papeis` já cobre).
- Em `/api/auth/refresh` não há `X-CSRF-Token`: o cookie de refresh só vai
  para `/api/auth` (em dev) ou para qualquer caminho (em produção, por causa
  do prefixo `__Host-`), e a defesa é o SameSite=Strict mais a checagem de
  Origin.

## Como foi testado

- 17 testes HTTP (`backend/test/sessoes.test.js`): cookies, Bearer recusado,
  CSRF, Origin, limite de 3 dispositivos, corrida de 8 logins simultâneos,
  refresh rotativo e reuso, renovação concorrente, sessão ociosa e absoluta,
  logout, revogação de dispositivo sem tocar em dispositivo alheio, e só
  hashes no banco.
- Navegador real (Chromium): login, `document.cookie` vazio, nada em
  `localStorage`, recarregar mantém a sessão, token de acesso expirado
  renovado sozinho, tela de dispositivos, encerrar outro dispositivo com a
  senha, logout. Os erros 401 que aparecem no console nesse teste são os
  esperados (sessão expirada e sessão encerrada).

## Central de notificações

Rotas (todas exigem sessão; POST exige CSRF; cada cliente só vê as próprias):

| Rota | Efeito |
|---|---|
| `GET /api/notificacoes?limite=20&antes=<id>&nao_lidas=1` | lista da mais nova para a mais antiga, com cursor (`proximo`) e `naoLidas` |
| `GET /api/notificacoes/contagem` | só o contador (selo do menu) |
| `POST /api/notificacoes/:id/lida` | marca uma (repetir não faz mal; de outro cliente dá 404) |
| `POST /api/notificacoes/lidas` | marca todas as do cliente |

No front: página `/notificacoes` (ícone por tipo, avisos de segurança em
destaque, "Ver mais antigas", "Marcar todas como lidas") e selo de não lidas
no menu, que atualiza ao carregar, ao trocar de página e a cada minuto com a
aba visível. O texto vem do servidor e nunca mostra pontuação de risco.

## Limitações e próximos passos

- Sem MFA, a reautenticação é por senha. O step-up (token curto preso à
  sessão e à ação) entra com o item 4.3.
- Falta recuperar o acesso quando o cliente perdeu todos os dispositivos
  (código por e-mail), previsto em 4.7.
- **Limite cheio trava o dono da conta (visto em 11/10/2026).** O dispositivo
  é reconhecido só pelo cookie aleatório. Quem entra por um navegador novo,
  em janela anônima ou depois de limpar os cookies conta como dispositivo
  novo. Com 3 dispositivos ativos na conta, o login responde 403
  `LIMITE_DISPOSITIVOS` e a pessoa não consegue encerrar nenhum, porque o
  gerenciamento só existe dentro de uma sessão aberta. Hoje a saída é entrar
  pelo navegador conhecido ou liberar pelo SSH (`docs/referencia/aplicacao.md`,
  seção 10.4). Trocar o `JWT_SECRET` não causa isso: o cookie de dispositivo
  é aleatório e não deriva dele.

### Plano: associação de dispositivo mais forte (depois do TOTP)

Atualização de 12/10/2026: o TOTP base está implementado (login em duas etapas, códigos de recuperação). O step-up também está implementado (12/10/2026), o que destrava o item 1 abaixo, que é o próximo passo.

Decidido em 11/10/2026: não mexer antes de existir o segundo fator, porque a
troca de dispositivo sem ele abriria uma brecha (quem só tem a senha poderia
expulsar os dispositivos do dono).

1. **Trocar dispositivo com step-up. FEITO e validado em produção (13/10/2026, migração 009, seção 4.16 de `aplicacao.md`):** a lista aparece só depois de senha + segundo fator e a pessoa escolhe qual encerrar; quem não tem MFA continua bloqueado no limite. Proposta original: Com o limite cheio, pedir código TOTP
   ou de recuperação e revogar o dispositivo mais antigo, em vez de exigir
   "entre num dispositivo já conhecido". Entra com a 4.3 parte 2.
2. **Mostrar os dispositivos quando o limite estourar**, só depois de a senha
   ser validada (nome e último uso), para a pessoa saber qual encerrar. Antes
   da senha, não, para não vazar informação.
3. **Sinal novo no motor de risco:** cookie conhecido mas com agente muito
   diferente do registrado nesse dispositivo, indício de cookie roubado e
   reutilizado em outro navegador. Hoje existem `dispositivo_novo` e
   `agente_diferente`, que só pontuam e não resolvem o bloqueio.
4. **Comando de manutenção** `npm run dispositivos:liberar -- <email>`, com
   simulação por padrão e `--confirmar`, no molde do `conta:remover`.
5. **Longo prazo:** passkey (WebAuthn) como credencial do dispositivo, presa
   ao aparelho e resistente a roubo de cookie.

Fora do plano: reconhecer dispositivo por impressão digital (IP, user agent,
tela). É fácil de falsificar, muda o tempo todo e traz questão de privacidade.
IP e navegador continuam sendo sinais de risco, nunca identidade.
- O aviso de dispositivo novo vai para a central de notificações, que já tem
  tela (`/notificacoes`). Falta ainda avisar na hora as sessões que estão
  abertas (hoje o selo do menu atualiza a cada minuto e ao trocar de página).
- A troca de senha existe (`POST /api/auth/senha`) e encerra as outras sessões. Falta o fluxo de recuperação para quem esqueceu a senha (roadmap, 4.7).

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
