# Não truncar arquivo ao editar

> "Script que edita arquivo do projeto com open(f,'w') zera o arquivo se a codificação falhar; onde achar backup (file-history do Claude Code)."

Nunca editar arquivo do projeto com `open(f, 'w')` seguido de `.write(s)`: o
`'w'` trunca antes de a codificação rodar, e uma string com surrogate solto
(`"\ud800"` escrito num comentário dentro de um script Python) estoura
`UnicodeEncodeError` no meio e deixa o arquivo com 0 bytes.
**Why:** em 28/09/2026 o `admin.py` (2636 linhas, com mudanças do Taka ainda
sem commit) ficou zerado por um agente que usou o meu helper `pt.py`. Só voltou
porque o Claude Code guarda cópias em
`%USERPROFILE%\.claude\projects\...\` e em `%USERPROFILE%\.claude\file-history\<sessão>\<hash>@vN`
(cópia de 27/09 20:53, idêntica ao estado do início da sessão). Sem isso as
alterações não commitadas dele estariam perdidas.
**How to apply:** codificar para bytes primeiro, gravar em `arquivo.tmp` e
`os.replace`. Em trabalho com vários agentes, avisar no prompt para nunca
escrever direto no arquivo; conferir `wc -c` do arquivo depois de cada edição
em arquivo grande; misturar LF e CRLF no projeto (admin.py e tools.js são CRLF).
Depois de restaurar de backup, checar o tamanho e o `git diff --stat` contra o
que se sabia antes (foi assim que confirmei: 51 linhas de diferença do HEAD).
