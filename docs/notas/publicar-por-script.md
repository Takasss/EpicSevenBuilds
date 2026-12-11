# Publicar por script

> "Desde 16/11/2026 a publicação é scripts/publicar.py: envia o commit, não a cópia de trabalho, e não sobrescreve arquivo mexido no servidor."

O `scripts/publicar.py` mostra o que mudaria no servidor e, quando mandado enviar, publica: faz backup e reinicia o painel se `admin.py` ou `e7/*.py` mudaram. O servidor não tem git; o commit no ar fica em `.publicado` na raiz de lá, com a lista de pendentes.

- Arquivo cuja cópia no servidor não é a da última publicação vira CONFLITO e fica de fora. Forçar um arquivo manda a versão do commit por cima, inclusive de trabalho sem commit que já esteja lá.
- `static/animations.json` e `static/builds-media.json` são regravados pelo servidor e nunca vão (`GERADOS_NO_SERVIDOR`).
- O script não reinicia o bot (lá ele roda pelo `teste.py` sob o supervisor).
- Só vai o que está commitado; a cópia de trabalho não conta.

**Why:** cada publicação era remendo à mão sobre a cópia do servidor e foi assim que o menu do painel quebrou em 04/11.
**How to apply:** publicar continua esperando o "pode publicar" do Taka.
