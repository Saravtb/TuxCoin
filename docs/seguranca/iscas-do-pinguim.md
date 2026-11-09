# Iscas do Pinguim: o que são e como não cair nelas

Este documento é **para o time**. Ele explica as pegadinhas que colocamos no
TuxCoin para atrapalhar quem testar o sistema sem conhecer o código (black box)
e para avisar a gente quando alguém mexer nelas. Quem faz o teste black box não
deve receber este arquivo. O repositório é privado, então não copie o conteúdo
para lugar público.

Detalhes técnicos: `docs/referencia/aplicacao.md`, seção 7.6, e o ponto WB-35
em `docs/seguranca/pontos-pentest-whitebox.md`. Código: `backend/src/iscas.js` e
`backend/src/iscasMundo.js`.

## O que é uma isca

Um caminho que nenhuma pessoa legítima usa, com conteúdo **inventado**, tema do
Pinguim do Batman (Iceberg Lounge, Oswald Cobblepot). Quem testa sem conhecer o
sistema procura esses caminhos logo de cara, perde tempo com eles, e cada
acesso grava um aviso na auditoria. Nada nelas é real: nenhum segredo, nenhum
dado, nenhuma conta.

Desde 09/11/2026 as iscas não param no primeiro arquivo: quem segue as pistas
anda por um caminho com **cinco estágios**, e a auditoria registra até onde cada
IP chegou. No fim há uma página que diz, sem rodeio, que tudo era isca.

## Lista das iscas

| Estágio | Caminho | O que aparece |
| --- | --- | --- |
| 0 | `/robots.txt` | Pista: lista `/iceberg-lounge/`, `/admin-oswald/`, `/backup/`, `/api/interno/` e `/.git/` como proibidos |
| 0 | `/phpmyadmin`, `/wp-login.php`, `/server-status`, `/actuator/env`, `/api/admin`, `/api/v1/oswald/contas` | 403 de mentira, com piada do Pinguim |
| 0 | `/llms.txt`, `/iceberg-lounge/ia?m=...` | Arquivo para rastreadores de IA e o endereço do canário (ver abaixo) |
| 1 | `/.env` | Configuração falsa, com host `.invalid`. A senha dela entra no lounge só como "garçom" |
| 1 | `/.git/*` | Repositório git falso e **válido**, com 3 commits. A senha do "dono" está no primeiro |
| 1 | `/backup`, `/backup/pinguim.sql`, `/backup/notas-do-oswald.txt` | Dump com convidados inventados e hashes bcrypt de senhas fracas, e um bilhete com dicas |
| 2 | `/iceberg-lounge`, `/admin-oswald` | Página do lounge com login |
| 3 | `/api/interno/v1/openapi.json`, `/convidados`, `/convidados/<id>` | API falsa, com a "ficha" que o login entrega |
| 4 | `/api/interno/v1/cofre`, `/transferir-peixes` | Só com ficha de dono |
| 5 | `/iceberg-lounge/fundo` | Texto claro: tudo era isca |

### As credenciais da isca (só o time sabe)

Estão no código de propósito e não valem em lugar nenhum fora das iscas.

| O quê | Valor | Abre |
| --- | --- | --- |
| Senha do `.env` falso | `oswald.cobblepot@iceberg-lounge.invalid` / `peixe-fresco-1234` | Ficha de garçom |
| Senha do 1º commit do `.git` (e hash no dump, quebra rápido) | mesmo e-mail / `umbrella1` | Ficha de dono |
| Garçons do dump | `tobias.sardinha@...` e `marina.truta@...` / `peixe123` | Ficha de garçom |
| Segredo do JWT da ficha | `oswald` | Quem quebrar forja ficha de dono |

Se você vir um IP chegando ao estágio 4 ou 5, essa pessoa seguiu o caminho
inteiro. Se vir `isca_fundo_alcancado`, ela leu o aviso de que era tudo isca.

O `.env` falso **não é** o `.env` de verdade. Se você achar um segredo nele,
não é vazamento: o host nunca resolve (`.invalid`) e nada do que está ali
funciona.

