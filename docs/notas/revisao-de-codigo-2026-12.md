# Revisão de código de dezembro de 2026

> "Em 12/12/2026 o código inteiro foi revisado atrás de falhas e de desperdício; o que saiu disso está nos testes `test_revisao_dez_*`."

Quatro leituras em paralelo (servidor, coleta de dados, telas, otimizador/bot/rotinas), cada achado conferido no código antes de virar correção. Nenhuma brecha de segurança nova. O que mudou e por quê:

- **Acervo de partidas (`e7_corpus.varrer_jogador`):** as páginas de um jogador só entram no banco no fim da leitura, e quem falhou é lido na janela inteira na vez seguinte. Gravando página a página, uma falha na página 3 deixava a 1 e a 2 no acervo, a passada seguinte via a página 1 toda conhecida e parava, e as partidas mais antigas daquela leva saíam da janela de 100 da API sem nunca serem buscadas.
- **Arquivo de temporada ilegível (`e7_gg._ler_temporada`):** para quem vai gravar, arquivo que existe mas não deu para ler é erro, não "vazio". Como vazio, ele era regravado só com as 100 partidas da API. As sessões da loja do Garo ganharam a mesma regra.
- **Animação em aba de fundo (`spine-stage.js`):** o prazo de 20 s de "não carregou" só corre com a aba à vista. Parar de desenhar em segundo plano continua de propósito (não gastar o computador do visitante); o defeito era o prazo correr ali, onde o rig nem tem como terminar de carregar, e trocar o personagem pela arte parada para sempre.
- **Publicação (`scripts/publicar.py`):** a marca `.publicado` vai por último e fora do pacote; arquivo que não apagou fica anotado e é tentado de novo; painel que não foi derrubado não vira "publicado"; com o servidor já no commit dá para só reiniciar.
- **Selo "Novo/Anunciado":** a lista de heróis guardada em memória passou a expirar com o relógio. O selo vem da hora do banner, e nenhum arquivo muda nessa hora.
- **Notas de atualização:** a conferência segue o próprio horário (o laço do agendador dormia 6 h fixas); nota que não foi traduzida por falha do tradutor é tentada de novo em minutos, não em 12 h.
- **Explorador:** o recorte de 7 e 14 dias é filtrado no banco (antes lia a temporada inteira para cada recorte) e o servidor do piloto não é mais apagado por uma partida do próprio registro.
- **Manifestos da rotina:** `animations.json` e `builds-media.json` só são regravados quando mudam. Regravados sempre, todo visitante baixava os dois de novo três vezes por dia e perdia os enquadramentos guardados.
- **Bot:** os botões de variação levam o nome do herói no próprio botão, então continuam valendo depois que o bot reinicia.

Decisões tomadas no caminho:

- **Visitas (`data/visitas.json`) continuam no formato de lista por dia.** Resumir os dias passados em número economizava quase nada e impediria voltar o código atrás sem restaurar o arquivo. A leitura já aceita o número.
- **Arquivo do Samuh com `?v=` não é pedido de novo a cada minuto.** Com versão o endereço aponta sempre para o mesmo arquivo; o pedido repetido só relia 4 MB e derrubava as listas montadas. Sem versão, continua conferindo.
- **A rota antiga do otimizador (`/api/otimizador/calcular`) saiu** logo depois da revisão (versão 1.2.12): a tela já não a usava e cada chamada direta fazia uma busca pesada no servidor.

**Why:** pedido do Taka ("verifica se o código tem alguma falha e se está bem otimizado").

**How to apply:** antes de mexer num desses pontos, ler o teste `test_revisao_dez_*` que o cobre: cada um descreve o defeito que não pode voltar.
