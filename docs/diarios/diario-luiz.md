# Diário de bordo: Luiz

## Minha parte no projeto (de `docs/projeto/divisao-equipe.md` e `matriz-acesso.md`)

### Responsabilidade

- **Recurso:** Blob Storage `tuxcoinstorage`, containers `avatars` e `comprovantes`, com o papel **Colaborador de Dados do Storage Blob** no escopo de cada container (não da conta inteira).
- **Escopo técnico:** tudo que grava ou lê arquivo no Blob (`backend/src/blob.js`, `backend/src/avatar.js`, as rotas de avatar e comprovante) e as melhorias do Blob listadas em `docs/planejamento/melhorias-futuras.md`.
- **Itens do Blob em `melhorias-futuras.md`:**
  - [x] Limpar o avatar antigo quando o cliente troca de foto.
  - [x] Gerar miniatura do avatar.
  - [x] Identidade gerenciada no Storage, no lugar da chave da conta (WB-18). Aplicada em 15/10/2026; falta só desativar o segredo antigo no Key Vault.


## 13/10/2026: Avatar com miniatura e remoção do avatar antigo

### Objetivo

Fazer o container `avatars` parar de acumular fotos velhas e evitar baixar a imagem grande toda vez que só precisa do ícone pequeno, sem abrir brecha para apagar arquivo errado.

### O que já existia (e o que faltava)

- O upload já validava o **conteúdo real** do arquivo (magic bytes), ignorando extensão e `Content-Type` do navegador, e reencodava com `sharp` para descartar metadados e payload escondido.
- Ao trocar de foto, o avatar antigo **ficava para sempre** no Storage, sem dono.
- Só existia a imagem de 512 px, usada também nos ícones pequenos.

### O que foi feito, passo a passo, com o motivo

1. **Miniatura de 96 px (`avatar.js`)**: sai da mesma imagem enviada e passa pelo **mesmo reencode** da principal (rotação EXIF, corte, WebP). Assim a miniatura não vira um caminho para escapar da limpeza. Nome derivado do principal: `<uuid>-thumb.webp`, numa função só (`nomeMiniatura`), para a rota e a validação usarem a mesma regra.
2. **Ordem da troca (`routes/clientes.js`)**: 1) sobe o novo, 2) atualiza o banco, 3) só então apaga o antigo. Se algo falhar no meio, o cliente nunca fica sem foto. Se falhar antes do banco, os arquivos novos são removidos.
3. **Trava antes de apagar**: só apaga blob cujo nome bate com o padrão gerado pelo servidor (UUID v4 + `.webp`). Mesmo que o valor guardado no banco venha adulterado (`../`, nome de comprovante, outro container), a limpeza não toca em nada fora do padrão.
4. **Falha na limpeza não derruba a troca**: a foto nova já está valendo; se apagar o antigo falhar, fica registrado na auditoria (`avatar_limpeza_falhou`) e o blob fica órfão, em vez de devolver erro ao cliente. Sucesso também é auditado (`avatar_antigo_removido`).
5. **`blob.js`**: `arquivoExiste` (só metadados) e `apagarArquivo` com `deleteIfExists` (arquivo que já sumiu não é erro) e remoção de snapshots.
6. **Avatares antigos sem miniatura**: a rota cai para a imagem principal, então o front sempre recebe uma URL que funciona.

### Limitações (o que isso não prova)

- Avatares trocados **antes** desta mudança continuam órfãos no container; a limpeza vale daqui para frente.
- A remoção depende do app conseguir apagar no container; com permissão errada, a falha só aparece na auditoria.


## 14/10 a 15/10/2026: Preenchimento de endereço pelo CEP

### Objetivo

No cadastro e na edição de dados, preencher rua, bairro, cidade e UF a partir do CEP, **sem token no código** e sem abrir uma porta nova de ataque, já que outra equipe vai fazer pentest caixa-preta.

### O que é cada peça (e por que ela existe no projeto)

