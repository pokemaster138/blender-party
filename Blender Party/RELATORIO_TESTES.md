# Relatório de testes — Blender Party 0.4

Data: 14/12/2026

## Checks executados

| Check | Resultado | Escopo |
|---|---|---|
| `node --check server.js` | PASSOU | Sintaxe JavaScript do servidor. |
| `node --check public/app.js` | PASSOU | Sintaxe JavaScript do navegador. |
| Parse AST do addon com Python | PASSOU | Sintaxe Python; não importa nem executa a API real do Blender. |
| Smoke assertions automatizadas | PASSOU | Confere autenticação por código individual no header, remoção do código ao encerrar sala, prompt e lista de temas ausentes do estado público (lista enviada somente ao host), bônus de primeiro acerto, import map do Three.js e IDs do DOM referenciados. |

## Testes de partida solicitados

Os itens abaixo **não foram executados em runtime**. O pacote `express` e `socket.io` não está instalado. `npm install` ficou sem resposta neste ambiente e foi interrompido; também não há uma instância Blender nem serviço Render publicado disponível para teste.

| # | Teste | Resultado |
|---:|---|---|
| 1 | Criar sala | Pendente — requer servidor executável. |
| 2 | Entrar com código público | Pendente — requer servidor executável. |
| 3 | Entrar por link | Pendente — requer servidor e navegador. |
| 4 | Dois jogadores simultâneos | Pendente — requer servidor e dois clientes. |
| 5 | Dois códigos individuais diferentes | Pendente — geração conferida apenas estaticamente. |
| 6 | Um código não acessa outra identidade | Pendente — autenticação conferida apenas estaticamente. |
| 7 | Sincronização do cronômetro | Pendente — requer partida em execução. |
| 8 | Encerramento antecipado e envio | Pendente — requer addon conectado. |
| 9 | Upload de GLB | Pendente — requer Blender/GLB e servidor. |
| 10 | Visualização de GLB no site | Pendente — requer navegador e arquivo GLB. |
| 11 | Tentativas de chat | Pendente — requer partida em execução. |
| 12 | Resposta secreta não enviada aos demais | Pendente — fluxo revisado estaticamente; sem teste de sockets. |
| 13 | Bloqueio após acerto e do autor do modelo | Pendente — requer partida em execução. |
| 14 | Pontuação, incluindo bônus do primeiro acerto | Pendente — cálculo revisado estaticamente; sem teste de sockets. |
| 15 | Avanço de rodada | Pendente — requer partida em execução. |
| 16 | Reconexão do addon | Pendente — endpoints revisados, sem teste HTTP. |
| 17 | Reconexão sem jogadores duplicados | Pendente — precisa de teste integrado; reconexão do navegador ainda não foi implementada. |
| 18 | Rejeição/expiração do código individual | Pendente — invalidação ao fechar a sala revisada estaticamente. |
| 19 | Fechar sala invalida códigos | Pendente — limpeza do índice revisada estaticamente. |
| 20 | Perda de conexão do dono | Pendente — hoje o servidor encerra a sala imediatamente no evento de desconexão; queda temporária pode encerrar a partida. |
| 21 | Limpeza de arquivos temporários | Pendente — remoção ao encerrar sala implementada; reinício do processo pode deixar arquivos no disco temporário. |
| 22 | Acesso internacional pelo serviço publicado | Pendente — nenhuma publicação foi feita. |

## Limitações e próximos passos

- A hospedagem não foi publicada; não há URL pública para compartilhar.
- O Render/GitHub exige acesso autenticado do proprietário. A conta não foi conectada nesta execução.
- Salas e pontuação ficam em memória e arquivos GLB no disco local temporário do processo; reinícios apagam o estado das salas e podem deixar resíduos de arquivo até a limpeza do serviço.
- O host desconectado encerra a sala sem período de tolerância. Uma queda breve de internet pode encerrar uma partida.
- A reconexão autenticada do addon reaproveita o mesmo código e identidade enquanto a sala existir. A reconexão da sessão web do jogador após recarregar o navegador ainda não restaura a mesma identidade.
- Ainda falta uma partida real com pelo menos dois navegadores e dois addons antes de considerar a versão pronta para uso público.

