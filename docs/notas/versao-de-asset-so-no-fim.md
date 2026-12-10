# Versão de asset só no fim

> Subir o ?v= de um .js/.css no meio do trabalho prende visitantes reais na versão intermediária por 30 dias.

Só subir o `?v=` de um asset no `public_page.html` **depois** que o conteúdo do
arquivo estiver final — nunca no meio do trabalho, nem para testar.

**Why:** `/static/*?v=...` sai com `max_age` de 30 dias. Na época, o painel
servia a árvore de trabalho direto ao público (hoje a produção é publicada por
script, mas o cache de 30 dias continua valendo). Em 24/09/2026 subi `public.js?v=...-nomes-pt1` enquanto
agentes ainda editavam o arquivo; meu navegador — e qualquer visitante que
abriu o site naquela janela — guardou a versão intermediária sob essa string, e
a mudança final "não aparecia". Precisei trocar tudo para uma string nova.

**How to apply:** para testar no meio do caminho, recarregar ignorando o cache
ou usar o servidor isolado da porta 18711 (ver [testes-de-navegador-playwright](testes-de-navegador-playwright.md)).
Ao terminar, uma única rodada de bump em todos os arquivos tocados. Navegação
só de `#hash` na mesma página também não recarrega nada — usar
`location.reload()`. Relacionado: [painel-navegacao-e-carga](painel-navegacao-e-carga.md).
