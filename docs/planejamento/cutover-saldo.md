<sub>[Documentação](../README.md) / Planejamento</sub>

# Cutover do saldo para o livro-razão

> Procedimento para trocar a transferência antiga (que mexe em
> `clientes.saldo_centavos`) pela função `moverSaldo` (livro-razão). Branch:
> `feat/cutover-saldo`. Decisões de desenho em
> `docs/planejamento/roadmap-funcionalidades.md`, item 4.4.

## O que muda

- `/api/transacoes/transferir` passa a chamar `moverSaldo`. O cabeçalho
  `Idempotency-Key` é obrigatório. O front gera uma chave por transferência
  e reaproveita ao tentar de novo a mesma.
- O valor precisa ser um inteiro em centavos. Texto e decimal são recusados
  (WB-11). A descrição vira texto simples de até 140 caracteres (WB-12).
- O saldo exibido (`/api/clientes/me`) vem de `contas`. A coluna
  `clientes.saldo_centavos` vira espelho somente leitura, mantido por gatilho.
- As duas linhas do extrato (`transacoes`) são gravadas na mesma transação
  do dinheiro e ganham `operacao_id`.
- Migração `004_cutover_saldo.sql`: cria a conta corrente de cada cliente,
  copia o saldo atual como operação `saldo_inicial` (tesouraria para a
  conta) e liga o gatilho do espelho. A tesouraria fica negativa no valor
  total dos saldos copiados, o que é esperado.
- O `npm run seed` agora aplica as migrações e cria o saldo inicial pelo
  livro-razão.

## Ordem na produção

O banco é privado (Private Endpoint), então a migração roda de dentro do App
Service, pelo SSH do Portal. Desde 12/10/2026 o app usa o usuário
`tuxcoin_app`, que não tem DDL, então o `migrar` precisa do administrador
passado na hora: `DATABASE_ADMIN_URL` com o valor do segredo
`admin-database-url` (`docs/infra/key-vault.md`, seção 6.5). Depois de uma
migração que cria tabela, rodar `npm run papeis` de novo para o
`tuxcoin_app` receber permissão nela (e acrescentar a tabela em
`backend/db/papeis.js`).

1. Avisar o grupo: nenhuma transferência durante a janela.
2. Fazer um ponto de restauração do banco (backup sob demanda ou anotar o
   horário para restauração pontual).
3. Parar o app (Portal, App Service, Parar).
4. Publicar o código da `feat/cutover-saldo` (Kudu manual ou merge na `main`
   com o fluxo combinado).
5. Iniciar o app. Antes de testar, abrir o SSH e rodar:
   `cd /home/site/wwwroot && node db/migrar.js`
   A saída deve listar as migrações 001 a 004.
6. Conferir a reconciliação, ainda no SSH:
   `node -e "require('./src/ledger').reconciliar().then(r=>{console.log(JSON.stringify(r));process.exit(0)})"`
   O esperado é `{"ok":true,"divergencias":[]}`.
7. Testar no site: login, saldo igual ao de antes, uma transferência pequena
   entre dois clientes de teste, extrato com a linha nova e comprovante.
8. Clicar duas vezes no botão de confirmar e conferir que só uma
   transferência acontece.

Entre os passos 4 e 5 o app novo responde erro nas telas de saldo e
transferência, porque as tabelas novas ainda não existem. Por isso o app fica
parado até a migração rodar.

## Se algo der errado

- Antes do passo 5: voltar o código anterior. Nada mudou no banco.
- Depois do passo 5: o gatilho mantém `clientes.saldo_centavos` igual ao
  saldo das contas, então o código antigo volta a mostrar os saldos
  corretos. Mas transferências feitas pelo código antigo depois disso não
  chegam ao livro-razão e os saldos divergem. Se precisar voltar, não deixe
  ninguém transferir até restaurar o ponto do passo 2, ou até refazer a
  cópia dos saldos para `contas`.

## Depois do deploy

- Atualizar `docs/seguranca/pontos-pentest-whitebox.md`: WB-09, WB-10,
  WB-11 e WB-12 como CORRIGIDO (ou PARCIAL) com a data. WB-19 já foi fechado
  em 12/10/2026 com a troca para o usuário `tuxcoin_app`.
- Rodar a reconciliação de tempos em tempos (futuro: tarefa agendada com
  alerta).

## Como foi testado

- Banco local com dados no formato antigo (clientes com saldo e extrato):
  a migração copiou os saldos, a reconciliação fechou e o usuário
  `tuxcoin_app` conseguiu operar.
- Pela API: sem chave dá 400, repetir a chave devolve a mesma transferência
  sem duplicar, mesma chave com outro valor dá 409, 12 cliques simultâneos
  com a mesma chave geram uma única transferência, valores decimais, texto e
  acima do teto são recusados.
- 26 testes automatizados (`npm test`), incluindo concorrência.
- Ainda não testado: comprovante em PDF com o Azurite (o Blob não estava
  disponível no ambiente de teste) e o fluxo completo no navegador.

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
