<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/tuxcoin-ascii-escuro.svg">
  <img src="assets/tuxcoin-ascii-claro.svg" alt="TuxCoin: pinguim de cartola e monóculo desenhado em caracteres, ao lado do nome" width="70%">
</picture>

### Documentação

As decisões, a segurança, o planejamento e os diários do projeto.<br>
O [README da raiz](../README.md) explica o que é o TuxCoin, como rodar local e como funciona o deploy.

![Documentos](https://img.shields.io/badge/documentos-37-c08a1e?style=for-the-badge&labelColor=1f2328)
![Seções](https://img.shields.io/badge/seções-6-c08a1e?style=for-the-badge&labelColor=1f2328)
![Idioma](https://img.shields.io/badge/idioma-português-c08a1e?style=for-the-badge&labelColor=1f2328)

<br>

<img src="assets/tuxcoin-docs-tree.svg" alt="Estrutura da pasta docs em forma de terminal: referencia, seguranca, infra, planejamento, projeto e diarios, com quantos documentos cada uma tem" width="600">

<br><br>

[Por onde começar](#por-onde-começar) ·
[Mapa](#mapa) ·
[Regras](#regras-para-manter-organizado)

</div>

---

## Por onde começar

| Se você quer... | Leia |
| --- | --- |
| Entender a aplicação por inteiro: fluxos, endpoints, dados, configuração | [`referencia/aplicacao.md`](referencia/aplicacao.md) |
| Ver o desenho da infraestrutura: rede, segredos, deploy, logs | [`referencia/arquitetura.md`](referencia/arquitetura.md) |
| Saber o que o projeto é e como foi decidido | [`projeto/divisao-equipe.md`](projeto/divisao-equipe.md) |
| Saber quem acessa o quê no Azure | [`projeto/matriz-acesso.md`](projeto/matriz-acesso.md) |
| Mexer nos segredos (criar, trocar, liberar acesso ao cofre) | [`infra/key-vault.md`](infra/key-vault.md) |
| Saber o que vem agora | [`planejamento/roadmap-funcionalidades.md`](planejamento/roadmap-funcionalidades.md) |
| Saber o que falta fazer, por pessoa | [`planejamento/melhorias-futuras.md`](planejamento/melhorias-futuras.md) |
| Testar ou corrigir segurança | [`seguranca/pontos-pentest-whitebox.md`](seguranca/pontos-pentest-whitebox.md) |
| Ver o pentest que fizemos no NuvemPay, de outro grupo | [`seguranca/pentest-nuvempay/`](seguranca/pentest-nuvempay/README.md), começando pela triagem |
| Saber quais caminhos são pegadinhas de propósito, e não cair neles | [`seguranca/iscas-do-pinguim.md`](seguranca/iscas-do-pinguim.md) |

> [!CAUTION]
> O `iscas-do-pinguim.md` é só para o time. Não compartilhe com quem fizer o
> teste black box, nem copie o conteúdo para lugar público.

## Mapa

### Referência
Como a aplicação funciona hoje. Estes dois acompanham o código.

| Documento | Do que trata |
| --- | --- |
| [`aplicacao.md`](referencia/aplicacao.md) | Fluxos, endpoints, dados, segurança, configuração e operação |
| [`arquitetura.md`](referencia/arquitetura.md) | Onde cada peça fica no Azure e quem fala com quem, em diagramas |

### Segurança
O que foi testado, o que foi achado e o que foi corrigido. Uma pasta por pentest, com um relatório por pessoa.

**Defesas do TuxCoin**

| Documento | Do que trata |
| --- | --- |
| [`pontos-pentest-whitebox.md`](seguranca/pontos-pentest-whitebox.md) | Pontos achados com acesso ao código (WB-xx), com como testar e corrigir |
| [`iscas-do-pinguim.md`](seguranca/iscas-do-pinguim.md) | As pegadinhas para o teste black box. Só para o time |

**Pentest no TuxCoin** (`seguranca/pentest-tuxcoin/`)

| Documento | Do que trata |
| --- | --- |
| [`blackbox-2026-10.md`](seguranca/pentest-tuxcoin/blackbox-2026-10.md) | Teste black box no TuxCoin, de 16 e 17/10/2026 |

**Pentest no NuvemPay, de outro grupo** (`seguranca/pentest-nuvempay/`)

| Documento | Do que trata |
| --- | --- |
| [`README.md`](seguranca/pentest-nuvempay/README.md) | Alvo, autorização, quem testou e por onde ler |
| [`triagem-unificada.md`](seguranca/pentest-nuvempay/triagem-unificada.md) | O resultado do time: cruza os relatórios e separa confirmado, suspeita, refutado e pendente |
| [`sara.md`](seguranca/pentest-nuvempay/sara.md) | Relatório da Sara, referência da triagem (09 a 16/11) |
| [`giovanni-1.md`](seguranca/pentest-nuvempay/giovanni-1.md) e [`giovanni-2.md`](seguranca/pentest-nuvempay/giovanni-2.md) | Relatórios do Giovanni (10/11 e 16/11) |
| [`luiz.md`](seguranca/pentest-nuvempay/luiz.md) | Relatório do Luiz, com figuras (10/11, reverificado em 19/11) |
| [`laura.md`](seguranca/pentest-nuvempay/laura.md) | Relatório da Laura, com evidências do Burp Suite (10 e 11/11, atualizado em 24/11) |
| [`yasmin.md`](seguranca/pentest-nuvempay/yasmin.md) | Relatório da Yasmin, em andamento |
| [`validacoes/`](seguranca/pentest-nuvempay/validacoes/) | Revalidação ao vivo de cada relatório por outra pessoa do time (`giovanni-por-luiz`, `laura-por-giovanni`, `luiz-por-giovanni`, `sara-por-luiz`) |

### Infra
Procedimentos de infraestrutura e deploy.

| Documento | Do que trata |
| --- | --- |
| [`key-vault.md`](infra/key-vault.md) | Cofre de segredos: como foi montado e como mexer nele |
| [`managed-identity-storage.md`](infra/managed-identity-storage.md) | Acesso ao Blob Storage pela identidade gerenciada, sem chave |
| [`email-acs.md`](infra/email-acs.md) | Envio real de e-mail pelo Azure Communication Services |
| [`janela-de-deploy.md`](infra/janela-de-deploy.md) | Roteiro do deploy de fundações, livro-razão e sessões |
| [`iac-bicep.md`](infra/iac-bicep.md) | A infra do `rg-tuxcoin` em Bicep (pasta `infra/`): o que cobre, o que falta conferir e como adotar sem quebrar o que está no ar |

`handoff-cicd-oidc.md` ainda está na branch `docs/handoff-cicd-oidc` e entra aqui quando o deploy por OIDC for aplicado.

### Planejamento
O que vem a seguir, e o desenho de cada parte antes do código.

| Documento | Do que trata |
| --- | --- |
| [`roadmap-funcionalidades.md`](planejamento/roadmap-funcionalidades.md) | Funcionalidades decididas, desenho de segurança e ordem de construção |
| [`autenticacao-adaptativa.md`](planejamento/autenticacao-adaptativa.md) | MFA adaptativo no login, para a entrega final |
| [`motor-risco.md`](planejamento/motor-risco.md) | Como o motor de risco pontua logins e ações |
| [`sessoes-dispositivos.md`](planejamento/sessoes-dispositivos.md) | Sessão, renovação rotativa e limite de dispositivos |
| [`cadastro.md`](planejamento/cadastro.md) | Criação de conta com verificação de e-mail |
| [`cutover-saldo.md`](planejamento/cutover-saldo.md) | Troca da transferência antiga pelo livro-razão |
| [`melhorias-futuras.md`](planejamento/melhorias-futuras.md) | Pontos da apresentação e da revisão do código, por pessoa |

### Projeto
Escopo, equipe, acessos e custo.

| Documento | Do que trata |
| --- | --- |
| [`divisao-equipe.md`](projeto/divisao-equipe.md) | Escopo, decisões de desenho e o deploy real no Azure |
| [`matriz-acesso.md`](projeto/matriz-acesso.md) | Quem acessa o quê, com o papel de cada um |
| [`custo-estimado.md`](projeto/custo-estimado.md) | Estimativa de custo mensal no Azure |

### Diários
Cada pessoa registra o que fez, os problemas que encontrou e como resolveu.

[Sara](diarios/diario-sara.md) ·
[Giovanni](diarios/diario-giovanni.md) ·
[Yasmin](diarios/diario_Yasmin.md) ·
[Luiz](diarios/diario-luiz.md) ·
[Laura](diarios/diario-laura.md)

## Regras para manter organizado

1. Cada documento tem um assunto. Fatos ficam no documento do assunto, e os
   outros apontam para ele com o caminho completo (`docs/pasta/arquivo.md`).
2. Ponto novo de segurança entra em `seguranca/pontos-pentest-whitebox.md`
   com o próximo número `WB-NN`.
3. Cada pessoa mantém o próprio diário em `diarios/diario-<nome>.md`.
4. Commits só de documentação levam `[skip ci]` na mensagem, para não
   acionar o deploy.
5. Ninguém publica direto na `main`. Toda mudança vai numa branch e entra
   por Pull Request, com outra pessoa olhando antes do merge. Tudo que cai
   na `main` publica em produção no Azure pelo deploy automático, então um
   push sem revisão pode derrubar o site ou subir algo errado. Mudança só
   de documentação entra por PR com `[skip ci]` e pode ser mergeada sem
   esperar revisão.
6. Ao mover ou renomear um arquivo, procure o nome antigo com
   `git grep "nome-antigo"` e corrija os links.
7. Quem muda uma rota, uma tela, uma tabela ou uma variável de ambiente
   atualiza `referencia/aplicacao.md` no mesmo PR. Esse documento só serve
   se acompanhar o código.
8. Quem muda a rede, um recurso do Azure ou um segredo atualiza
   `referencia/arquitetura.md` no mesmo PR.
9. Documento novo segue o mesmo padrão dos outros: a linha
   `<sub>[Documentação](../README.md) / Seção</sub>` acima do título, um
   resumo em destaque (`>`) logo abaixo dele, e o link de volta ao índice no
   fim. Também entra na tabela da seção dele neste arquivo.
10. Relatório de pentest vai na pasta do alvo, com o nome da pessoa:
    `seguranca/pentest-<alvo>/<nome>.md` (ou `.pdf`), figuras em
    `seguranca/pentest-<alvo>/img/<nome>/`, validação de relatório de outra
    pessoa em `seguranca/pentest-<alvo>/validacoes/<relatório>-por-<quem
    validou>.md`. Cada pasta tem um `README.md` com a lista dos relatórios.