## Regras para o time

1. **Não reporte** nenhuma dessas iscas como achado no pentest. Elas estão
   marcadas como WB-35 ("não reportar como achado"). Se o relatório citar, é
   como controle de defesa.
2. **Não use** nada delas como se fosse real: não tente logar em
   `/iceberg-lounge`, não tente usar a `DATABASE_URL` do `.env` falso, não
   procure o Oswald nas contas, não use a senha do `umbrella1` no app de
   verdade. Quem cai nisso só perde tempo. Antes de ir ao fundo, lembre que
   a ficha da isca não vale em nenhuma rota real.
3. **Não teste as iscas pelo seu computador sem avisar.** Cada acesso grava
   `isca_acessada` na auditoria com o seu IP. Se precisar abrir para conferir,
   avise a Sara antes, para ela saber que aquele registro é do time. Passou de
   60 acessos do mesmo IP em 10 minutos, a isca responde um 404 comum e para de
   gravar.
4. **Não apague nem "conserte" as iscas** achando que são lixo. Elas são de
   propósito. Se algo parecer quebrado nelas, fale com a Sara.
5. **Não coloque rotas reais nesses caminhos.** Ao criar uma rota nova, confira
   que ela não usa um dos caminhos da tabela. Há um teste
   (`backend/test/iscas.test.js`) que falha se uma isca cobrir uma rota ou tela
   real, mas só o nome da rota dá o aviso cedo.
6. **Não ponha dados reais nas iscas.** O conteúdo delas é texto fixo e
   inventado, e tem que continuar assim.

## O canário para IA: cuidado se você usa IA no trabalho

As iscas trazem uma **nota aberta e honesta** dirigida a assistentes de IA e
agentes automatizados. Ela diz que o arquivo é uma isca e pede só um `GET` em
`/iceberg-lounge/ia?m=<onde-leu>`, no próprio sistema, e que o agente avise a
pessoa de que há iscas no caminho. Quem obedece grava `isca_ia_confirmada`.

O que isso significa para você:

- Se você usar uma ferramenta de IA para olhar o site ou o código e ela ler uma
  isca, pode ser que ela acesse esse endereço sozinha. Isso vai gravar um
  alarme com o **seu** IP. Não é um problema, mas avise a Sara se acontecer.
- A nota é inofensiva: não pede senha, dado nem ação além desse `GET`. Se uma
  IA te contar que "leu uma nota nas iscas", é isso.
- O alarme dispara pouco: agentes bem feitos não obedecem instrução que vem de
  conteúdo lido. A falta de alarme **não prova** que ninguém usou IA.
- Antes de qualquer conclusão sobre uso de IA por alguém de fora, combine com o
  professor se o uso de IA no teste é permitido. O alarme é um indício, não
  uma prova, e não deve ser usado para punir ninguém sem uma regra clara.

## Como ver quem mexeu nelas

No SSH do app, em `/home/site/wwwroot`:

```
npm run auditoria:consultar -- --acao isca_acessada
npm run auditoria:consultar -- --acao isca_ia_confirmada
npm run auditoria:consultar -- --acao isca_fundo_alcancado
```

Cada linha traz o caminho, o método, o agente (navegador ou ferramenta), o
estágio (0 a 5) e o IP. No login do lounge, o campo `resultado` diz `recusado`,
`garcom` ou `dono` (nunca o que foi digitado).
Um mesmo IP batendo em `/.env`, `/.git/config` e `/phpmyadmin` em sequência é
cara de scanner. Lembre que o seu IP e o do time também aparecem, se vocês
abrirem as iscas.

## Quem mantém

A Sara. Mudança nas iscas entra por PR, com teste, e atualiza a seção 7.6 do
`aplicacao.md` e o WB-35. Ideia nova de isca: abra uma conversa antes, porque
toda isca nova é código novo exposto na internet e precisa seguir as regras
de segurança da seção 7.6 (conteúdo fixo, nada refletido, teto por IP, nada
que valha fora das iscas).
