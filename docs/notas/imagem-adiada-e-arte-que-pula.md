# Imagem adiada e arte que pula

> Imagem adiada sem src tem 0 px e o IntersectionObserver nunca a vê; artes que mudam de tamanho ficam escondidas até o enquadramento.

Corrigido em 22/10/2026 depois de o Taka reclamar.

**Artes de fundo do Explorador sumidas.**
- Desde a segunda leva de desempenho, `imagemDeGrade` (public.js) só põe o
  `src` quando o IntersectionObserver vê a imagem.
- A `.arte` do cartão do Explorador, sem `src`, tinha 0 px de largura e
  ficava encostada na borda de um cartão com `overflow:hidden`. O observador
  nunca a dava como visível, e o retrato (que tem tamanho fixo) carregava.
- Correção: `img[data-src] { min-width:1px; min-height:1px }` em public.css.
- Sinal deste bug: `#exp-lista .item img.arte` com `src` vazio e só
  `data-src`.

**Arte que "pisca" com outro tamanho.**
- Dois lugares:
  - destaque do Explorador: arte do catálogo, depois a pose, depois o
    enquadramento no rosto (`enhanceArt`/`enquadrarArte` em arena.js);
  - retratos do início (`home.js`, recorte em px no `load`).
- Agora ficam com opacidade 0 (`arena-art-loading` / `style.opacity`) até o
  tamanho final, com trava de 2,5 s para nunca sumir de vez.
- Todo ramo de `enquadrarArte` que termina tem de tirar a classe. O ramo do
  `.arena-spotlight` não tirava, e a arte só aparecia pela trava.
- O pulo foi achado com um script temporário (fora do repositório) que, a cada
  `requestAnimationFrame`, registrava tamanho, src e opacidade de cada `img`
  grande. Mudar só o `#` não recarrega o documento, então cada rota era
  medida a partir de uma página em branco.

Relacionado: [auditoria-desempenho-parcial](auditoria-desempenho-parcial.md), [versao-de-asset-so-no-fim](versao-de-asset-so-no-fim.md).
