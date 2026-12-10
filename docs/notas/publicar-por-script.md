# Publicar por script

> "Desde 16/11/2026 a publicação é scripts/publicar.py: envia o commit, não a cópia de trabalho, e não sobrescreve arquivo mexido no servidor."

`py -3 scripts/publicar.py` lista o que mudaria; `--enviar` publica, faz backup e reinicia o painel se `admin.py` ou `e7/*.py` mudaram (`--reiniciar sim|nao` força). O servidor não tem git; o commit no ar fica em `.publicado` na raiz de lá, com a lista de pendentes.

- Arquivo cuja cópia no servidor não é a da última publicação vira CONFLITO e fica de fora (`--forcar caminho` passa por cima, e manda a versão do commit: cuidado com trabalho sem commit que já está lá).
- `static/animations.json` e `static/builds-media.json` são regravados pelo servidor e nunca vão (`GERADOS_NO_SERVIDOR`).
- O script não reinicia o bot (lá ele roda como `python -u teste.py` sob o supervisor).
- Só publica o que está commitado: commitar antes.

**Why:** cada publicação era remendo à mão sobre a cópia do servidor e foi assim que o menu do painel quebrou em 04/11.
**How to apply:** continua valendo esperar o "pode publicar" do Taka antes de rodar com `--enviar`.
