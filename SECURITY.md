# Segurança

Este repositório é público. Achou uma falha de segurança no site, no painel ou
no bot? Obrigado por avisar, e por favor **não abra uma issue pública**: ela
fica visível para todo mundo antes da correção.

Avise de forma privada por um destes caminhos:

- pelo **Private vulnerability reporting** do GitHub: na aba *Security* deste
  repositório, botão **Report a vulnerability**, ou direto em
  <https://github.com/Takasss/EpicSevenBuilds/security/advisories/new>. Só o
  dono do projeto vê o relato;
- pelo formulário "Encontrou um problema?" da aba **Sobre** do site, com a
  categoria que mais se aproximar. Ele chega só para o dono do projeto.

Conte o que encontrou, como reproduzir e o que dá para fazer com isso. A
resposta pode demorar alguns dias: é um projeto de fã, mantido no tempo livre.
Quando a falha for confirmada, a correção vai para o site antes de os
detalhes ficarem públicos.

O que vale: o site no ar e o ramo `main` deste repositório. Cópias e forks
rodados por outras pessoas são responsabilidade de quem os roda.

Por favor, não teste contra o site no ar nada que derrube o serviço, apague
dados ou acesse dados de outras pessoas. Use o servidor de testes local
(`py -3 tests/test_site.py --serve`).
