# Histórico de jogadores sem teto

> Taka quer o histórico de partidas de todos os jogadores guardado inteiro; correção de segurança não pode podar nem pôr teto nisso.

Em 19/11/2026, durante uma rodada de correções de segurança, surgiu a dúvida
se um teto novo tocava nas partidas dos jogadores. Não tocava: era só o
contador de abas abertas do site. O dono deixou claro que quer **manter o
histórico de todo mundo**, porque há jogadores com partidas sem fim.

**Why:** a API oficial só guarda as 100 últimas partidas por jogador; o que o
site arquiva é o único registro do resto ([explorador-acervo-proprio](explorador-acervo-proprio.md)).

**How to apply:**
- Nunca pôr teto, poda ou expiração no arquivo de partidas por jogador
  (`e7_gg`) nem no acervo do Explorador (`cache/corpus.db`) como "correção" de
  disco ou de abuso.
- Se o crescimento do disco virar problema real, propor algo que não perca
  partida (compactar, mover para outro disco) e perguntar antes.

Relacionado: [guia-jogador-rta-painel](guia-jogador-rta-painel.md).
