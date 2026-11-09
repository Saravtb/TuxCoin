<div align="center">

<img src="public/logo.png" alt="Pinguim do TuxCoin" width="72">

### TuxCoin: interface

Telas do banco digital. O projeto inteiro está no [README da raiz](../README.md).

![Next.js](https://img.shields.io/badge/Next.js-16-c08a1e?style=for-the-badge&labelColor=1f2328&logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-c08a1e?style=for-the-badge&labelColor=1f2328&logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-c08a1e?style=for-the-badge&labelColor=1f2328&logo=typescript&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind-4-c08a1e?style=for-the-badge&labelColor=1f2328&logo=tailwindcss&logoColor=white)

</div>

---

## Como ele entra em produção

O front não roda como servidor em produção. O `npm run build` gera um site
estático em `out/`, o pacote de deploy copia esse conteúdo para `backend/public/`
e o Express serve tudo no mesmo host da API. Por isso não há CORS e as chamadas
usam caminhos relativos como `/api/auth/login`.

Em desenvolvimento, o `npm run dev` sobe o Next na porta 3000 e faz proxy de
`/api` para a API na porta 3001 (`next.config.ts`).

## Rodar

```bash
npm install
npm run dev        # http://localhost:3000 (a API precisa estar de pé na 3001)
```

> [!TIP]
> Antes de abrir um Pull Request, rode as três verificações:
>
> ```bash
> npx tsc --noEmit
> npx eslint src
> npm run build
> ```

## Telas

| Rota | Tela |
| --- | --- |
| `/` | Login |
| `/cadastro` | Criar conta, em três passos |
| `/esqueci-senha` | Recuperação de senha |
| `/dashboard` | Saldo, atalhos e últimas transações |
| `/transacoes` | Transferir por chave Pix |
| `/transferencias` | Extrato com filtros e comprovante em PDF |
| `/notificacoes` | Avisos de segurança e da conta |
| `/configuracoes` | Perfil, chaves Pix, senha, dispositivos e verificação em duas etapas |

As chamadas, uma a uma, estão na seção 9 de
[`docs/referencia/aplicacao.md`](../docs/referencia/aplicacao.md).

## Pontos que valem saber antes de mexer

- **Cliente HTTP único** em `src/lib/api.ts`. Ele manda o `X-CSRF-Token`, renova
  a sessão uma vez ao receber `TOKEN_EXPIRADO` e leva ao login se a renovação
  falhar. Não use `fetch` direto nas telas.
- **Sinais de login** em `src/lib/`: impressão do navegador (`fingerprint.ts`),
  comportamento de digitação (`comportamento.ts`) e prova de trabalho
  anti-robô (`provaTrabalho.ts`). O servidor valida o formato de cada um e os
  trata como sinais fracos do motor de risco, nunca como identidade.
- **Telas autenticadas** ficam dentro do `ClientLayout`, que confere a sessão,
  carrega o cliente e mostra o menu. `/` e `/cadastro` são públicas.

> [!WARNING]
> **Esta versão do Next muda convenções** em relação às anteriores. Leia o guia
> em `node_modules/next/dist/docs/` antes de mexer em rotas, cache ou
> configuração.
