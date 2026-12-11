@echo off
REM LEGADO: a tarefa EpicSevenBuilds-Explorador hoje roda windows\atualizar_dados.py
REM (veja docs/ENTREGA.md). Este arquivo fica so como referencia.
REM Rotina diaria do Explorador de Herois, chamada pelo Agendador de Tarefas
REM (tarefa EpicSevenBuilds-Explorador, 3x por dia: 05:00, 13:00 e 21:00).
REM
REM ATENCAO ao (re)criar a tarefa: NAO use `schtasks /create /tr`. Ele descarta
REM as aspas e, como esta pasta tem espacos no nome, o caminho e cortado no
REM primeiro espaco -- a tarefa falha calada com 0x80070002. Use o modulo do
REM PowerShell: New-ScheduledTaskAction -Execute "<bat>" -WorkingDirectory "<pasta>".
REM
REM Tres passos, nesta ordem:
REM   1. e7_corpus  varre o registro publico de mais jogadores e arquiva as
REM      partidas novas. Precisa rodar TODO DIA: a Smilegate so guarda as 100
REM      ultimas partidas de cada jogador, e o que passa dessa janela some
REM      para sempre.
REM   2. e7_explorer recalcula os paineis a partir do acervo.
REM   2b. e7_gvg_rta refaz a matriz de confronto herói-a-herói que alimenta o
REM      palpite de counter de GvG. Depende do passo 1 (acervo) e leva ~15 s;
REM      nao existe fonte publica de GvG, entao esse palpite tirado das
REM      partidas de RTA e o que a aba tem enquanto ninguem reporta.
REM   3. e7_codex renova os catalogos e atualiza o compendio (habilidade,
REM      exclusivo, despertar, o texto dos artefatos e a linha do tempo de
REM      banner e rotacao de loja que a aba Ferramentas mostra). Nao tem pressa como a
REM      varredura: quando nada mudou sao poucas chamadas e acabou. Entra aqui
REM      porque heroi e artefato novo chegam a cada duas semanas e ninguem vai
REM      lembrar de rodar a mao. O painel percebe o catalogo novo pelo mtime do
REM      arquivo e refaz o indice sozinho, sem reiniciar. O --imagens tenta
REM      tres fontes para a carta do artefato (CeciliaBot, epic7db, icone da
REM      Smilegate) e anota em cache/codex/sem_imagem.json quem nao tem
REM      imagem em lugar nenhum, para a pagina nem tentar buscar.
REM   4. warm_cache baixa a arte e o icone de quem entrou no catalogo. Passada
REM      sem novidade leva ~25 s: ele pula o que ja esta em disco.
REM
REM Erro em qualquer um dos quatro nao trava nada: fica no log e tenta de novo
REM amanha. O que ja foi arquivado nunca e refeito.
cd /d "%~dp0.."

if not exist logs mkdir logs
set "LOG=logs\explorador.log"

echo. >> "%LOG%"
echo ===== varredura em %date% %time% >> "%LOG%"
py -3 -u -m e7.e7_corpus --limite=3200 >> "%LOG%" 2>&1

echo ===== agregacao em %date% %time% >> "%LOG%"
py -3 -u -m e7.e7_explorer >> "%LOG%" 2>&1

echo ===== matriz de gvg em %date% %time% >> "%LOG%"
py -3 -u -m e7.e7_gvg_rta >> "%LOG%" 2>&1

echo ===== compendio em %date% %time% >> "%LOG%"
py -3 -u -m e7.e7_codex >> "%LOG%" 2>&1
py -3 -u -m e7.e7_codex --imagens >> "%LOG%" 2>&1

echo ===== traducao automatica de novos conteudos em %date% %time% >> "%LOG%"
py -3 -u -m scripts.translate_codex auto >> "%LOG%" 2>&1

echo ===== arte de heroi novo em %date% %time% >> "%LOG%"
py -3 -u -m scripts.warm_cache >> "%LOG%" 2>&1

REM Animacao idle (Spine) do visualizador ao vivo da ficha. Sem isto o heroi
REM recem-lancado entra na aba so com a arte parada, fora do padrao de todo o
REM resto do elenco -- foi o que aconteceu com Haru e Renoa em 17/09/2026.
REM Passada sem novidade custa ~7 s: pula o que ja esta em disco e so refaz o
REM manifesto.
echo ===== animacoes dos personagens em %date% %time% >> "%LOG%"
py -3 -u -m scripts.download_animations >> "%LOG%" 2>&1

REM Galeria (poses, animacao de skill, ilustracao) e artefato associado da
REM ficha. Sem argumento ele busca o indice do e7codex sozinho. Mesma historia
REM do de cima: sem isto o heroi novo entra sem galeria e sem artefato.
REM
REM --artes e --miniaturas preparam as capas locais da previa: a pose otimizada
REM e um quadro parado de cada animacao. Sem elas o heroi novo fica com a previa
REM diferente da dos outros (o indice aponta so para a fonte remota). Passada
REM sem novidade custa menos de 1 s -- arquivo pronto nao e refeito.
echo ===== galeria e artefato associado em %date% %time% >> "%LOG%"
py -3 -u -m scripts.update_builds_media --artes --miniaturas >> "%LOG%" 2>&1

echo ===== verificacao diaria de idiomas (PT <-> EN) em %date% %time% >> "%LOG%"
py -3 -u -m scripts.check_languages >> "%LOG%" 2>&1

echo ===== fim em %date% %time% >> "%LOG%"
