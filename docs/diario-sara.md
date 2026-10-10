# Diário de bordo: Sara

## 09/10/2026: NSG na sub-rede dos Private Endpoints

### Objetivo

Executar o item de hardening que já estava planejado em `docs/divisao-equipe.md` (seção "Em aberto") e no meu checklist de infra: colocar um Grupo de Segurança de Rede (NSG) na sub-rede `private-endpoints`, para filtrar quem pode falar com o Private Endpoint do Storage.

### O que é cada peça (e por que ela existe no projeto)

- **VNet `rg-tuxcoin-vnet`**: a rede privada do projeto. Está dividida em três sub-redes: `default` (Postgres), `private-endpoints` (Storage) e `app-service-outbound` (saída do App Service).
- **Private Endpoint do Storage**: uma "porta de entrada" para a Storage Account colocada dentro da nossa rede privada. Por causa dele a Storage Account pode ficar sem acesso público. Só quem está dentro da VNet alcança.
- **NSG (Network Security Group)**: um firewall que se associa a uma sub-rede. Funciona como uma lista de regras do tipo "quem pode falar com quem, em qual porta". As regras são avaliadas por prioridade, da menor para a maior, e a primeira que casar decide.
- **Regras padrão do Azure**: todo NSG nasce com três regras de entrada (65000, 65001 e 65500). A `AllowVnetInBound` (65000) libera qualquer sub-rede da VNet para falar com qualquer outra. Esse é o motivo do trabalho: sem NSG, e mesmo com um NSG vazio, o Postgres (ou qualquer recurso futuro na VNet) conseguiria alcançar o endpoint do Storage sem precisar.
- **Política de rede para pontos de extremidade privados**: por padrão, Private Endpoints ignoram NSG. Essa opção, na sub-rede, é o que faz o NSG ser aplicado ao tráfego do endpoint. Sem ela, as regras existem mas não filtram nada.

### O que foi feito, passo a passo, com o motivo

1. **Teste de ponto de partida** em `/api/health`: Postgres ok e Blob ok. Motivo: ter certeza de que tudo funcionava antes de mexer, para saber que qualquer falha depois seria causada pela mudança.
2. **Criação do NSG** `nsg-tuxcoin-private-endpoints`, no `rg-tuxcoin`, região Brazil South, com a tag `responsavel: sara`. Motivo: mesma região dos outros recursos e mesmo padrão de rótulo.
3. **Regra de entrada 100, `allow-appservice-https`**: origem `10.0.2.0/24` (sub-rede do App Service), destino `10.0.1.0/24` (sub-rede dos Private Endpoints), TCP 443, permitir. Motivo: o App Service é o único que precisa do Storage, e o Blob usa só HTTPS. Liberei apenas isso.
4. **Regra de entrada 4000, `deny-all-inbound`**: qualquer origem, qualquer destino, qualquer porta, negar. Motivo: como 4000 é menor que 65000, ela é avaliada antes da `AllowVnetInBound` e bloqueia todo o resto. Resultado: só a regra 100 passa.
   - O Portal mostrou um aviso dizendo que a regra impede o tráfego do `AzureLoadBalancer`. Decidi ignorar: esse aviso é genérico, serve para sub-redes com VMs atrás de load balancer. A sub-rede `private-endpoints` só tem o Private Endpoint, e o tráfego do App Service vem da `10.0.2.0/24`, coberto pela regra 100. Não criei regra extra para o `AzureLoadBalancer`, porque seria mais uma regra sem efeito prático para explicar.
   - As descrições das regras têm limite de 140 caracteres, então ficaram curtas.
5. **Associação do NSG à sub-rede `private-endpoints`** e **política de rede do endpoint em "Grupos de segurança de rede"**, na mesma tela de edição da sub-rede. Motivo: sem a segunda parte o filtro não valeria (ver explicação acima).
6. **Testes depois da mudança**: `/api/health` com Postgres e Blob ok, upload de avatar funcionando (escrita e leitura no container `avatars`) e transferência com download do comprovante em PDF (container `comprovantes`). Motivo: o health tem cache curto, então o teste que realmente prova que o App Service ainda alcança o Blob é o funcional.

### Problemas encontrados no caminho

- **O domínio padrão do App Service tem sufixo aleatório**: `tuxcoin-app-fudmezhghuc9fsf4.brazilsouth-01.azurewebsites.net`. O endereço `tuxcoin-app.azurewebsites.net`, que estávamos usando como referência, não resolve (erro de DNS). O domínio real fica na Visão geral do recurso, campo "Domínio padrão".
- **CORS desatualizado**: o `server.js` libera `localhost:3000` e `https://tuxcoin-app.azurewebsites.net`, um domínio que não existe de verdade. Como o frontend é servido pelo próprio Express (mesma origem), o app funciona, então não bloqueou nada, mas a lista precisa ser corrigida.
- **Network Watcher**: a busca em inglês levou para a página de Entra ID ("Aplicativo Empresarial"), que deu 401. Isso não era bloqueio do tenant. O serviço certo, no Portal em português, chama **Observador de Rede**. O recurso `NetworkWatcher_brazilsouth` já existia no `NetworkWatcherRG`.
- **Ferramentas de diagnóstico pedem VM**: tanto a Verificação de fluxo de IP quanto as Regras de segurança eficazes só listam grupos de recursos com máquinas virtuais, e o `rg-tuxcoin` não tem nenhuma. Decidi não criar VM só para gerar um print, por causa do custo.

### Evidências guardadas

- Print do NSG com as regras 100 e 4000 acima das três padrão.
- Print da sub-rede `private-endpoints` com o NSG associado e a política de rede em "Grupos de segurança de rede".
- Print da lista de sub-redes da VNet, mostrando o NSG só na `private-endpoints`.
- Teste funcional (avatar e comprovante) passando com o NSG ativo.

### Limitações (o que isso não prova)

- Provei o lado "permitido" (o App Service continua alcançando o Blob). **Não provei ativamente o lado "bloqueado"** (tentar chegar no endpoint a partir da sub-rede do Postgres e ver a negação). Sem VM, não consegui usar as ferramentas de diagnóstico. Pretendo validar isso no pentest.
- O ganho prático hoje é pequeno: só o App Service precisa do Storage e não há mais nada na VNet para abusar da regra padrão. É hardening preventivo, alinhado ao princípio de menor privilégio, e não a correção de uma falha explorável.

### Próximos passos

- Corrigir a lista de origens do CORS no `server.js` com o domínio real do App Service (combinar com o Giovanni, dono do arquivo).
- Registrar o NSG como concluído em `divisao-equipe.md` e `melhorias-futuras.md`.
- Próximo item da minha lista: conferir o espelho dos logs de auditoria no Blob, depois o alerta de orçamento.
