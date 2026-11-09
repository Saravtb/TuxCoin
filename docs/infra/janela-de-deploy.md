<sub>[Documentação](../README.md) / Infra</sub>

# Janela de deploy: fundações, livro-razão e sessões

> Roteiro do deploy que publicou de uma vez fundações, livro-razão e sessões, com as conferências de antes e depois.

Publica de uma vez tudo que está nas branches empilhadas (PR #5, #6, #7 e
#9). Como `feat/sessoes` já contém os commits das outras três, **um único
merge** do PR #9 na `main` traz tudo e dispara **um único** deploy.

Documentos de apoio: `docs/planejamento/cutover-saldo.md` (migração 004 e
transferência), `docs/planejamento/sessoes-dispositivos.md` (sessões).

## O que vai mudar no site

- Transferência passa pelo livro-razão, com chave de idempotência.
- Login por cookies HttpOnly. **Todos entram de novo.**
- Tela nova de dispositivos em Configurações (limite de 3).
- O banco ganha tabelas novas (migrações 001 a 004).

## Antes (10 minutos)

1. Avisar o grupo: ninguém usa o site nem faz push na `main` durante a janela.
2. Anotar o horário (UTC) como ponto de restauração do Postgres. No Portal:
   `tuxcoin-db`, Backup e restauração, conferir que a restauração pontual
   está ativa.
3. Confirmar nas Application Settings do `tuxcoin-app` que `JWT_SECRET`
   existe (o app já sobe hoje com ele). `NODE_ENV` não precisa existir.
4. No PR #9, conferir que a base é `main` e que não há conflitos.

## Durante

5. Fazer o merge do PR #9 com "Create a merge commit", para preservar o
   histórico das etapas.
6. Abrir a aba Actions e acompanhar o workflow "Deploy no Azure App
   Service" até ficar verde.
7. **Assim que o deploy terminar**, abrir o SSH do `tuxcoin-app` (Portal,
   Ferramentas de desenvolvimento, SSH) e rodar:

   ```
   cd /home/site/wwwroot && node db/migrar.js
   ```

   Esperado: `Migracoes aplicadas: 001_identidade.sql, 002_livro_razao.sql,
   003_estorno_unico.sql, 004_cutover_saldo.sql`. Entre o fim do deploy e
   este passo o site responde erro nas telas de saldo, transferência e
   login, porque as tabelas ainda não existem. Faça os passos 6 e 7 seguidos.
8. Conferir a reconciliação, ainda no SSH:

   ```
   node -e "require('./src/ledger').reconciliar().then(r=>{console.log(JSON.stringify(r));process.exit(0)})"
   ```

   Esperado: `{"ok":true,"divergencias":[]}`.

## Depois: o que testar no site publicado

9. Entrar com um cliente de teste. O saldo tem de ser o mesmo de antes.
10. Fazer uma transferência pequena para outro cliente de teste:
    saldo muda, aparece no extrato dos dois e **o comprovante em PDF abre**
    (este é um ponto que ainda não foi testado com o Blob de verdade).
11. Clicar duas vezes rápido em "Confirmar e transferir" e conferir que só
    uma transferência foi feita.
12. Trocar o avatar e ver a foto aparecer.
13. Em Configurações, ver o dispositivo atual na lista. Entrar com a mesma
    conta num segundo navegador (janela anônima) e ver os dois. Encerrar o
    segundo com a senha.
14. Entrar com a mesma conta em mais dois navegadores e confirmar que o
    quarto dispositivo recebe "Limite de dispositivos atingido".
15. Sair e conferir que `/dashboard` volta para o login.
16. `/api/health` responde `ok`.

## Se algo der errado

- **Erro de transferência, saldo ou login logo após o deploy:** quase sempre
  é o passo 7 que ainda não rodou. Rode a migração.
- **O app não sobe:** abrir o Log stream. Se a mensagem for sobre
  `JWT_SECRET`, conferir o valor (mínimo de 32 caracteres, sem "troque").
  Em produção o valor vem do Key Vault: conferir se a referência resolveu
  (`docs/infra/key-vault.md`, seção 5).
- **Voltar atrás antes do passo 7:** reverter o merge e publicar de novo. O
  banco ainda não mudou.
- **Voltar atrás depois do passo 7:** o gatilho mantém
  `clientes.saldo_centavos` igual ao saldo das contas, então o código antigo
  mostra os saldos certos, mas transferências feitas por ele não chegam ao
  livro-razão. Se precisar voltar, ninguém transfere até restaurar o ponto do
  passo 2 ou refazer a cópia dos saldos para `contas`.

## Depois que funcionar

- Atualizar `docs/seguranca/pontos-pentest-whitebox.md`: WB-05 (revogação),
  WB-06, WB-09, WB-10, WB-11, WB-12 e WB-21 (token fora do `localStorage`)
  como CORRIGIDO ou PARCIAL, com a data. WB-19 foi fechado em 12/10/2026,
  quando o app passou a usar o usuário `tuxcoin_app`.
- O Key Vault foi criado em 11/10/2026 (`docs/infra/key-vault.md`) e já
  guarda `JWT_SECRET` e `AZURE_STORAGE_CONNECTION_STRING`.
- O app usa o usuário `tuxcoin_app` desde 12/10/2026. Migrações e scripts de
  administração precisam do `DATABASE_ADMIN_URL` passado na hora
  (`docs/infra/key-vault.md`, seção 6.5).
- Deploy por OIDC: o PR #53 (Giovanni, 14/10/2026 UTC) trocou o workflow para
  OIDC federado e a primeira execução passou. Falta confirmar com ele se a Basic
  Auth do SCM já foi desligada no Azure.
- Commit que muda só `docs/**` não dispara deploy (`paths-ignore`).

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
