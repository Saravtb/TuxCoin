# Documentação do TuxCoin

Índice da pasta `docs/`. O `README.md` da raiz explica o projeto, como rodar
localmente e como foi o deploy. Aqui ficam as decisões, a segurança, o
planejamento e os diários.

## Estrutura

| Pasta | O que tem | Arquivos |
|---|---|---|
| `projeto/` | Escopo, equipe, acessos e custo | `divisao-equipe.md`, `matriz-acesso.md`, `custo-estimado.md` |
| `referencia/` | Como a aplicação funciona hoje (fluxos, endpoints, dados, segurança, configuração, operação) e os diagramas da arquitetura | `aplicacao.md`, `arquitetura.md` |
| `seguranca/` | Achados do pentest white box (WB-xx) e as pegadinhas para o teste black box | `pontos-pentest-whitebox.md`, `iscas-do-pinguim.md` |
| `planejamento/` | O que vem a seguir | `roadmap-funcionalidades.md`, `autenticacao-adaptativa.md`, `melhorias-futuras.md`, `cutover-saldo.md`, `sessoes-dispositivos.md`, `motor-risco.md`, `cadastro.md` |
| `diarios/` | Diário de bordo de cada pessoa | `diario-sara.md` (os demais entram aqui) |
| `infra/` | Procedimentos de infraestrutura e deploy | `janela-de-deploy.md`, `key-vault.md`, `managed-identity-storage.md`, `email-acs.md`, `handoff-cicd-oidc.md` (ainda na branch `docs/handoff-cicd-oidc`, entra quando o deploy por OIDC for aplicado) |

## Por onde começar

- Quer ver o desenho da infraestrutura (rede, segredos, deploy, logs): `referencia/arquitetura.md`.
- Quer entender a aplicação por inteiro (fluxos, endpoints, dados, configuração): `referencia/aplicacao.md`.
- Quer saber o que o projeto é e como foi decidido: `projeto/divisao-equipe.md`.
- Quer saber quem acessa o quê no Azure: `projeto/matriz-acesso.md`.
- Vai mexer nos segredos (criar, trocar, liberar acesso ao cofre): `infra/key-vault.md`.
- Quer saber o que vem agora: `planejamento/roadmap-funcionalidades.md`.
- Quer saber o que falta fazer por pessoa: `planejamento/melhorias-futuras.md`.
- Vai testar ou corrigir segurança: `seguranca/pontos-pentest-whitebox.md`.
- Quer saber quais caminhos são pegadinhas de propósito (e não cair neles): `seguranca/iscas-do-pinguim.md`. Só para o time, não compartilhar com quem fizer o teste black box.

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
