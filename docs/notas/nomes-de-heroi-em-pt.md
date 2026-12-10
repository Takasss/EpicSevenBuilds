# Nomes de herói em PT

> "Em pt o site mostra o nome do herói traduzido, mas o nome em inglês continua sendo a chave de tudo."

Pedido do Taka em 24/09/2026: com o site em PT, nome de herói aparece em
português em todas as abas, e toda busca acha o herói digitado em inglês ou em
português (parcial e sem acento).

**Regra:** o nome em inglês (`h.nome`) segue sendo a chave — URL/hash,
favoritos, rotas da API, config salva do otimizador e do GvG, `data-*`. Só o
texto mostrado muda. Trocar uma chave pelo nome traduzido quebra rota e
corrompe dado salvo do usuário.

**Onde:** `nomeHeroi(nome)` e `nomeHeroiPorCodigo(codigo)` no `public.js`,
expostos em `window`. Os módulos que carregam antes dele (samuh, builds, arena)
chamam `window.nomeHeroi` na hora de desenhar, com o inglês de reserva. O
catálogo que chega em `/api/jogador` e no Explorador **não traz `nome_pt`** —
por isso esses passam pelo código. Busca: `correspondeBusca(termo, nome,
nome_pt, apelidos)`.

Em pt a ficha põe o nome traduzido no título e um selo "Nome em inglês" (útil
para achar guia de fora); em en não há selo. Ranks (Legend, Emperor…) ficam em
inglês de propósito (`RANKS_PT`). Alguns nomes oficiais surpreendem: Ran →
"Rhan", Perfumer Byblis → "Perfumista Bibliss".
