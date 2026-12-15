# Blender Party 0.3 — acesso pela internet

Esta versão mantém o site, salas por link/código, configurações de tempo e rodadas, sugestões de temas, visualizador 3D e exportação GLB do addon. A hospedagem agora é feita em um serviço web; o dono controla a sala pelo navegador. Os participantes não instalam programas. Quem modela instala somente o addon do Blender.

## O que mudou nesta versão

- O servidor roda online (Render), não no `localhost` do computador do dono.
- Link de convite público e código de sala funcionam entre países.
- O dono precisa manter a aba do Blender Party aberta. Ao fechar a aba ou desconectar, a sala é encerrada.
- Cada jogador recebe uma chave privada do addon. O addon não identifica mais o jogador apenas pelo nickname.
- O addon recebe o tema secreto e o prazo pelo servidor e envia o GLB automaticamente no fim do tempo.
- O dono pode encerrar a modelagem antecipadamente; os addons conectados recebem o pedido e enviam os modelos.
- Chat de adivinhação: tentativas erradas ficam visíveis; quem acerta vê sua própria resposta em verde; os outros só veem quem acertou, sem receber o texto correto.
- Um jogador não pode adivinhar o próprio modelo e não pode continuar tentando depois de acertar. Tentativas erradas podem ser repetidas e descontam 2 pontos; acerto soma 10.
- O servidor valida os arquivos GLB e limita cada modelo a 25 MB.

## Publicar uma vez (sem instalar programas no computador)

A publicação exige uma conta GitHub e uma conta Render. Isso é feito pelo navegador; não é necessário instalar Node.js, Git, Cloudflare Tunnel ou outro programa no PC.

1. Crie um repositório no GitHub chamado `blender-party`.
2. Envie o conteúdo desta pasta para o repositório usando **Add file → Upload files** no próprio site do GitHub. Inclua `render.yaml`, `package.json`, `server.js`, `public/` e `blender_addon/`.
3. Entre em https://render.com e escolha **New → Blueprint**.
4. Conecte o repositório `blender-party` e confirme a implantação encontrada pelo `render.yaml`.
5. Aguarde o serviço ficar **Live**. O Render fornecerá um endereço semelhante a `https://blender-party-xxxx.onrender.com`.
6. Abra esse endereço. Esse será o endereço fixo do jogo para todos os países.

A implantação inicial é necessária porque não tenho acesso às suas contas para publicar o serviço em seu nome. Depois de publicado, os amigos não precisam de conta Render, GitHub nem instalar nada.

## Como jogar

1. O dono abre o endereço público e cria uma sala.
2. Compartilha o link de convite ou o código com os amigos.
3. Cada jogador entra com um nickname. O site mostra a chave privada do addon daquele jogador.
4. Quem for modelar instala `blender_addon/blender_party_addon.py` em **Blender → Edit → Preferences → Add-ons → Install from Disk** e habilita o addon.
5. Na viewport, abre **N → Blender Party** e preenche:
   - **Servidor:** endereço Render do jogo, por exemplo `https://blender-party-xxxx.onrender.com`.
   - **Código da sala:** código mostrado no site.
   - **Jogador:** nickname (apenas informativo).
   - **Chave privada do addon:** copiar do site, sem espaços.
6. Clica **Conectar à sala**. O addon recebe o tema secreto quando o dono inicia a rodada.
7. O dono mantém a aba do jogo aberta durante a partida. Se fechar a aba ou perder a conexão, a sala é encerrada.

## Hospedagem e limites

- O serviço Render Free pode ter inicialização lenta depois de períodos sem uso. O site envia uma verificação periódica enquanto a página está aberta para reduzir a chance de suspensão durante uma partida.
- A sala e seus dados ficam em memória. Reinícios ou nova implantação encerram salas ativas.
- Os arquivos GLB ficam no armazenamento temporário do serviço durante a partida; não são um arquivo permanente. Não faça implantação nova durante uma partida.
- Para uma partida longa e mais confiável, um plano pago com serviço sempre ativo e armazenamento persistente é mais adequado. O pacote não exige compra para testar o plano Free.
- O addon exporta GLB com materiais/cores compatíveis com glTF. Shaders complexos, Geometry Nodes, simulações e recursos exclusivos do Blender podem não ser reproduzidos exatamente.
- O addon faz polling HTTP a cada segundo; não depende de instalar bibliotecas Python extras.

## Verificações realizadas

Foram verificadas a sintaxe do servidor e do JavaScript do site, a compilação sintática do addon Python e a correspondência dos elementos HTML usados pelo JavaScript. Não foi possível executar uma partida integrada neste ambiente porque as dependências do servidor não puderam ser instaladas aqui. Antes de uma partida oficial, faça um teste com dois computadores e dois Blenders.