- **ViaCEP e BrasilAPI**: serviços públicos de CEP, gratuitos e **sem chave**. ViaCEP é o principal; BrasilAPI entra se o primeiro falhar.
- **`backend/src/cep.js`**: faz a consulta, valida e limpa a resposta.
- **`GET /api/cep/:cep` (`backend/src/routes/cep.js`)**: rota pública (o cadastro usa antes de existir conta), com rate limit.

### Decisão: a consulta passa pelo backend

A CSP do site só libera `connect-src 'self'`. Chamar o ViaCEP direto do navegador exigiria afrouxar a CSP. Passando pelo backend, a CSP fica como estava, dá para limitar o abuso e devolver só os campos esperados.

### O que foi feito, passo a passo, com o motivo

1. **Contra SSRF**: o CEP só entra na URL depois de validado como 8 dígitos (`normalizarCep`); o host é fixo no código; `redirect: 'error'` recusa redirecionamento. Testado com `abc`, `123` e `../../etc`: todos 400.
2. **Contra abuso**: `limitarCep`, 30 consultas a cada 10 minutos por IP, para a rota não virar proxy gratuito.
3. **Resposta tratada como não confiável**: corpo acima de 4 KB é descartado; textos sem caracteres de controle e sem `<` `>`, com tamanho máximo; UF só se estiver na lista dos 27 estados.
4. **Disponibilidade**: timeout de 4 s por provedor e cache em memória (24 h, até 1000 CEPs). Se os dois provedores falharem, a resposta é genérica (503) e a pessoa preenche à mão.
5. **Erros sem detalhe**: o motivo da falha fica só no log do servidor.

### Resultado dos testes

- **`backend/test/cep.test.js`**: 8 testes, todos passando (validação, cache, troca de provedor, formatos reais do ViaCEP e da BrasilAPI com `fetch` simulado, UF inválida, resposta enorme, redirecionamento recusado).
- **Rota**: 200 com endereço, 404 para CEP inexistente, 400 para entrada inválida e 429 depois de 30 chamadas.

### Limitações (o que isso não prova)

- Os provedores reais não foram chamados do ambiente de desenvolvimento (rede bloqueada); os formatos foram simulados.
- O CEP digitado sai do sistema para o ViaCEP ou a BrasilAPI. É dado de baixo risco, mas é envio a terceiro.

### Também nesta entrega (frontend, resumido)

Nova tela de login, tela de carregamento com a barra animada, página inicial com data, hora e sino de notificações, e animações (todas desligam com "reduzir movimento"). Só visual.


## 15/10/2026 (noite): Tema escuro em Extrato, Transferir, Configurações e Notificações

### Objetivo

Padronizar o visual das telas logadas **sem mexer em nenhuma regra**: chamadas ao servidor, validações, step-up e idempotência da transferência ficam iguais.

### O que foi feito e como foi conferido

1. Troquei só classes e layout. As únicas mudanças de comportamento foram pedidas ou triviais: extrato com 5 transações por página, botão para limpar a busca na transferência, e botões "+ chave Pix" escondidos quando todas as chaves já existem.
2. **Teste de interação em Configurações** (15 verificações, todas passando): trocar foto, editar dados, trocar e-mail, trocar senha, gerar códigos de recuperação, cadastrar/copiar/remover chave Pix, encerrar dispositivo com senha e encerrar conta (o botão final só libera com senha + "ENCERRAR"). Conferi que os pedidos ao servidor saíram no mesmo formato de antes (ex.: `PUT /conta/dados`, `POST /auth/senha`, `DELETE /pix/chaves/1`).
3. A janela de step-up ("Confirme que é você") e as telas obrigatórias (ativar segundo fator, completar dados) também ficaram escuras, porque usam os mesmos componentes.

### Limitações

- Os testes de interação usaram o servidor simulado; em produção foram conferidos a transferência, o comprovante e a troca de foto.


## 15/10/2026: Identidade gerenciada no Storage (WB-18)

