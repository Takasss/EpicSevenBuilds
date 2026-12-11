# Revisão da timeline e do português — 20/10/2026

As correções estão no projeto local. Não houve publicação, commit, push ou reinício dos serviços de produção.

## Problemas corrigidos

- A timeline recebia `elhyas-knife` e `rhianna-and-luciella`, mas o compêndio identificava os artefatos como `elyhas-knife` e `rhianna-luciella`. A API agora resolve essas duas correspondências e usa a carta local do compêndio como reserva quando necessário.
- Os títulos dos eventos vinham em inglês. A API passa a fornecer também `nome_pt`, utilizado nos cartões atuais, eventos futuros, histórico, barras e dicas da timeline. Os dados originais do cache são preservados.
- Foram acrescentadas 15 traduções de eventos, 162 descrições de efeitos e 1.171 entradas de nomes de habilidades, equipamentos exclusivos e efeitos. São traduções editoriais do site; nomes próprios e alguns nomes de técnicas de colaborações foram preservados.
- As novas entradas ficam em `translations/interface_pt.json`, `effects_pt.json` e `skill_names_pt.json`, combinadas com o dicionário existente. Alterar o cache do compêndio não apaga essas revisões.
- Foram revisados títulos, servidores, ligas, filtros e indicadores na página inicial, RTA, Explorador, GvG e otimizador. Os gráficos agora usam “taxa de vitória” e “taxa de escolha” em PT. Os percentuais do módulo Arena usam vírgula em português e ponto em inglês.
- O verificador de idiomas agora funciona quando executado diretamente e inclui nomes de habilidades, nomes de exclusivos e descrições de efeitos na auditoria.
- O atalho da calculadora aponta para https://argheth.github.io/epic7-damage-calc/. Esse endereço já estava no HTML e respondeu HTTP 200. O nome exibido foi corrigido de “E7Calc 3.0” para “E7Calc”, pois o destino informa outra versão.

## Validação

- 359 testes Python passaram.
- 84 cenários das suítes existentes de navegador passaram: site (19), regressões de interface/idioma (16), RTA/Explorador (10), ferramentas (11), início (7) e fichas (21).
- A nova suíte da timeline verificou todos os 413 heróis/artefatos utilizados nos 917 eventos locais: nenhum código ou endereço de imagem ausente, todas as imagens locais responderam HTTP 200.
- Cartões, histórico e dicas da timeline foram conferidos em PT → EN → PT. A interface foi verificada em desktop e nas larguras de 390 e 320 pixels, sem transbordamento horizontal da página.
- As 12 abas públicas foram abertas e tiveram o idioma alternado sem erros de JavaScript.
- O verificador de idiomas (`scripts/check_languages.py`), no modo estrito, terminou sem alertas, usando o catálogo disponível localmente. Os 16 artigos em cache estavam marcados como traduzidos e continham texto diferente do original.
- As traduções de efeitos preservam os números, as quebras de linha e os marcadores dos textos de origem.

Os testes usaram servidor local isolado. Não constituem verificação da versão publicada nem de conteúdos futuros ainda ausentes do espelho local.
