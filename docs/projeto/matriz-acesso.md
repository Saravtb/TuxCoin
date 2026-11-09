<sub>[Documentação](../README.md) / Projeto</sub>

# Matriz de acesso — Tux Coin

> Quem acessa o quê no Azure e na aplicação, com o papel e o motivo de cada um.

## Operadores (equipe, acesso ao Azure)

Autenticação via Microsoft Entra ID; autorização via Azure RBAC, atribuída
por recurso (e, no caso do Blob Storage, por container) no grupo
`rg-tuxcoin` — nunca um papel único de Owner para todos.

**Atribuído de verdade no Portal em 19/09** (nomes em inglês entre
parênteses — o Portal desse tenant está em português e traduziu os nomes
das funções internas, então quem for procurar no Portal deve buscar pelo
nome em português):

| Pessoa | Recurso | Papel Azure RBAC | Justificativa |
|---|---|---|---|
| Sara | Grupo de recursos `rg-tuxcoin` | Contribuidor (`Contributor`) — já tinha por ser quem criou a infra | Provisiona e mantém a infra geral |
| Giovanni | App Service `tuxcoin-app` | Contribuidor do Site (`Website Contributor`) | Deploy e configuração da página/API |
| Yasmin | PostgreSQL `tuxcoin-db` | Contribuidor (`Contributor`, escopo do recurso) | Schema, dados, backups |
| Luiz | Blob Storage — containers `comprovantes` e `avatars` | Colaborador de Dados do Storage Blob (`Storage Blob Data Contributor`, escopo do container) | Grava/lê recibos e fotos de perfil |
| Laura | Blob Storage — container `logs-auditoria` | Leitor de Dados do Storage Blob (`Storage Blob Data Reader`, escopo do container) | Só lê os logs — papel de auditoria/segurança, least privilege |

Duas pegadinhas encontradas na hora de atribuir, registradas aqui pra
economizar tempo de quem for mexer de novo:
- O nome exibido no Portal às vezes é a tradução em português da função
  (ex: `Website Contributor` = `Contribuidor do Site`, `Storage Blob Data
  Contributor` = `Colaborador de Dados do Storage Blob`) e a busca não
  encontra o termo em inglês — é preciso buscar pelo nome em português.
- Pra Luiz e Laura, o IAM **tem que ser aberto de dentro do container
  específico** (Storage Account → Contêineres → abre o container →
  Controle de acesso), nunca do IAM da Storage Account inteira — senão o
  escopo da atribuição vira a conta toda, e não só o container, quebrando
  o least privilege.

Tirem print do painel **Controle de acesso (IAM)** de cada recurso (e de
cada container, no caso do Luiz e da Laura) mostrando a atribuição — isso
é o item "acessos demonstrados" do critério de aceite. Vale destacar que
Luiz e Laura acessam o **mesmo** recurso (a conta de Blob Storage) com
escopos e permissões diferentes, o que é uma demonstração mais rica de
least privilege do que um papel por recurso inteiro.

## Key Vault `kv-tuxcoin-sv01` (atribuído em 11/10/2026)

Modelo de permissão Azure RBAC, escopo no próprio cofre.

| Quem | Papel (Portal em português) | Papel em inglês | Justificativa |
|---|---|---|---|
| Sara | Responsável pelos Segredos do Cofre de Chaves | Key Vault Secrets Officer | Cria e troca segredos |
| `tuxcoin-app` (identidade gerenciada do sistema) | Usuário de Segredos do Cofre de Chaves | Key Vault Secrets User | Só lê, resolve as referências das App Settings |

Pegadinhas deste cofre, detalhadas em `docs/infra/key-vault.md`: Proprietário
(Owner) não lê segredos, porque isso é plano de dados; a atribuição tem que
ser feita no IAM do **cofre** (no IAM do App Service as funções de segredo nem
aparecem); e o firewall do cofre vale para todos, inclusive para o dono.

## Clientes (usuários finais do app)

Autorização feita no servidor da aplicação (JWT), não no Azure:

- Cada cliente só autentica com seu próprio email/senha.
- Toda rota da API que retorna dados sensíveis (`/api/clientes/me`,
  `/api/transacoes`) filtra pelo `id` do cliente extraído do token — nunca
  por um id vindo da requisição.
- Não existe endpoint que liste todos os clientes ou o extrato de outro
  cliente.
- Upload de avatar: só o próprio cliente pode enviar/substituir o próprio
  avatar (mesma checagem por id do token).

| Cliente | Email | Acesso |
|---|---|---|
| Sara Antunes | sara@tuxcoin.test | Somente próprios dados (conta, extrato, avatar) |
| Giovanni | giovanni@tuxcoin.test | Somente próprios dados (conta, extrato, avatar) |
| Yasmin | yasmin@tuxcoin.test | Somente próprios dados (conta, extrato, avatar) |
| Luiz | luiz@tuxcoin.test | Somente próprios dados (conta, extrato, avatar) |
| Laura | laura@tuxcoin.test | Somente próprios dados (conta, extrato, avatar) |

Observação: os 5 clientes fictícios do app usam os mesmos nomes dos 5
operadores da equipe só por conveniência de teste — são papéis diferentes
(cliente do banco vs. operador do Azure) e não precisam corresponder ao
uso real de cada pessoa.

---

<sub>[Voltar ao índice da documentação](../README.md)</sub>