### Objetivo

Tirar do app a **chave da conta** do Storage. A chave dava controle total do `tuxcoinstorage`, ignorava o RBAC por container da matriz de acesso, ficou um tempo em texto nas App Settings e aparecia resolvida no `printenv` do console SSH/Kudu (ver WB-18 e WB-32 em `docs/seguranca/pontos-pentest-whitebox.md`).

### O que é cada peça (e por que ela existe no projeto)

- **Chave da conta (shared key)**: segredo com poder total sobre o Storage. Quem copia, usa de qualquer lugar até a chave ser trocada.
- **Identidade gerenciada**: identidade do próprio `tuxcoin-app` no Entra ID. O app pede um token de curta duração na hora; não existe segredo guardado.
- **RBAC por container**: o que a identidade pode fazer é definido por papel, em cada container.
- **`@azure/identity`**: biblioteca da Microsoft que obtém o token (`ManagedIdentityCredential`).

### O que foi feito no código (PR #111)

1. **`backend/src/blob.js`** passou a aceitar dois modos:
   - `AZURE_STORAGE_ACCOUNT_URL` definida: identidade gerenciada, sem chave. Em produção usa **só** `ManagedIdentityCredential`; em desenvolvimento, `DefaultAzureCredential`. Tem prioridade sobre a connection string.
   - Só `AZURE_STORAGE_CONNECTION_STRING`: chave, como antes. Mantém o Azurite local (que não aceita Entra ID) e a produção funcionando até a troca.
2. **Travas**: URL sem `https` é recusada (o token não trafega em texto puro); com as duas variáveis definidas, usa a identidade e avisa no log; o log de inicialização diz qual modo está em uso.
3. **Sem mudança de comportamento no deploy**: sem a variável nova, nada muda em produção. A troca acontece só quando a variável é criada no Azure.
4. O passo 3 do plano antigo (trocar SAS por User Delegation SAS) **não foi necessário**: o app já não gera SAS desde que avatar e comprovante passaram a ser servidos pelo próprio backend.
5. Passo a passo da troca e de como voltar atrás em `docs/infra/managed-identity-storage.md`.

### Resultado dos testes (código)

- **`backend/test/blob.test.js`**: 7 testes (sem variável, só chave, identidade em produção e em desenvolvimento, as duas variáveis, URL com caminho, URL inválida), todos passando.
- **Modo chave com Azurite**: criar containers, health check, upload, download, log de auditoria e exclusão funcionaram.
- **Modo identidade**: tentou obter o token sem usar chave (falha esperada fora do Azure).
- **Suíte do backend**: 371 testes sem falha. O `rotaAuditoria.test.js`, que veio do `main`, trava por tempo no ambiente local também sem esta mudança.

### O que foi feito no Azure, passo a passo

1. **Identidade do `tuxcoin-app`**: já estava ativa (atribuída pelo sistema), porque o app já a usava para ler o Key Vault. Antes ela só tinha "Utilizador de Segredos do Key Vault".
2. **Papel "Contribuinte de Dados do Armazenamento de Blobs"** dado à identidade **em cada container**: `avatars`, `comprovantes` e `logs-auditoria`. Não na conta inteira, para manter o privilégio mínimo.
3. **Deploy do código**: entrou junto com o deploy do PR #112, que veio logo depois do #111.
4. **Variável `AZURE_STORAGE_ACCOUNT_URL`** criada no App Service, mantendo a chave antiga como plano B.
5. **Teste em produção**: `/api/health` com `"blob":"ok"`, troca de foto (gravação em `avatars`) e transferência com download do comprovante (gravação e leitura em `comprovantes`).
6. **Removida a `AZURE_STORAGE_CONNECTION_STRING`** do App Service. Health continuou ok.
7. **Desligado "Permitir acesso à chave da conta de armazenamento"** no `tuxcoinstorage`. A autorização do Microsoft Entra no portal já estava como padrão. Health continuou ok.
8. **Giradas key1 e key2**: as chaves antigas, que ficaram expostas, não valem mais nem se o acesso por chave for religado por engano.

