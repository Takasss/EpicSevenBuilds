# Auditoria de desempenho

> "Auditoria de desempenho de 15/10/2026: quatro levas no ar e commitadas em 16/10 (8391fd0); sobraram alguns itens baixos."

Em 15/10/2026 o Taka perguntou se o site estava todo otimizado. O relatório
está em `docs/auditoria-desempenho-2026-10-15.md`, com uma seção "Feito" por
leva. As quatro levas estão no servidor e commitadas em 16/10. Ordem dos
commits:
- 16f1329: trabalho das outras sessões até 13/10, tirado do zip de backup;
- b3b72cb: migração;
- 8391fd0: desempenho.
Nenhum foi enviado com push.

Quarta leva (scripts em `?v=20261016-desempenho4`):
- imagens dentro das notas em `<hash>_leve.webp`;
- Explorador: `ArenaUI.detail(code, grid, secoes)` monta cada seção na
  primeira ativação da aba (`group.build`). Teste que lê uma seção fora da
  visão geral precisa clicar na aba antes;
- GvG: `gvgCountersGuardados`, `buscarCountersDefesaAtual(fresco)`;
- manifestos com `?v=` via `admin._url_de_dado` e `window.DADOS_URL`.
  Testes de navegador interceptam com `'**/static/<nome>.json*'`;
- gzip por ETag;
- `admin.log` com horário.

Tentado e desfeito: pular `aplicarIdiomaNoHtml` no boot em PT. Elementos sem
id e com o mesmo `data-en` compartilham a chave do original
(test_site_browser compara).

Ficou para depois, em 16/10: ajustes de cache do proxy e alguns itens baixos
no código. Parte já foi resolvida depois
(por exemplo, o JS das abas passou a ser baixado sob demanda, em
[public-js-partes-sob-demanda](public-js-partes-sob-demanda.md)). Confira o
código antes de tratar algo como pendente.

`ERR_ADDRESS_IN_USE` ou falha isolada em `test_tools_browser` no fim da
bateria era falta de porta local, não regressão. Desde 10/12/2026 o servidor
de testes usa o waitress e reaproveita a conexão, e a bateria inteira cabe
nas portas (veja `docs/ENTREGA.md`).

**How to apply:** os testes rodam num servidor isolado, não no site no ar;
acesso com "monitor" no User-Agent não entra na contagem de visitas (o
`e7/e7_visits.py` o trata como robô); o ?v= sobe só no fim
([versao-de-asset-so-no-fim](versao-de-asset-so-no-fim.md)); a publicação é
feita por script ([publicar-por-script](publicar-por-script.md)).
