# Não truncar arquivo ao editar

> "Script que edita arquivo do projeto com open(f,'w') zera o arquivo se a codificação falhar; onde achar backup (file-history do Claude Code)."

Nunca editar arquivo do projeto com `open(f, 'w')` seguido de `.write(s)`: o
`'w'` trunca antes de a codificação rodar, e uma string com surrogate solto
(`"\ud800"` escrito num comentário dentro de um script Python) estoura
`UnicodeEncodeError` no meio e deixa o arquivo com 0 bytes.
**Why:** em 28/09/2026 o `admin.py` (2636 linhas, com mudanças do Taka ainda
sem commit) ficou zerado por um agente que usou o meu helper `pt.py`. Só voltou
porque o Claude Code guarda cópia dos arquivos que edita (o file-history; a
cópia era de 27/09 20:53, idêntica ao estado do início da sessão). Sem isso as
alterações não commitadas dele estariam perdidas. A restauração foi conferida
pelo tamanho do arquivo e pela diferença contra o último commit: 51 linhas, as
mudanças dele.
**How to apply:** o jeito seguro é codificar para bytes primeiro, gravar num
arquivo temporário e trocar pelo original com `os.replace`. Em trabalho com
vários agentes, ninguém escreve direto no arquivo. O projeto mistura LF e CRLF
(admin.py e tools.js são CRLF).