### Problemas encontrados no caminho

- **Subscrição errada no seletor de identidades**: existem duas subscrições chamadas "Azure for Students". No `logs-auditoria` o portal abriu a errada (`3ed31a59…`) e a lista de App Services veio vazia. Resolvido escolhendo a `7480ff4d…`. Conferido no fim pela lista de atribuições da identidade: Key Vault + os 3 containers.
- **Deploy do PR #111 não apareceu sozinho**: o #112 foi integrado em seguida e o deploy dele já levou o código. Conferido que o commit publicado continha a mudança antes de criar a variável.
- **Key Vault bloqueado pelo firewall**: ao tentar desativar o segredo `app-storage-connection`, o cofre recusou meu IP. Não liberei o IP no firewall, para não abrir o cofre por causa de uma limpeza que não afeta o app.

### Resultado

| Antes | Depois |
|---|---|
| Chave da conta com poder total, guardada nas configurações do app | Nenhum segredo do Storage no app |
| Visível no `printenv` do console SSH/Kudu | Nada para ver: o token é pedido na hora e vale minutos |
| Ignorava o RBAC por container | Identidade só com dados dos 3 containers que o app usa |
| Chave nunca trocada desde 19/09 | Acesso por chave desligado e key1/key2 giradas |

### Limitações (o que isso não prova)

- O segredo `app-storage-connection` continua ativo no Key Vault, mas sem valor útil: as chaves foram giradas e o Storage não aceita mais chave. Falta desativá-lo por um acesso permitido pelo firewall do cofre.
- A identidade do app tem leitura, escrita e exclusão nos 3 containers. Quem conseguir executar código **dentro** do app continua podendo usar essa identidade enquanto o app estiver no ar; o ganho é que não há mais segredo para levar embora nem acesso fora desses containers.
- O modo usado foi confirmado indiretamente (a chave foi removida e desligada e o app continuou funcionando); a linha de log de inicialização não foi conferida no Fluxo de log.
- No `tuxcoinstorage`, a visão geral mostra "Acesso à rede pública: Ativado". A documentação diz que o Storage só aceita o Private Endpoint. Falta conferir se é "ativado só para redes selecionadas".

### Próximos passos

- Desativar o segredo `app-storage-connection` no `kv-tuxcoin-sv01` (seção 3.6 de `docs/infra/managed-identity-storage.md`).
- Atualizar o WB-18 para corrigido e o item de `melhorias-futuras.md` para feito.
- Conferir o acesso de rede pública do `tuxcoinstorage`.


## 16/10/2026: Horário do comprovante em PDF

### Objetivo

Corrigir a data e hora do comprovante, que não batiam com a tela de sucesso da transferência.

### O que estava errado

O PDF é gerado no servidor e formatava a data sem fuso fixo, então saía no fuso do servidor. O App Service roda em UTC: uma transferência feita às 21:57 de 15/10 aparecia no comprovante como **00:57 de 16/10**. O registro guardado no banco estava certo; só a exibição no PDF estava errada.

### O que foi feito

1. **`backend/src/comprovante.js`**: nova função `dataHoraBrasilia`, que formata com `timeZone: 'America/Sao_Paulo'`, usada no campo "Data e hora".
2. **`backend/test/comprovante.test.js`**: teste com o caso real (00:57:50 UTC de 16/10 vira 15/10/2026, 21:57:50) e uma virada de ano.

### Resultado dos testes

- O teste passa com o processo em UTC (como no Azure) e em outro fuso (`Asia/Tokyo`): a hora sai sempre no horário de Brasília.
- PDF gerado de verdade com o servidor em UTC: "15/10/2026, 21:57:50".

### Limitações

- Comprovantes **já gerados** continuam com a hora antiga, porque o PDF fica salvo no Blob; a correção vale para os novos.
